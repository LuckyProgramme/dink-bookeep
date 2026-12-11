import { DateTime } from "luxon";
import type { Pool } from "pg";
import { getPool, isExclusionViolation, lockCourts, withTransaction } from "@/lib/db";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { writeAuditEvent } from "@/lib/audit";
import {
  getServerNow,
  getVenueLocalDateStr,
  isSameVenueLocalDate,
  localDateAndTimeToUtc,
  localDateToUtcRange,
  parseTimeToMinutes,
  toVenueDateTime,
} from "@/lib/time";
import type { AdminSessionContext } from "@/lib/auth/admin";
import { type AllowedImageMime, validateImageBuffer } from "@/lib/image-validation";
import { expireDuePendingBookingsForCourts } from "./expiry";
import { getPrimaryVenue } from "./policy";
import { getRetentionStatusSummary } from "./retention";
import { SLOT_DURATION_MINUTES } from "./slots";

export interface ScheduleConflictItem {
  kind: "BOOKING" | "BLOCK";
  id: string;
  reference?: string;
  courtId: string;
  courtName: string;
  status?: string;
  startsAtIso: string;
  endsAtIso: string;
  summary: string;
}

export async function getVenueSettingsAdmin(pool: Pool = getPool()) {
  const [venue, retention] = await Promise.all([
    getPrimaryVenue(pool),
    getRetentionStatusSummary(pool),
  ]);
  const snapshots = await pool.query<{
    policy_version: number;
    snapshot: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT policy_version, snapshot, created_at
     FROM venue_policy_snapshots
     WHERE venue_id = $1
     ORDER BY policy_version DESC
     LIMIT 20`,
    [venue.id],
  );

  return {
    venue,
    retention,
    policyHistory: snapshots.rows.map((s) => ({
      policyVersion: s.policy_version,
      snapshot: s.snapshot,
      createdAtIso: s.created_at.toISOString(),
    })),
  };
}

export async function updateVenueSettingsAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  input: {
    rowVersion: number;
    name: string;
    timezone: string;
    maxSlotsPerBooking: number | null;
    bookingWindowDays: number;
    minNoticeMinutes: number;
    holdDurationMinutes: number;
    approvalServiceHoursNote: string;
    adminNotificationEmail: string;
    paymentInstructions: string;
    retentionDays: number;
  },
  nowOverride?: Date,
) {
  const now = getServerNow(nowOverride);

  if (!DateTime.now().setZone(input.timezone).isValid) {
    throw new ValidationError(`"${input.timezone}" is not a valid IANA timezone.`);
  }
  if (
    input.maxSlotsPerBooking !== null &&
    (!Number.isInteger(input.maxSlotsPerBooking) || input.maxSlotsPerBooking < 1)
  ) {
    throw new ValidationError("Max time slots per booking must be a whole number >= 1 or No limit.");
  }

  return withTransaction(async (client) => {
    const venueRes = await client.query<{
      id: string;
      timezone: string;
      policy_version: number;
      row_version: number;
      max_slots_per_booking: number | null;
      hold_duration_minutes: number;
      retention_days: number;
    }>(
      `SELECT id, timezone, policy_version, row_version, max_slots_per_booking, hold_duration_minutes, retention_days
       FROM venues ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
    );

    const current = venueRes.rows[0];
    if (!current) {
      throw new NotFoundError("Venue not found.");
    }
    if (current.row_version !== input.rowVersion) {
      throw new ConflictError(
        "STALE_VENUE_VERSION",
        "Venue settings were modified concurrently. Reload to view latest settings.",
      );
    }

    // If timezone changes, ensure no active future reservation slot crosses midnight in the new timezone
    if (current.timezone !== input.timezone) {
      const activeBookings = await client.query<{
        id: string;
        reference: string;
        court_id: string;
        court_name: string;
        status: string;
        starts_at: Date;
        ends_at: Date;
        slot_starts: Date[];
      }>(
        `SELECT b.id, b.reference, b.court_id, c.name AS court_name, b.status, b.starts_at, b.ends_at, b.slot_starts
         FROM bookings b
         JOIN courts c ON c.id = b.court_id
         WHERE b.venue_id = $1 AND b.status IN ('AWAITING_PAYMENT_PROOF', 'PENDING', 'CONFIRMED') AND b.ends_at > $2`,
        [current.id, now],
      );
      const conflicts: ScheduleConflictItem[] = activeBookings.rows
        .filter((b) =>
          b.slot_starts.some(
            (slotStart) =>
              !isSameVenueLocalDate(
                slotStart,
                new Date(slotStart.getTime() + SLOT_DURATION_MINUTES * 60_000),
                input.timezone,
              ),
          ),
        )
        .map((b) => ({
          kind: "BOOKING",
          id: b.id,
          reference: b.reference,
          courtId: b.court_id,
          courtName: b.court_name,
          status: b.status,
          startsAtIso: b.starts_at.toISOString(),
          endsAtIso: b.ends_at.toISOString(),
          summary: `${b.reference} crosses midnight in ${input.timezone}`,
        }));

      if (conflicts.length > 0) {
        throw new ConflictError(
          "CONFIGURATION_CONFLICT",
          "Cannot switch timezone while future reservations would cross midnight in the target timezone.",
          { conflicts },
        );
      }
    }

    const nextPolicyVersion = current.policy_version + 1;
    const nextRowVersion = current.row_version + 1;

    await client.query(
      `UPDATE venues
       SET name = $2,
           timezone = $3,
           slot_interval_minutes = $4,
           max_slots_per_booking = $5,
           booking_window_days = $6,
           min_notice_minutes = $7,
           hold_duration_minutes = $8,
           approval_service_hours_note = $9,
           admin_notification_email = $10,
           payment_instructions = $11,
           retention_days = $12,
           policy_version = $13,
           row_version = $14,
           updated_at = $15
       WHERE id = $1`,
      [
        current.id,
        input.name,
        input.timezone,
        SLOT_DURATION_MINUTES,
        input.maxSlotsPerBooking,
        input.bookingWindowDays,
        input.minNoticeMinutes,
        input.holdDurationMinutes,
        input.approvalServiceHoursNote,
        input.adminNotificationEmail,
        input.paymentInstructions,
        input.retentionDays,
        nextPolicyVersion,
        nextRowVersion,
        now,
      ],
    );

    const snapshot = {
      name: input.name,
      timezone: input.timezone,
      slotIntervalMinutes: SLOT_DURATION_MINUTES,
      maxSlotsPerBooking: input.maxSlotsPerBooking,
      bookingWindowDays: input.bookingWindowDays,
      minNoticeMinutes: input.minNoticeMinutes,
      holdDurationMinutes: input.holdDurationMinutes,
      paymentInstructions: input.paymentInstructions,
      retentionDays: input.retentionDays,
    };

    await client.query(
      `INSERT INTO venue_policy_snapshots (venue_id, policy_version, snapshot)
       VALUES ($1, $2, $3::jsonb)`,
      [current.id, nextPolicyVersion, JSON.stringify(snapshot)],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "venue",
      entityId: current.id,
      action: "VENUE_SETTINGS_UPDATED",
      previousValue: {
        policyVersion: current.policy_version,
        maxSlotsPerBooking: current.max_slots_per_booking ?? null,
        holdDurationMinutes: current.hold_duration_minutes,
        retentionDays: current.retention_days,
      },
      newValue: { policyVersion: nextPolicyVersion, ...snapshot },
    });

    return getPrimaryVenue(client);
  }, pool);
}

export async function uploadVenuePaymentQrAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  input: { buffer: Buffer; originalFilename: string },
) {
  const validated = validateImageBuffer(input.buffer, input.originalFilename);
  return withTransaction(async (client) => {
    const venue = await getPrimaryVenue(client);
    await client.query(
      `UPDATE venues
       SET payment_qr_mime = $2,
           payment_qr_data = $3,
           payment_qr_updated_at = now(),
           row_version = row_version + 1,
           updated_at = now()
       WHERE id = $1`,
      [venue.id, validated.mimeType, validated.buffer],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "venue",
      entityId: venue.id,
      action: "VENUE_PAYMENT_QR_UPDATED",
      newValue: {
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        sha256Hex: validated.sha256Hex,
      },
    });

    return getPrimaryVenue(client);
  }, pool);
}

export async function resetVenuePaymentQrAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
) {
  return withTransaction(async (client) => {
    const venue = await getPrimaryVenue(client);
    await client.query(
      `UPDATE venues
       SET payment_qr_mime = NULL,
           payment_qr_data = NULL,
           payment_qr_url = '/gcash-reference.jpeg',
           payment_qr_updated_at = now(),
           row_version = row_version + 1,
           updated_at = now()
       WHERE id = $1`,
      [venue.id],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "venue",
      entityId: venue.id,
      action: "VENUE_PAYMENT_QR_RESET",
      newValue: { paymentQrUrl: "/gcash-reference.jpeg" },
    });

    return getPrimaryVenue(client);
  }, pool);
}

