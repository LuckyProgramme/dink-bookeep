import type { PoolClient } from "pg";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import {
  addMinutes,
  formatMinutesTo12h,
  formatVenueTime,
  getVenueDateWindowBounds,
  isSameVenueLocalDate,
  localDateAndTimeToUtc,
  localDateToUtcRange,
  parseTimeToMinutes,
  startOfCurrentHour,
} from "@/lib/time";
import type { DbQueryable } from "@/lib/db";
import { SLOT_DURATION_MINUTES, parseSlotInputToUtc } from "./slots";
import type { VenuePolicy } from "./types";

export interface EffectiveOperatingHours {
  isOpen: boolean;
  openTimeHm: string;
  closeTimeHm: string;
  openUtc: Date;
  closeUtc: Date;
  closureReason: string | null;
  hoursLabel: string;
}

export async function getPrimaryVenue(db: DbQueryable): Promise<VenuePolicy> {
  const res = await db.query<{
    id: string;
    slug: string;
    name: string;
    timezone: string;
    slot_interval_minutes: number;
    max_slots_per_booking: number | null;
    booking_window_days: number;
    min_notice_minutes: number;
    hold_duration_minutes: number;
    approval_service_hours_note: string;
    admin_notification_email: string;
    payment_instructions: string;
    payment_qr_url: string | null;
    has_custom_qr: boolean;
    payment_qr_updated_at: Date | null;
    retention_days: number;
    policy_version: number;
    row_version: number;
  }>(
    `SELECT
       id, slug, name, timezone, slot_interval_minutes, max_slots_per_booking,
       booking_window_days, min_notice_minutes,
       hold_duration_minutes, approval_service_hours_note, admin_notification_email,
       payment_instructions, payment_qr_url,
       (payment_qr_data IS NOT NULL) AS has_custom_qr,
       payment_qr_updated_at,
       retention_days, policy_version, row_version
     FROM venues
     ORDER BY created_at ASC
     LIMIT 1`,
  );

  const row = res.rows[0];
  if (!row) {
    throw new NotFoundError("Venue configuration has not been initialized.", "VENUE_NOT_CONFIGURED");
  }

  const paymentQrUrl = row.has_custom_qr
    ? `/api/public/venue/payment-qr?v=${row.payment_qr_updated_at?.getTime() ?? row.row_version}`
    : (row.payment_qr_url ?? "/gcash-reference.jpeg");

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    timezone: row.timezone,
    slotIntervalMinutes: SLOT_DURATION_MINUTES,
    maxSlotsPerBooking: row.max_slots_per_booking ?? null,
    bookingWindowDays: row.booking_window_days,
    minNoticeMinutes: row.min_notice_minutes,
    holdDurationMinutes: row.hold_duration_minutes,
    approvalServiceHoursNote: row.approval_service_hours_note,
    adminNotificationEmail: row.admin_notification_email,
    paymentInstructions: row.payment_instructions,
    paymentQrUrl,
    hasCustomPaymentQr: row.has_custom_qr,
    retentionDays: row.retention_days ?? 30,
    policyVersion: row.policy_version,
    rowVersion: row.row_version,
  };
}