export async function getVenueCustomPaymentQrBinary(
  pool: Pool = getPool(),
): Promise<{ fileData: Buffer; mimeType: AllowedImageMime } | null> {
  const res = await pool.query<{
    payment_qr_data: Buffer | null;
    payment_qr_mime: AllowedImageMime | null;
  }>(`SELECT payment_qr_data, payment_qr_mime FROM venues ORDER BY created_at ASC LIMIT 1`);
  const row = res.rows[0];
  if (!row || !row.payment_qr_data || !row.payment_qr_mime) {
    return null;
  }
  return {
    fileData: row.payment_qr_data,
    mimeType: row.payment_qr_mime,
  };
}

export async function listCourtsAdmin(pool: Pool = getPool()) {
  const venue = await getPrimaryVenue(pool);
  const courtsRes = await pool.query<{
    id: string;
    name: string;
    surface_label: string;
    image_url: string | null;
    hourly_rate_php: number;
    is_active: boolean;
    sort_order: number;
    row_version: number;
  }>(
    `SELECT id, name, surface_label, image_url, hourly_rate_php, is_active, sort_order, row_version
     FROM courts
     WHERE venue_id = $1
     ORDER BY sort_order ASC, name ASC`,
    [venue.id],
  );

  const hoursRes = await pool.query<{
    court_id: string;
    day_of_week: number;
    is_open: boolean;
    open_time: string;
    close_time: string;
  }>(
    `SELECT h.court_id, h.day_of_week, h.is_open, h.open_time::text, h.close_time::text
     FROM court_weekly_hours h
     JOIN courts c ON c.id = h.court_id
     WHERE c.venue_id = $1
     ORDER BY h.day_of_week ASC`,
    [venue.id],
  );

  const hoursByCourt = new Map<
    string,
    Array<{ dayOfWeek: number; isOpen: boolean; openTime: string; closeTime: string }>
  >();
  for (const h of hoursRes.rows) {
    const arr = hoursByCourt.get(h.court_id) ?? [];
    arr.push({
      dayOfWeek: h.day_of_week,
      isOpen: h.is_open,
      openTime: h.open_time.slice(0, 5),
      closeTime: h.close_time.slice(0, 5),
    });
    hoursByCourt.set(h.court_id, arr);
  }

  return courtsRes.rows.map((c) => ({
    id: c.id,
    name: c.name,
    surfaceLabel: c.surface_label,
    imageUrl: c.image_url,
    hourlyRatePhp: c.hourly_rate_php,
    isActive: c.is_active,
    sortOrder: c.sort_order,
    rowVersion: c.row_version,
    weeklyHours: hoursByCourt.get(c.id) ?? [],
  }));
}

export async function createCourtAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  input: {
    name: string;
    surfaceLabel: string;
    imageUrl?: string | null;
    hourlyRatePhp: number;
    isActive: boolean;
    sortOrder: number;
  },
) {
  return withTransaction(async (client) => {
    const venue = await getPrimaryVenue(client);
    const res = await client.query<{ id: string }>(
      `INSERT INTO courts (venue_id, name, surface_label, image_url, hourly_rate_php, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        venue.id,
        input.name,
        input.surfaceLabel,
        input.imageUrl ?? null,
        input.hourlyRatePhp,
        input.isActive,
        input.sortOrder,
      ],
    );
    const courtId = res.rows[0]!.id;

    for (let dow = 0; dow <= 6; dow++) {
      await client.query(
        `INSERT INTO court_weekly_hours (court_id, day_of_week, is_open, open_time, close_time)
         VALUES ($1, $2, true, '06:00:00', '22:00:00')`,
        [courtId, dow],
      );
    }

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "court",
      entityId: courtId,
      action: "COURT_CREATED",
      newValue: input,
    });

    return courtId;
  }, pool);
}

export async function updateCourtAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  courtId: string,
  input: {
    rowVersion: number;
    name?: string;
    surfaceLabel?: string;
    imageUrl?: string | null;
    hourlyRatePhp?: number;
    isActive?: boolean;
    sortOrder?: number;
    weeklyHours?: Array<{
      dayOfWeek: number;
      isOpen: boolean;
      openTime: string;
      closeTime: string;
    }>;
  },
  nowOverride?: Date,
) {
  const now = getServerNow(nowOverride);

  if (input.weeklyHours) {
    for (const h of input.weeklyHours) {
      if (h.isOpen && h.openTime >= h.closeTime) {
        throw new ValidationError("Open time must be before close time.");
      }
    }
  }

  return withTransaction(async (client) => {
    const locked = await lockCourts(client, [courtId]);
    if (locked.length === 0) {
      throw new NotFoundError("Court not found.");
    }
    await expireDuePendingBookingsForCourts(client, [courtId], now);

    const venue = await getPrimaryVenue(client);
    const curRes = await client.query<{
      id: string;
      name: string;
      surface_label: string;
      image_url: string | null;
      hourly_rate_php: number;
      is_active: boolean;
      sort_order: number;
      row_version: number;
    }>(`SELECT * FROM courts WHERE id = $1`, [courtId]);
    const current = curRes.rows[0]!;

    if (current.row_version !== input.rowVersion) {
      throw new ConflictError("STALE_COURT_VERSION", "Court was modified concurrently. Refresh and retry.");
    }

    // Check active future reservations if disabling court
    if (input.isActive === false && current.is_active) {
      const activeRes = await client.query<{
        id: string;
        reference: string;
        status: string;
        starts_at: Date;
        ends_at: Date;
      }>(
        `SELECT id, reference, status, starts_at, ends_at
         FROM bookings
         WHERE court_id = $1
           AND status IN ('AWAITING_PAYMENT_PROOF', 'PENDING', 'CONFIRMED')
           AND ends_at > $2
         ORDER BY starts_at ASC`,
        [courtId, now],
      );

      if (activeRes.rows.length > 0) {
        const conflicts: ScheduleConflictItem[] = activeRes.rows.map((b) => ({
          kind: "BOOKING",
          id: b.id,
          reference: b.reference,
          courtId,
          courtName: current.name,
          status: b.status,
          startsAtIso: b.starts_at.toISOString(),
          endsAtIso: b.ends_at.toISOString(),
          summary: `${b.reference} (${b.status})`,
        }));
        throw new ConflictError(
          "CONFIGURATION_CONFLICT",
          `Cannot disable ${current.name} while ${conflicts.length} future reservation(s) remain active. Cancel or reschedule them first.`,
          { conflicts },
        );
      }
    }

    // Check active future reservations against tightened weekly hours
    if (input.weeklyHours) {
      const hoursByDow = new Map(input.weeklyHours.map((h) => [h.dayOfWeek, h]));
      const activeRes = await client.query<{
        id: string;
        reference: string;
        status: string;
        starts_at: Date;
        ends_at: Date;
        slot_starts: Date[];
      }>(
        `SELECT id, reference, status, starts_at, ends_at, slot_starts
         FROM bookings
         WHERE court_id = $1
           AND status IN ('AWAITING_PAYMENT_PROOF', 'PENDING', 'CONFIRMED')
           AND ends_at > $2
         ORDER BY starts_at ASC`,
        [courtId, now],
      );

      const closuresRes = await client.query<{
        closure_date: string;
        is_closed: boolean;
        open_time: string | null;
        close_time: string | null;
      }>(
        `SELECT closure_date::text, is_closed, open_time::text, close_time::text
         FROM special_closures
         WHERE venue_id = $1 AND (court_id = $2 OR court_id IS NULL)`,
        [venue.id, courtId],
      );
      const overrideDates = new Set(closuresRes.rows.map((c) => c.closure_date));

      const conflicts: ScheduleConflictItem[] = [];
      for (const b of activeRes.rows) {
        const localDate = getVenueLocalDateStr(b.starts_at, venue.timezone);
        if (overrideDates.has(localDate)) {
          continue;
        }
        const hasSlotConflict = b.slot_starts.some((slotStart) => {
          const slotEnd = new Date(slotStart.getTime() + SLOT_DURATION_MINUTES * 60_000);
          const dtStart = toVenueDateTime(slotStart, venue.timezone);
          const dtEnd = toVenueDateTime(new Date(slotEnd.getTime() - 1), venue.timezone);
          const dow = dtStart.weekday % 7;
          const schedule = hoursByDow.get(dow);
          const startMin = dtStart.hour * 60 + dtStart.minute;
          const endMin = dtEnd.hour * 60 + dtEnd.minute + 1;
          return (
            !schedule ||
            !schedule.isOpen ||
            startMin < parseTimeToMinutes(schedule.openTime) ||
            endMin > parseTimeToMinutes(schedule.closeTime)
          );
        });

        if (hasSlotConflict) {
          conflicts.push({
            kind: "BOOKING",
            id: b.id,
            reference: b.reference,
            courtId,
            courtName: current.name,
            status: b.status,
            startsAtIso: b.starts_at.toISOString(),
            endsAtIso: b.ends_at.toISOString(),
            summary: `${b.reference} falls outside updated operating hours`,
          });
        }
      }

      if (conflicts.length > 0) {
        throw new ConflictError(
          "CONFIGURATION_CONFLICT",
          `Updated operating hours conflict with ${conflicts.length} active reservation(s). Resolve them before narrowing hours.`,
          { conflicts },
        );
      }

      for (const h of input.weeklyHours) {
        await client.query(
          `INSERT INTO court_weekly_hours (court_id, day_of_week, is_open, open_time, close_time)
           VALUES ($1, $2, $3, $4::time, $5::time)
           ON CONFLICT (court_id, day_of_week)
           DO UPDATE SET is_open = EXCLUDED.is_open, open_time = EXCLUDED.open_time, close_time = EXCLUDED.close_time`,
          [courtId, h.dayOfWeek, h.isOpen, `${h.openTime}:00`, `${h.closeTime}:00`],
        );
      }
    }

    const nextHourlyRatePhp = input.hourlyRatePhp ?? current.hourly_rate_php;
    const nextVersion = current.row_version + 1;
    await client.query(
      `UPDATE courts
       SET name = $2,
           surface_label = $3,
           image_url = $4,
           hourly_rate_php = $5,
           is_active = $6,
           sort_order = $7,
           row_version = $8,
           updated_at = $9
       WHERE id = $1`,
      [
        courtId,
        input.name ?? current.name,
        input.surfaceLabel ?? current.surface_label,
        input.imageUrl !== undefined ? input.imageUrl : current.image_url,
        nextHourlyRatePhp,
        input.isActive !== undefined ? input.isActive : current.is_active,
        input.sortOrder !== undefined ? input.sortOrder : current.sort_order,
        nextVersion,
        now,
      ],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "court",
      entityId: courtId,
      action: "COURT_UPDATED",
      previousValue: {
        name: current.name,
        hourlyRatePhp: current.hourly_rate_php,
        isActive: current.is_active,
      },
      newValue: {
        name: input.name ?? current.name,
        hourlyRatePhp: nextHourlyRatePhp,
        isActive: input.isActive ?? current.is_active,
        weeklyHoursUpdated: Boolean(input.weeklyHours),
      },
    });
  }, pool);
}

export async function listCourtBlocksAdmin(pool: Pool = getPool()) {
  const venue = await getPrimaryVenue(pool);
  const res = await pool.query<{
    id: string;
    court_id: string;
    court_name: string;
    starts_at: Date;
    ends_at: Date;
    reason: string;
    is_active: boolean;
    created_at: Date;
  }>(
    `SELECT cb.id, cb.court_id, c.name AS court_name, cb.starts_at, cb.ends_at, cb.reason, cb.is_active, cb.created_at
     FROM court_blocks cb
     JOIN courts c ON c.id = cb.court_id
     WHERE c.venue_id = $1 AND cb.is_active = true
     ORDER BY cb.starts_at ASC`,
    [venue.id],
  );
  return res.rows.map((r) => ({
    id: r.id,
    courtId: r.court_id,
    courtName: r.court_name,
    startsAtIso: r.starts_at.toISOString(),
    endsAtIso: r.ends_at.toISOString(),
    reason: r.reason,
    createdAtIso: r.created_at.toISOString(),
  }));
}

export async function createCourtBlockAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  input: {
    courtId: string;
    startsAt: string;
    endsAt: string;
    reason: string;
  },
  nowOverride?: Date,
) {
  const now = getServerNow(nowOverride);
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || !(startsAt < endsAt)) {
    throw new ValidationError("Block start time must be before end time.");
  }

  return withTransaction(async (client) => {
    const locked = await lockCourts(client, [input.courtId]);
    if (locked.length === 0) {
      throw new NotFoundError("Court not found.");
    }
    await expireDuePendingBookingsForCourts(client, [input.courtId], now);

    // Check active overlapping bookings or blocks for clear conflict reporting
    const overlapRes = await client.query<{
      kind: "BOOKING" | "BLOCK";
      allocation_id: string;
      booking_id: string | null;
      reference: string | null;
      status: string | null;
      block_id: string | null;
      block_reason: string | null;
      starts_at: Date;
      ends_at: Date;
      court_name: string;
    }>(
      `SELECT
         a.kind,
         a.id AS allocation_id,
         a.booking_id,
         b.reference,
         b.status::text,
         a.block_id,
         cb.reason AS block_reason,
         a.starts_at,
         a.ends_at,
         c.name AS court_name
       FROM allocations a
       JOIN courts c ON c.id = a.court_id
       LEFT JOIN bookings b ON b.id = a.booking_id
       LEFT JOIN court_blocks cb ON cb.id = a.block_id
       WHERE a.court_id = $1
         AND a.is_active = true
         AND a.interval_range && tstzrange($2, $3, '[)')`,
      [input.courtId, startsAt, endsAt],
    );

    if (overlapRes.rows.length > 0) {
      const conflicts: ScheduleConflictItem[] = overlapRes.rows.map((r) => ({
        kind: r.kind,
        id: r.booking_id ?? r.block_id ?? r.allocation_id,
        reference: r.reference ?? undefined,
        courtId: input.courtId,
        courtName: r.court_name,
        status: r.status ?? "BLOCKED",
        startsAtIso: r.starts_at.toISOString(),
        endsAtIso: r.ends_at.toISOString(),
        summary: r.reference
          ? `${r.reference} (${r.status})`
          : `Block: ${r.block_reason ?? "Maintenance"}`,
      }));
      throw new ConflictError(
        "CONFIGURATION_CONFLICT",
        "Blocked period overlaps existing reservations or blocks. Resolve conflicts before blocking.",
        { conflicts },
      );
    }

    const blockRes = await client.query<{ id: string }>(
      `INSERT INTO court_blocks (court_id, starts_at, ends_at, reason, is_active, created_by_admin_id)
       VALUES ($1, $2, $3, $4, true, $5)
       RETURNING id`,
      [input.courtId, startsAt, endsAt, input.reason.trim(), admin.adminUserId],
    );
    const blockId = blockRes.rows[0]!.id;

    try {
      await client.query(
        `INSERT INTO allocations (court_id, starts_at, ends_at, kind, block_id, is_active)
         VALUES ($1, $2, $3, 'BLOCK', $4, true)`,
        [input.courtId, startsAt, endsAt, blockId],
      );
    } catch (err) {
      if (isExclusionViolation(err)) {
        throw new ConflictError(
          "CONFIGURATION_CONFLICT",
          "Blocked period overlaps an active allocation.",
        );
      }
      throw err;
    }

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "court_block",
      entityId: blockId,
      action: "COURT_BLOCK_CREATED",
      reason: input.reason.trim(),
      newValue: {
        courtId: input.courtId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
    });

    return { id: blockId };
  }, pool);
}

export async function releaseCourtBlockAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  blockId: string,
  nowOverride?: Date,
) {
  const now = getServerNow(nowOverride);

  return withTransaction(async (client) => {
    const pre = await client.query<{ id: string; court_id: string; is_active: boolean; reason: string }>(
      `SELECT id, court_id, is_active, reason FROM court_blocks WHERE id = $1`,
      [blockId],
    );
    const block = pre.rows[0];
    if (!block) {
      throw new NotFoundError("Blocked period not found.");
    }
    await lockCourts(client, [block.court_id]);

    if (!block.is_active) {
      return;
    }

    await client.query(
      `UPDATE court_blocks SET is_active = false, released_at = $2 WHERE id = $1`,
      [blockId, now],
    );
    await client.query(
      `UPDATE allocations SET is_active = false, released_at = $2 WHERE block_id = $1 AND is_active = true`,
      [blockId, now],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "court_block",
      entityId: blockId,
      action: "COURT_BLOCK_RELEASED",
      reason: block.reason,
    });
  }, pool);
}

export async function listClosuresAdmin(pool: Pool = getPool()) {
  const venue = await getPrimaryVenue(pool);
  const res = await pool.query<{
    id: string;
    court_id: string | null;
    court_name: string | null;
    closure_date: string;
    is_closed: boolean;
    open_time: string | null;
    close_time: string | null;
    reason: string;
    created_at: Date;
  }>(
    `SELECT sc.id, sc.court_id, c.name AS court_name, sc.closure_date::text, sc.is_closed,
            sc.open_time::text, sc.close_time::text, sc.reason, sc.created_at
     FROM special_closures sc
     LEFT JOIN courts c ON c.id = sc.court_id
     WHERE sc.venue_id = $1
     ORDER BY sc.closure_date ASC, c.sort_order ASC NULLS FIRST`,
    [venue.id],
  );

  return res.rows.map((r) => ({
    id: r.id,
    courtId: r.court_id,
    courtName: r.court_name ?? "All courts (Venue-wide)",
    closureDate: r.closure_date,
    isClosed: r.is_closed,
    openTime: r.open_time ? r.open_time.slice(0, 5) : null,
    closeTime: r.close_time ? r.close_time.slice(0, 5) : null,
    reason: r.reason,
    createdAtIso: r.created_at.toISOString(),
  }));
}

export async function createSpecialClosureAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  input: {
    courtId?: string | null;
    closureDate: string;
    isClosed: boolean;
    openTime?: string | null;
    closeTime?: string | null;
    reason: string;
  },
  nowOverride?: Date,
) {
  const now = getServerNow(nowOverride);

  return withTransaction(async (client) => {
    const venue = await getPrimaryVenue(client);
    const allCourts = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM courts WHERE venue_id = $1 ORDER BY id ASC`,
      [venue.id],
    );
    const targetCourtIds = input.courtId ? [input.courtId] : allCourts.rows.map((c) => c.id);
    await lockCourts(client, targetCourtIds);
    await expireDuePendingBookingsForCourts(client, targetCourtIds, now);

    const { dayStartUtc, dayEndUtc } = localDateToUtcRange(input.closureDate, venue.timezone);

    // For venue-wide closure, skip courts that already have a court-specific override on that date
    const courtSpecificOverrides = !input.courtId
      ? new Set(
          (
            await client.query<{ court_id: string }>(
              `SELECT court_id FROM special_closures
               WHERE venue_id = $1 AND closure_date = $2::date AND court_id IS NOT NULL`,
              [venue.id, input.closureDate],
            )
          ).rows.map((r) => r.court_id),
        )
      : new Set<string>();

    const affectedCourtIds = targetCourtIds.filter((id) => !courtSpecificOverrides.has(id));
    if (affectedCourtIds.length > 0) {
      const activeRes = await client.query<{
        id: string;
        reference: string;
        court_id: string;
        court_name: string;
        status: string;
        starts_at: Date;
        ends_at: Date;
      }>(
        `SELECT b.id, b.reference, b.court_id, c.name AS court_name, b.status, b.starts_at, b.ends_at
         FROM bookings b
         JOIN courts c ON c.id = b.court_id
         WHERE b.court_id = ANY($1::uuid[])
           AND b.status IN ('AWAITING_PAYMENT_PROOF', 'PENDING', 'CONFIRMED')
           AND b.starts_at < $3
           AND b.ends_at > $2
         ORDER BY b.starts_at ASC`,
        [affectedCourtIds, dayStartUtc, dayEndUtc],
      );

      const openUtc = !input.isClosed
        ? localDateAndTimeToUtc(input.closureDate, input.openTime!, venue.timezone)
        : null;
      const closeUtc = !input.isClosed
        ? localDateAndTimeToUtc(input.closureDate, input.closeTime!, venue.timezone)
        : null;

      const conflicts: ScheduleConflictItem[] = activeRes.rows
        .filter((b) => {
          if (input.isClosed) return true;
          return (
            b.starts_at.getTime() < openUtc!.getTime() ||
            b.ends_at.getTime() > closeUtc!.getTime()
          );
        })
        .map((b) => ({
          kind: "BOOKING",
          id: b.id,
          reference: b.reference,
          courtId: b.court_id,
          courtName: b.court_name,
          status: b.status,
          startsAtIso: b.starts_at.toISOString(),
          endsAtIso: b.ends_at.toISOString(),
          summary: `${b.reference} (${b.status})`,
        }));

      if (conflicts.length > 0) {
        throw new ConflictError(
          "CONFIGURATION_CONFLICT",
          `Special closure conflicts with ${conflicts.length} active reservation(s). Resolve them before saving.`,
          { conflicts },
        );
      }
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO special_closures (
         venue_id, court_id, closure_date, is_closed, open_time, close_time, reason, created_by_admin_id
       ) VALUES ($1, $2, $3::date, $4, $5::time, $6::time, $7, $8)
       RETURNING id`,
      [
        venue.id,
        input.courtId ?? null,
        input.closureDate,
        input.isClosed,
        input.isClosed ? null : `${input.openTime}:00`,
        input.isClosed ? null : `${input.closeTime}:00`,
        input.reason.trim(),
        admin.adminUserId,
      ],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "special_closure",
      entityId: inserted.rows[0]!.id,
      action: "SPECIAL_CLOSURE_CREATED",
      reason: input.reason.trim(),
      newValue: input,
    });

    return { id: inserted.rows[0]!.id };
  }, pool);
}

export async function deleteSpecialClosureAdmin(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  closureId: string,
) {
  return withTransaction(async (client) => {
    const res = await client.query<{ id: string; closure_date: string; reason: string }>(
      `DELETE FROM special_closures WHERE id = $1 RETURNING id, closure_date::text, reason`,
      [closureId],
    );
    if (!res.rows[0]) {
      throw new NotFoundError("Special closure not found.");
    }
    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "special_closure",
      entityId: closureId,
      action: "SPECIAL_CLOSURE_DELETED",
      reason: res.rows[0].reason,
      previousValue: { closureDate: res.rows[0].closure_date },
    });
  }, pool);
}