export async function resolveCourtsEffectiveHoursForDate(
  db: DbQueryable,
  venue: VenuePolicy,
  courtIds: string[],
  localDate: string,
): Promise<Map<string, EffectiveOperatingHours>> {
  const uniqueCourtIds = Array.from(new Set(courtIds.filter(Boolean)));
  const result = new Map<string, EffectiveOperatingHours>();
  if (uniqueCourtIds.length === 0) {
    return result;
  }

  const { dayOfWeek } = localDateToUtcRange(localDate, venue.timezone);

  const [closureRes, weeklyRes] = await Promise.all([
    db.query<{
      court_id: string | null;
      is_closed: boolean;
      open_time: string | null;
      close_time: string | null;
      reason: string;
    }>(
      `SELECT court_id, is_closed, open_time::text, close_time::text, reason
       FROM special_closures
       WHERE venue_id = $1
         AND closure_date = $2::date
         AND (court_id = ANY($3::uuid[]) OR court_id IS NULL)`,
      [venue.id, localDate, uniqueCourtIds],
    ),
    db.query<{
      court_id: string;
      is_open: boolean;
      open_time: string;
      close_time: string;
    }>(
      `SELECT court_id, is_open, open_time::text, close_time::text
       FROM court_weekly_hours
       WHERE court_id = ANY($1::uuid[]) AND day_of_week = $2`,
      [uniqueCourtIds, dayOfWeek],
    ),
  ]);

  let venueClosure: (typeof closureRes.rows)[number] | undefined;
  const courtClosureMap = new Map<string, (typeof closureRes.rows)[number]>();
  for (const row of closureRes.rows) {
    if (row.court_id === null) {
      venueClosure = row;
    } else {
      courtClosureMap.set(row.court_id, row);
    }
  }

  const weeklyMap = new Map<string, (typeof weeklyRes.rows)[number]>();
  for (const row of weeklyRes.rows) {
    weeklyMap.set(row.court_id, row);
  }

  const dummy = localDateAndTimeToUtc(localDate, "00:00", venue.timezone);

  for (const courtId of uniqueCourtIds) {
    const closure = courtClosureMap.get(courtId) ?? venueClosure;
    if (closure) {
      if (closure.is_closed) {
        result.set(courtId, {
          isOpen: false,
          openTimeHm: "00:00",
          closeTimeHm: "00:00",
          openUtc: dummy,
          closeUtc: dummy,
          closureReason: closure.reason,
          hoursLabel: `Closed (${closure.reason})`,
        });
        continue;
      }

      const openHm = closure.open_time!.slice(0, 5);
      const closeHm = closure.close_time!.slice(0, 5);
      result.set(courtId, {
        isOpen: true,
        openTimeHm: openHm,
        closeTimeHm: closeHm,
        openUtc: localDateAndTimeToUtc(localDate, openHm, venue.timezone),
        closeUtc: localDateAndTimeToUtc(localDate, closeHm, venue.timezone),
        closureReason: closure.reason,
        hoursLabel: `${formatMinutesTo12h(parseTimeToMinutes(openHm))} – ${formatMinutesTo12h(parseTimeToMinutes(closeHm))} (${closure.reason})`,
      });
      continue;
    }

    const weekly = weeklyMap.get(courtId);
    if (!weekly || !weekly.is_open) {
      result.set(courtId, {
        isOpen: false,
        openTimeHm: "00:00",
        closeTimeHm: "00:00",
        openUtc: dummy,
        closeUtc: dummy,
        closureReason: "Closed by weekly schedule",
        hoursLabel: "Closed",
      });
      continue;
    }

    const openHm = weekly.open_time.slice(0, 5);
    const closeHm = weekly.close_time.slice(0, 5);
    result.set(courtId, {
      isOpen: true,
      openTimeHm: openHm,
      closeTimeHm: closeHm,
      openUtc: localDateAndTimeToUtc(localDate, openHm, venue.timezone),
      closeUtc: localDateAndTimeToUtc(localDate, closeHm, venue.timezone),
      closureReason: null,
      hoursLabel: `${formatMinutesTo12h(parseTimeToMinutes(openHm))} – ${formatMinutesTo12h(parseTimeToMinutes(closeHm))}`,
    });
  }

  return result;
}

export async function resolveCourtEffectiveHoursForDate(
  db: DbQueryable,
  venue: VenuePolicy,
  courtId: string,
  localDate: string,
): Promise<EffectiveOperatingHours> {
  const hoursMap = await resolveCourtsEffectiveHoursForDate(db, venue, [courtId], localDate);
  return hoursMap.get(courtId)!;
}

export interface ValidatedSlotsResult {
  courtName: string;
  courtHourlyRatePhp: number;
  isActive: boolean;
  localDate: string;
  slotStartsUtc: Date[];
  slotLocals: string[];
  firstSlotStart: Date;
  lastSlotEnd: Date;
}

export async function validateBookingSlotsAgainstPolicy(
  client: PoolClient,
  opts: {
    venue: VenuePolicy;
    courtId: string;
    rawSlots: string[];
    now: Date;
    mode: "GUEST" | "ADMIN_MANUAL" | "ADMIN_RESCHEDULE";
    excludeBookingId?: string;
  },
): Promise<ValidatedSlotsResult> {
  const { venue, courtId, rawSlots, now, mode, excludeBookingId } = opts;

  if (rawSlots.length === 0) {
    throw new ValidationError("Select at least one time slot.");
  }

  if (
    mode === "GUEST" &&
    venue.maxSlotsPerBooking !== null &&
    rawSlots.length > venue.maxSlotsPerBooking
  ) {
    const noun = venue.maxSlotsPerBooking === 1 ? "slot" : "slots";
    throw new AppError(
      400,
      "MAX_SLOTS_EXCEEDED",
      `Maximum of ${venue.maxSlotsPerBooking} ${noun} per booking.`,
      { maxSlotsPerBooking: venue.maxSlotsPerBooking },
    );
  }

  const parsedSlots = rawSlots.map((raw) => parseSlotInputToUtc(raw, venue.timezone));

  // Reject duplicate slots
  const seenMs = new Set<number>();
  for (const s of parsedSlots) {
    const ms = s.utcDate.getTime();
    if (seenMs.has(ms)) {
      throw new ValidationError("Duplicate time slots are not permitted.");
    }
    seenMs.add(ms);
  }

  parsedSlots.sort((a, b) => a.utcDate.getTime() - b.utcDate.getTime());

  const localDate = parsedSlots[0]!.localDate;
  for (const s of parsedSlots) {
    if (s.localDate !== localDate) {
      throw new ValidationError("All selected time slots in a booking must be on the same date.");
    }
    const slotEnd = addMinutes(s.utcDate, SLOT_DURATION_MINUTES);
    if (!isSameVenueLocalDate(s.utcDate, slotEnd, venue.timezone)) {
      throw new ValidationError(
        `Bookings cannot cross local midnight in ${venue.timezone}.`,
      );
    }
  }

  const courtRes = await client.query<{
    id: string;
    name: string;
    hourly_rate_php: number;
    is_active: boolean;
    venue_id: string;
  }>(`SELECT id, name, hourly_rate_php, is_active, venue_id FROM courts WHERE id = $1`, [courtId]);
  const court = courtRes.rows[0];
  if (!court || court.venue_id !== venue.id) {
    throw new NotFoundError("Selected court was not found.");
  }
  if (!court.is_active) {
    throw new ConflictError("COURT_INACTIVE", `${court.name} is currently unavailable for booking.`);
  }

  const { minDate, maxDate } = getVenueDateWindowBounds(now, venue.timezone, venue.bookingWindowDays);
  if (localDate < minDate || localDate > maxDate) {
    throw new ValidationError(
      `Bookings are only permitted within the ${venue.bookingWindowDays}-day booking window (${minDate} to ${maxDate} ${venue.timezone}).`,
    );
  }

  const { dayStartUtc, dayEndUtc } = localDateToUtcRange(localDate, venue.timezone);
  const [hours, allocRes] = await Promise.all([
    resolveCourtEffectiveHoursForDate(client, venue, courtId, localDate),
    client.query<{ starts_at: Date; ends_at: Date; kind: "BOOKING" | "BLOCK" }>(
      `SELECT a.starts_at, a.ends_at, a.kind
       FROM allocations a
       LEFT JOIN bookings b ON b.id = a.booking_id
       WHERE a.court_id = $1
         AND a.is_active = true
         AND a.interval_range && tstzrange($2, $3, '[)')
         ${excludeBookingId ? "AND (a.booking_id IS NULL OR a.booking_id <> $5)" : ""}
         AND (
           a.kind = 'BLOCK'
           OR (
             b.id IS NOT NULL
             AND NOT (
               b.status IN ('AWAITING_PAYMENT_PROOF', 'PENDING')
               AND b.expires_at IS NOT NULL
               AND b.expires_at <= $4
             )
           )
         )`,
      excludeBookingId
        ? [courtId, dayStartUtc, dayEndUtc, now, excludeBookingId]
        : [courtId, dayStartUtc, dayEndUtc, now],
    ),
  ]);

  const earliestGuestStartMs = now.getTime() + venue.minNoticeMinutes * 60_000;
  const adminHourFloorMs = startOfCurrentHour(now).getTime();

  const failedSlotReasons: Array<{ slot: string; label: string; reason: string }> = [];
  let hasScheduleConflict = false;

  for (const s of parsedSlots) {
    const slotStartMs = s.utcDate.getTime();
    const slotEnd = addMinutes(s.utcDate, SLOT_DURATION_MINUTES);
    const slotEndMs = slotEnd.getTime();
    const label = formatVenueTime(s.utcDate, venue.timezone);

    if (!hours.isOpen) {
      hasScheduleConflict = true;
      failedSlotReasons.push({
        slot: s.slotLocal,
        label,
        reason: `${court.name} is closed on ${localDate}${hours.closureReason ? ` (${hours.closureReason})` : ""}`,
      });
      continue;
    }

    if (slotStartMs < hours.openUtc.getTime() || slotEndMs > hours.closeUtc.getTime()) {
      failedSlotReasons.push({
        slot: s.slotLocal,
        label,
        reason: `Outside operating hours (${hours.hoursLabel})`,
      });
      continue;
    }

    if (mode === "GUEST") {
      if (slotStartMs <= now.getTime()) {
        failedSlotReasons.push({
          slot: s.slotLocal,
          label,
          reason: "Time slot is in the past",
        });
        continue;
      }
      if (slotStartMs < earliestGuestStartMs) {
        failedSlotReasons.push({
          slot: s.slotLocal,
          label,
          reason: `Requires at least ${venue.minNoticeMinutes} minutes advance notice`,
        });
        continue;
      }
    } else if (slotStartMs < adminHourFloorMs || slotEndMs <= now.getTime()) {
      failedSlotReasons.push({
        slot: s.slotLocal,
        label,
        reason: "Time slot has already ended",
      });
      continue;
    }

    const overlap = allocRes.rows.find(
      (a) => a.starts_at.getTime() < slotEndMs && a.ends_at.getTime() > slotStartMs,
    );
    if (overlap) {
      hasScheduleConflict = true;
      failedSlotReasons.push({
        slot: s.slotLocal,
        label,
        reason: overlap.kind === "BLOCK" ? "Court blocked" : "Already reserved",
      });
    }
  }

  if (failedSlotReasons.length > 0) {
    const failedSlots = failedSlotReasons.map((f) => f.slot);
    const failedLabels = failedSlotReasons.map((f) => f.label);
    if (hasScheduleConflict) {
      throw new ConflictError(
        "SLOT_UNAVAILABLE",
        `Unavailable time slot(s): ${failedLabels.join(", ")}. Please adjust your selection.`,
        { failedSlots, failedSlotReasons },
      );
    }
    throw new ValidationError(
      `Invalid or unavailable time slot(s): ${failedLabels.join(", ")}.`,
      { failedSlots, failedSlotReasons },
    );
  }

  const slotStartsUtc = parsedSlots.map((s) => s.utcDate);
  const slotLocals = parsedSlots.map((s) => s.slotLocal);
  const firstSlotStart = slotStartsUtc[0]!;
  const lastSlotEnd = addMinutes(slotStartsUtc[slotStartsUtc.length - 1]!, SLOT_DURATION_MINUTES);

  return {
    courtName: court.name,
    courtHourlyRatePhp: court.hourly_rate_php,
    isActive: court.is_active,
    localDate,
    slotStartsUtc,
    slotLocals,
    firstSlotStart,
    lastSlotEnd,
  };
}
