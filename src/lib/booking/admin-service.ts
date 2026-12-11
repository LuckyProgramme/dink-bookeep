import type { Pool } from "pg";
import { PRD_DEFAULTS, getEnv } from "@/lib/config";
import { encryptSecret, generateOpaqueToken, sha256Hex } from "@/lib/crypto";
import { getPool, isExclusionViolation, lockCourts, withTransaction } from "@/lib/db";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { writeAuditEvent } from "@/lib/audit";
import { buildNotificationSubject, type EmailTemplatePayload } from "@/lib/email/templates";
import type { AllowedImageMime } from "@/lib/image-validation";
import {
  addDays,
  addMinutes,
  getServerNow,
  getVenueLocalDateStr,
  localDateToUtcRange,
} from "@/lib/time";
import { normalizeEmail, normalizeFullName, normalizePhone } from "@/lib/validation";
import type { AdminSessionContext } from "@/lib/auth/admin";
import { expireDuePendingBookingsForCourts } from "./expiry";
import {
  getPrimaryVenue,
  resolveCourtsEffectiveHoursForDate,
  validateBookingSlotsAgainstPolicy,
} from "./policy";
import { getRetentionStatusSummary } from "./retention";
import { calculateBookingPricing } from "./pricing";
import { SLOT_DURATION_MINUTES, mergeSlotStartsIntoRanges } from "./slots";
import type {
  BookingCurrency,
  BookingReceiptSummary,
  BookingSource,
  BookingStatus,
  BookingSummaryAdmin,
  NotificationEventType,
  NotificationStatus,
  VenuePolicy,
} from "./types";

interface BookingDbRow {
  id: string;
  venue_id: string;
  court_id: string;
  court_name: string;
  venue_name: string;
  timezone: string;
  reference: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  starts_at: Date;
  ends_at: Date;
  slot_starts: Date[];
  currency: BookingCurrency;
  hourly_rate_php: number;
  total_amount_php: number;
  status: BookingStatus;
  source: BookingSource;
  expires_at: Date | null;
  checked_in_at: Date | null;
  cancellation_requested_at: Date | null;
  cancellation_request_note: string | null;
  decision_reason: string | null;
  decided_at: Date | null;
  policy_version: number;
  row_version: number;
  created_at: Date;
  anonymized_at: Date | null;
  privacy_consent_accepted_at: Date | null;
  privacy_consent_version: string | null;
  receipt_id: string | null;
  receipt_filename: string | null;
  receipt_mime: AllowedImageMime | null;
  receipt_size_bytes: number | null;
  receipt_payment_reference: string | null;
  receipt_uploaded_at: Date | null;
}

function mapBookingRow(r: BookingDbRow): BookingSummaryAdmin {
  const slotStartsIso =
    r.slot_starts && r.slot_starts.length > 0
      ? r.slot_starts.map((d) => d.toISOString()).sort()
      : [r.starts_at.toISOString()];
  const ranges = mergeSlotStartsIntoRanges(slotStartsIso);

  return {
    id: r.id,
    reference: r.reference,
    courtId: r.court_id,
    courtName: r.court_name,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    customerPhone: r.customer_phone,
    startsAtIso: r.starts_at.toISOString(),
    endsAtIso: r.ends_at.toISOString(),
    slotStartsIso,
    ranges,
    totalHours: slotStartsIso.length,
    currency: r.currency,
    hourlyRatePhp: r.hourly_rate_php,
    totalAmountPhp: r.total_amount_php,
    status: r.status,
    source: r.source,
    expiresAtIso: r.expires_at ? r.expires_at.toISOString() : null,
    checkedInAtIso: r.checked_in_at ? r.checked_in_at.toISOString() : null,
    cancellationRequestedAtIso: r.cancellation_requested_at
      ? r.cancellation_requested_at.toISOString()
      : null,
    cancellationRequestNote: r.cancellation_request_note,
    decisionReason: r.decision_reason,
    decidedAtIso: r.decided_at ? r.decided_at.toISOString() : null,
    policyVersion: r.policy_version,
    rowVersion: r.row_version,
    createdAtIso: r.created_at.toISOString(),
    anonymizedAtIso: r.anonymized_at ? r.anonymized_at.toISOString() : null,
    privacyConsentAcceptedAtIso: r.privacy_consent_accepted_at
      ? r.privacy_consent_accepted_at.toISOString()
      : null,
    privacyConsentVersion: r.privacy_consent_version,
    currentReceipt: r.receipt_id
      ? {
          id: r.receipt_id,
          originalFilename: r.receipt_filename!,
          mimeType: r.receipt_mime!,
          sizeBytes: r.receipt_size_bytes!,
          paymentReference: r.receipt_payment_reference,
          uploadedAtIso: r.receipt_uploaded_at!.toISOString(),
          isCurrent: true,
          supersededAtIso: null,
        }
      : null,
  };
}

function mapBookingRowWithEffectiveStatus(
  row: BookingDbRow,
  now: Date,
): BookingSummaryAdmin {
  if (
    (row.status === "AWAITING_PAYMENT_PROOF" || row.status === "PENDING") &&
    row.expires_at &&
    row.expires_at.getTime() <= now.getTime()
  ) {
    return { ...mapBookingRow(row), status: "EXPIRED" as BookingStatus };
  }
  return mapBookingRow(row);
}

const BOOKING_SELECT_WITH_RECEIPT = `
  SELECT
    b.id, b.venue_id, b.court_id, c.name AS court_name, v.name AS venue_name, v.timezone,
    b.reference, b.customer_name, b.customer_email, b.customer_phone,
    b.starts_at, b.ends_at, b.slot_starts, b.currency, b.hourly_rate_php, b.total_amount_php,
    b.status, b.source, b.expires_at, b.checked_in_at,
    b.cancellation_requested_at, b.cancellation_request_note, b.decision_reason,
    b.decided_at, b.policy_version, b.row_version, b.created_at, b.anonymized_at,
    b.privacy_consent_accepted_at, b.privacy_consent_version,
    cr.id AS receipt_id, cr.original_filename AS receipt_filename,
    cr.mime_type AS receipt_mime, cr.size_bytes AS receipt_size_bytes,
    cr.payment_reference AS receipt_payment_reference,
    cr.uploaded_at AS receipt_uploaded_at
  FROM bookings b
  JOIN courts c ON c.id = b.court_id
  JOIN venues v ON v.id = b.venue_id
  LEFT JOIN booking_receipts cr ON cr.booking_id = b.id AND cr.is_current = true
`;

async function fetchBookingForAdminUpdate(
  db: Pool | import("pg").PoolClient,
  bookingId: string,
  forUpdate = true,
): Promise<BookingDbRow> {
  const res = await db.query<BookingDbRow>(
    `${BOOKING_SELECT_WITH_RECEIPT}
     WHERE b.id = $1
     ${forUpdate ? "FOR UPDATE OF b" : ""}`,
    [bookingId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new NotFoundError("Booking not found.");
  }
  return row;
}

function assertExpectedVersion(row: BookingDbRow, expectedRowVersion: number) {
  if (row.row_version !== expectedRowVersion) {
    throw new ConflictError(
      "STALE_BOOKING_VERSION",
      `Booking ${row.reference} was updated elsewhere (current status: ${row.status}). Refresh to continue.`,
      {
        currentStatus: row.status,
        currentRowVersion: row.row_version,
      },
    );
  }
}

export async function createManualBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  input: {
    courtId: string;
    slots: string[];
    customerName: string;
    customerEmail: string;
    customerPhone: string;
  },
  nowOverride?: Date,
): Promise<{ booking: BookingSummaryAdmin; privateStatusUrl: string }> {
  const now = getServerNow(nowOverride);
  if (!Array.isArray(input.slots) || input.slots.length === 0) {
    throw new ValidationError("Select at least one time slot.");
  }

  const normalizedName = normalizeFullName(input.customerName);
  const normalizedEmail = normalizeEmail(input.customerEmail);
  const normalizedPhone = normalizePhone(input.customerPhone);

  return withTransaction(async (client) => {
    const locked = await lockCourts(client, [input.courtId]);
    if (locked.length === 0) {
      throw new NotFoundError("Court not found.");
    }

    await expireDuePendingBookingsForCourts(client, [input.courtId], now);

    const venue = await getPrimaryVenue(client);
    const {
      courtName,
      courtHourlyRatePhp,
      slotStartsUtc,
      slotLocals,
      firstSlotStart,
      lastSlotEnd,
    } = await validateBookingSlotsAgainstPolicy(client, {
      venue,
      courtId: input.courtId,
      rawSlots: input.slots,
      now,
      mode: "ADMIN_MANUAL",
    });

    const pricing = calculateBookingPricing(courtHourlyRatePhp, slotStartsUtc.length);

    const seqRes = await client.query<{ seq: string }>(
      `SELECT nextval('booking_reference_seq')::text AS seq`,
    );
    const reference = `DV-${seqRes.rows[0]!.seq.padStart(5, "0")}`;

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bookings (
         venue_id, court_id, reference, customer_name, customer_email, customer_phone,
         starts_at, ends_at, slot_starts, currency, hourly_rate_php, total_amount_php,
         status, source, expires_at, decided_by_admin_id, decided_at, policy_version
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'CONFIRMED', 'ADMIN_MANUAL', NULL, $13, $14, $15)
       RETURNING id`,
      [
        venue.id,
        input.courtId,
        reference,
        normalizedName,
        normalizedEmail,
        normalizedPhone,
        firstSlotStart,
        lastSlotEnd,
        slotStartsUtc,
        pricing.currency,
        pricing.hourlyRatePhp,
        pricing.totalAmountPhp,
        admin.adminUserId,
        now,
        venue.policyVersion,
      ],
    );
    const bookingId = inserted.rows[0]!.id;

    try {
      for (const slotStart of slotStartsUtc) {
        const slotEnd = addMinutes(slotStart, SLOT_DURATION_MINUTES);
        await client.query(
          `INSERT INTO allocations (court_id, starts_at, ends_at, kind, booking_id, is_active)
           VALUES ($1, $2, $3, 'BOOKING', $4, true)`,
          [input.courtId, slotStart, slotEnd, bookingId],
        );
      }
    } catch (err) {
      if (isExclusionViolation(err)) {
        throw new ConflictError(
          "SLOT_UNAVAILABLE",
          "One or more selected court time slots overlap an existing booking or blocked period.",
        );
      }
      throw err;
    }

    const rawToken = generateOpaqueToken(32);
    await client.query(
      `INSERT INTO booking_private_tokens (booking_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [bookingId, sha256Hex(rawToken), addDays(lastSlotEnd, PRD_DEFAULTS.privateTokenRetentionDaysAfterEnd)],
    );

    const privateStatusUrl = `${getEnv().appBaseUrl}/booking/access#${rawToken}`;
    const slotStartsIso = slotStartsUtc.map((d) => d.toISOString());

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "ADMIN_MANUAL_BOOKING_CREATED",
      newValue: {
        reference,
        courtId: input.courtId,
        startsAt: firstSlotStart.toISOString(),
        endsAt: lastSlotEnd.toISOString(),
        slots: slotLocals,
        totalHours: slotStartsUtc.length,
        currency: pricing.currency,
        hourlyRatePhp: pricing.hourlyRatePhp,
        totalAmountPhp: pricing.totalAmountPhp,
        status: "CONFIRMED",
      },
    });

    const emailPayload: EmailTemplatePayload = {
      reference,
      courtName,
      venueName: venue.name,
      timezone: venue.timezone,
      startsAtIso: firstSlotStart.toISOString(),
      endsAtIso: lastSlotEnd.toISOString(),
      slotStartsIso,
      customerName: normalizedName,
      currency: pricing.currency,
      hourlyRatePhp: pricing.hourlyRatePhp,
      totalAmountPhp: pricing.totalAmountPhp,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload,
         encrypted_private_url, dedupe_key
       ) VALUES ($1, 1, 'BOOKING_CONFIRMED', $2, $3, $4::jsonb, $5, $6)`,
      [
        bookingId,
        normalizedEmail,
        buildNotificationSubject("BOOKING_CONFIRMED", reference),
        JSON.stringify(emailPayload),
        encryptSecret(privateStatusUrl),
        `${bookingId}:BOOKING_CONFIRMED:1`,
      ],
    );

    const bookingRow = await fetchBookingForAdminUpdate(client, bookingId, false);
    return { booking: mapBookingRow(bookingRow), privateStatusUrl };
  }, pool);
}

export async function confirmPendingBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  nowOverride?: Date,
  opts?: { overrideReason?: string },
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);
  const overrideReason = opts?.overrideReason?.trim();

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    await expireDuePendingBookingsForCourts(client, [initial.court_id], now);

    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (row.status === "AWAITING_PAYMENT_PROOF") {
      if (!row.expires_at || now.getTime() >= row.expires_at.getTime()) {
        throw new ConflictError(
          "HOLD_EXPIRED",
          `Hold for booking ${row.reference} has expired and cannot be confirmed.`,
          { currentStatus: "EXPIRED", currentRowVersion: row.row_version },
        );
      }
      if (!overrideReason || overrideReason.length < 3) {
        throw new ValidationError(
          "Booking is awaiting a payment receipt. Provide an override reason (at least 3 characters) to confirm without a receipt.",
        );
      }
    } else if (row.status === "PENDING") {
      if (row.expires_at && now.getTime() >= row.expires_at.getTime()) {
        throw new ConflictError(
          "HOLD_EXPIRED",
          `Hold for booking ${row.reference} has expired and cannot be confirmed.`,
          { currentStatus: "EXPIRED", currentRowVersion: row.row_version },
        );
      }
    } else {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Booking ${row.reference} is ${row.status} and cannot be confirmed.`,
        { currentStatus: row.status, currentRowVersion: row.row_version },
      );
    }

    const isOverride = row.status === "AWAITING_PAYMENT_PROOF";
    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET status = 'CONFIRMED',
           expires_at = NULL,
           decision_reason = COALESCE($5, decision_reason),
           decided_by_admin_id = $2,
           decided_at = $3,
           row_version = $4,
           updated_at = $3
       WHERE id = $1`,
      [bookingId, admin.adminUserId, now, newVersion, isOverride ? overrideReason : null],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: isOverride ? "BOOKING_CONFIRMED_WITHOUT_RECEIPT" : "BOOKING_CONFIRMED",
      reason: isOverride ? overrideReason : null,
      previousValue: { status: row.status, rowVersion: row.row_version },
      newValue: { status: "CONFIRMED", rowVersion: newVersion },
      metadata: { reference: row.reference },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: row.reference,
      courtName: row.court_name,
      venueName: row.venue_name,
      timezone: row.timezone,
      startsAtIso: row.starts_at.toISOString(),
      endsAtIso: row.ends_at.toISOString(),
      slotStartsIso: row.slot_starts.map((d) => d.toISOString()),
      customerName: row.customer_name,
      currency: row.currency,
      hourlyRatePhp: row.hourly_rate_php,
      totalAmountPhp: row.total_amount_php,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload, dedupe_key
       ) VALUES ($1, $2, 'BOOKING_CONFIRMED', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        bookingId,
        newVersion,
        row.customer_email,
        buildNotificationSubject("BOOKING_CONFIRMED", row.reference),
        JSON.stringify(emailPayload),
        `${bookingId}:BOOKING_CONFIRMED:${newVersion}`,
      ],
    );

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function requestReceiptReupload(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  reason: string,
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);
  const cleanReason = reason.trim();

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    await expireDuePendingBookingsForCourts(client, [initial.court_id], now);

    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (row.status !== "PENDING") {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Booking ${row.reference} is ${row.status}. Only Pending approval bookings can request a new receipt.`,
        { currentStatus: row.status, currentRowVersion: row.row_version },
      );
    }

    if (now.getTime() >= row.starts_at.getTime()) {
      throw new ConflictError(
        "BOOKING_ALREADY_STARTED",
        "Cannot request a new receipt after the scheduled booking start time.",
      );
    }

    const venue = await getPrimaryVenue(client);
    const holdCandidate = addMinutes(now, venue.holdDurationMinutes);
    const newExpiresAt =
      holdCandidate.getTime() < row.starts_at.getTime()
        ? holdCandidate
        : new Date(row.starts_at.getTime());

    if (newExpiresAt.getTime() <= now.getTime()) {
      throw new ConflictError(
        "BOOKING_TOO_SOON",
        "Insufficient time remaining before start to request a new receipt.",
      );
    }

    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET status = 'AWAITING_PAYMENT_PROOF',
           expires_at = $2,
           decision_reason = $3,
           decided_by_admin_id = $4,
           decided_at = $5,
           row_version = $6,
           updated_at = $5
       WHERE id = $1`,
      [bookingId, newExpiresAt, cleanReason, admin.adminUserId, now, newVersion],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "RECEIPT_REUPLOAD_REQUESTED",
      reason: cleanReason,
      previousValue: { status: "PENDING", rowVersion: row.row_version },
      newValue: {
        status: "AWAITING_PAYMENT_PROOF",
        expiresAt: newExpiresAt.toISOString(),
        rowVersion: newVersion,
      },
      metadata: { reference: row.reference },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: row.reference,
      courtName: row.court_name,
      venueName: row.venue_name,
      timezone: row.timezone,
      startsAtIso: row.starts_at.toISOString(),
      endsAtIso: row.ends_at.toISOString(),
      slotStartsIso: row.slot_starts.map((d) => d.toISOString()),
      expiresAtIso: newExpiresAt.toISOString(),
      reason: cleanReason,
      customerName: row.customer_name,
      currency: row.currency,
      hourlyRatePhp: row.hourly_rate_php,
      totalAmountPhp: row.total_amount_php,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload, dedupe_key
       ) VALUES ($1, $2, 'RECEIPT_REUPLOAD_REQUESTED', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        bookingId,
        newVersion,
        row.customer_email,
        buildNotificationSubject("RECEIPT_REUPLOAD_REQUESTED", row.reference),
        JSON.stringify(emailPayload),
        `${bookingId}:RECEIPT_REUPLOAD_REQUESTED:${newVersion}`,
      ],
    );

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function declinePendingBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  reason: string,
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);
  const cleanReason = reason.trim();

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    await expireDuePendingBookingsForCourts(client, [initial.court_id], now);

    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (row.status !== "PENDING" && row.status !== "AWAITING_PAYMENT_PROOF") {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Booking ${row.reference} is ${row.status} and cannot be declined.`,
        { currentStatus: row.status, currentRowVersion: row.row_version },
      );
    }

    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET status = 'DECLINED',
           expires_at = NULL,
           decision_reason = $2,
           decided_by_admin_id = $3,
           decided_at = $4,
           row_version = $5,
           updated_at = $4
       WHERE id = $1`,
      [bookingId, cleanReason, admin.adminUserId, now, newVersion],
    );

    await client.query(
      `UPDATE allocations
       SET is_active = false,
           released_at = $2
       WHERE booking_id = $1 AND is_active = true`,
      [bookingId, now],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_DECLINED",
      reason: cleanReason,
      previousValue: { status: row.status, rowVersion: row.row_version },
      newValue: { status: "DECLINED", rowVersion: newVersion },
      metadata: { reference: row.reference },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: row.reference,
      courtName: row.court_name,
      venueName: row.venue_name,
      timezone: row.timezone,
      startsAtIso: row.starts_at.toISOString(),
      endsAtIso: row.ends_at.toISOString(),
      slotStartsIso: row.slot_starts.map((d) => d.toISOString()),
      reason: cleanReason,
      customerName: row.customer_name,
      currency: row.currency,
      hourlyRatePhp: row.hourly_rate_php,
      totalAmountPhp: row.total_amount_php,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload, dedupe_key
       ) VALUES ($1, $2, 'BOOKING_DECLINED', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        bookingId,
        newVersion,
        row.customer_email,
        buildNotificationSubject("BOOKING_DECLINED", row.reference),
        JSON.stringify(emailPayload),
        `${bookingId}:BOOKING_DECLINED:${newVersion}`,
      ],
    );

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function cancelBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  reason: string,
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);
  const cleanReason = reason.trim();

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    await expireDuePendingBookingsForCourts(client, [initial.court_id], now);

    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (
      row.status !== "AWAITING_PAYMENT_PROOF" &&
      row.status !== "PENDING" &&
      row.status !== "CONFIRMED"
    ) {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Booking ${row.reference} is ${row.status} and cannot be cancelled.`,
        { currentStatus: row.status, currentRowVersion: row.row_version },
      );
    }

    if (now.getTime() >= row.starts_at.getTime()) {
      throw new ConflictError(
        "BOOKING_ALREADY_STARTED",
        "Bookings cannot be cancelled after their scheduled start time.",
      );
    }

    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET status = 'CANCELLED',
           expires_at = NULL,
           decision_reason = $2,
           decided_by_admin_id = $3,
           decided_at = $4,
           row_version = $5,
           updated_at = $4
       WHERE id = $1`,
      [bookingId, cleanReason, admin.adminUserId, now, newVersion],
    );

    await client.query(
      `UPDATE allocations
       SET is_active = false,
           released_at = $2
       WHERE booking_id = $1 AND is_active = true`,
      [bookingId, now],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_CANCELLED",
      reason: cleanReason,
      previousValue: { status: row.status, rowVersion: row.row_version },
      newValue: { status: "CANCELLED", rowVersion: newVersion },
      metadata: { reference: row.reference },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: row.reference,
      courtName: row.court_name,
      venueName: row.venue_name,
      timezone: row.timezone,
      startsAtIso: row.starts_at.toISOString(),
      endsAtIso: row.ends_at.toISOString(),
      slotStartsIso: row.slot_starts.map((d) => d.toISOString()),
      reason: cleanReason,
      customerName: row.customer_name,
      currency: row.currency,
      hourlyRatePhp: row.hourly_rate_php,
      totalAmountPhp: row.total_amount_php,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload, dedupe_key
       ) VALUES ($1, $2, 'BOOKING_CANCELLED', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        bookingId,
        newVersion,
        row.customer_email,
        buildNotificationSubject("BOOKING_CANCELLED", row.reference),
        JSON.stringify(emailPayload),
        `${bookingId}:BOOKING_CANCELLED:${newVersion}`,
      ],
    );

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function rescheduleBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  input: {
    rowVersion: number;
    courtId: string;
    slots: string[];
    reason: string;
  },
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);
  if (!Array.isArray(input.slots) || input.slots.length === 0) {
    throw new ValidationError("Select at least one time slot.");
  }
  const cleanReason = input.reason.trim();

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    const courtsToLock = [initial.court_id, input.courtId];
    await lockCourts(client, courtsToLock);

    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    if (row.court_id !== initial.court_id) {
      throw new ConflictError(
        "STALE_BOOKING_VERSION",
        `Booking ${row.reference} was moved concurrently. Refresh and retry.`,
        { currentStatus: row.status, currentRowVersion: row.row_version },
      );
    }
    assertExpectedVersion(row, input.rowVersion);

    await expireDuePendingBookingsForCourts(client, courtsToLock, now);
    const afterExpiry = await fetchBookingForAdminUpdate(client, bookingId, true);

    if (
      afterExpiry.status !== "AWAITING_PAYMENT_PROOF" &&
      afterExpiry.status !== "PENDING" &&
      afterExpiry.status !== "CONFIRMED"
    ) {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Booking ${afterExpiry.reference} is ${afterExpiry.status} and cannot be rescheduled.`,
        { currentStatus: afterExpiry.status, currentRowVersion: afterExpiry.row_version },
      );
    }

    if (now.getTime() >= afterExpiry.starts_at.getTime()) {
      throw new ConflictError(
        "BOOKING_ALREADY_STARTED",
        "Bookings cannot be rescheduled after their original start time.",
      );
    }

    const venue = await getPrimaryVenue(client);
    const {
      courtName: newCourtName,
      slotStartsUtc,
      slotLocals,
      firstSlotStart: newStartsAt,
      lastSlotEnd: newEndsAt,
    } = await validateBookingSlotsAgainstPolicy(client, {
      venue,
      courtId: input.courtId,
      rawSlots: input.slots,
      now,
      mode: "ADMIN_RESCHEDULE",
      excludeBookingId: bookingId,
    });

    let newExpiresAt: Date | null = null;
    if (afterExpiry.expires_at) {
      const oldExp = afterExpiry.expires_at;
      newExpiresAt =
        oldExp.getTime() < newStartsAt.getTime() ? oldExp : new Date(newStartsAt.getTime());
      if (newExpiresAt.getTime() <= now.getTime()) {
        throw new ConflictError(
          "BOOKING_EXPIRED",
          "Hold expires before the selected reschedule start time.",
        );
      }
    }

    // Release old allocation first inside transaction, then acquire new allocations
    await client.query(
      `UPDATE allocations
       SET is_active = false,
           released_at = $2
       WHERE booking_id = $1 AND is_active = true`,
      [bookingId, now],
    );

    // Keep original booking's locked hourly rate; adjust total only if hour count changes
    const lockedPricing = calculateBookingPricing(
      afterExpiry.hourly_rate_php,
      slotStartsUtc.length,
    );

    const newVersion = afterExpiry.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET court_id = $2,
           starts_at = $3,
           ends_at = $4,
           slot_starts = $5,
           total_amount_php = $6,
           expires_at = $7,
           decision_reason = $8,
           row_version = $9,
           updated_at = $10
       WHERE id = $1`,
      [
        bookingId,
        input.courtId,
        newStartsAt,
        newEndsAt,
        slotStartsUtc,
        lockedPricing.totalAmountPhp,
        newExpiresAt,
        cleanReason,
        newVersion,
        now,
      ],
    );

    try {
      for (const slotStart of slotStartsUtc) {
        const slotEnd = addMinutes(slotStart, SLOT_DURATION_MINUTES);
        await client.query(
          `INSERT INTO allocations (court_id, starts_at, ends_at, kind, booking_id, is_active)
           VALUES ($1, $2, $3, 'BOOKING', $4, true)`,
          [input.courtId, slotStart, slotEnd, bookingId],
        );
      }
    } catch (err) {
      if (isExclusionViolation(err)) {
        throw new ConflictError(
          "SLOT_UNAVAILABLE",
          "Target court and time slot(s) overlap an existing reservation or block. Original reservation kept.",
        );
      }
      throw err;
    }

    await client.query(
      `UPDATE booking_private_tokens
       SET expires_at = GREATEST(expires_at, $2)
       WHERE booking_id = $1 AND revoked_at IS NULL`,
      [bookingId, addDays(newEndsAt, PRD_DEFAULTS.privateTokenRetentionDaysAfterEnd)],
    );

    const slotStartsIso = slotStartsUtc.map((d) => d.toISOString());

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_RESCHEDULED",
      reason: cleanReason,
      previousValue: {
        courtId: afterExpiry.court_id,
        courtName: afterExpiry.court_name,
        startsAt: afterExpiry.starts_at.toISOString(),
        endsAt: afterExpiry.ends_at.toISOString(),
        slotStarts: afterExpiry.slot_starts.map((d) => d.toISOString()),
        totalAmountPhp: afterExpiry.total_amount_php,
        expiresAt: afterExpiry.expires_at ? afterExpiry.expires_at.toISOString() : null,
      },
      newValue: {
        courtId: input.courtId,
        courtName: newCourtName,
        startsAt: newStartsAt.toISOString(),
        endsAt: newEndsAt.toISOString(),
        slots: slotLocals,
        totalHours: slotStartsUtc.length,
        hourlyRatePhp: lockedPricing.hourlyRatePhp,
        totalAmountPhp: lockedPricing.totalAmountPhp,
        expiresAt: newExpiresAt ? newExpiresAt.toISOString() : null,
      },
      metadata: { reference: afterExpiry.reference },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: afterExpiry.reference,
      courtName: newCourtName,
      venueName: afterExpiry.venue_name,
      timezone: afterExpiry.timezone,
      startsAtIso: newStartsAt.toISOString(),
      endsAtIso: newEndsAt.toISOString(),
      slotStartsIso,
      expiresAtIso: newExpiresAt ? newExpiresAt.toISOString() : null,
      reason: cleanReason,
      customerName: afterExpiry.customer_name,
      currency: afterExpiry.currency,
      hourlyRatePhp: lockedPricing.hourlyRatePhp,
      totalAmountPhp: lockedPricing.totalAmountPhp,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload, dedupe_key
       ) VALUES ($1, $2, 'BOOKING_RESCHEDULED', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        bookingId,
        newVersion,
        afterExpiry.customer_email,
        buildNotificationSubject("BOOKING_RESCHEDULED", afterExpiry.reference),
        JSON.stringify(emailPayload),
        `${bookingId}:BOOKING_RESCHEDULED:${newVersion}`,
      ],
    );

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function checkInBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (row.status !== "CONFIRMED") {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        "Only confirmed bookings can be checked in.",
      );
    }
    if (row.checked_in_at) {
      return mapBookingRow(row);
    }

    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET checked_in_at = $2,
           row_version = $3,
           updated_at = $2
       WHERE id = $1`,
      [bookingId, now, newVersion],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_CHECKED_IN",
      previousValue: { checkedInAt: null },
      newValue: { checkedInAt: now.toISOString(), status: "CONFIRMED" },
      metadata: { reference: row.reference },
    });

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function undoCheckInBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  reason: string,
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);
  const cleanReason = reason.trim();

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (row.status !== "CONFIRMED" || !row.checked_in_at) {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        "Booking does not have an active check-in to revert.",
      );
    }

    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET checked_in_at = NULL,
           row_version = $3,
           updated_at = $2
       WHERE id = $1`,
      [bookingId, now, newVersion],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_CHECKIN_REVERTED",
      reason: cleanReason,
      previousValue: { checkedInAt: row.checked_in_at.toISOString() },
      newValue: { checkedInAt: null },
      metadata: { reference: row.reference },
    });

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function completeBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (row.status !== "CONFIRMED") {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        "Only confirmed bookings can be marked completed.",
      );
    }
    if (now.getTime() < row.ends_at.getTime()) {
      throw new ConflictError(
        "BOOKING_NOT_ENDED",
        "Bookings can only be marked completed after the scheduled end time.",
      );
    }

    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET status = 'COMPLETED',
           row_version = $3,
           updated_at = $2
       WHERE id = $1`,
      [bookingId, now, newVersion],
    );

    await client.query(
      `UPDATE allocations
       SET is_active = false,
           released_at = $2
       WHERE booking_id = $1 AND is_active = true`,
      [bookingId, now],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_COMPLETED",
      previousValue: { status: "CONFIRMED", rowVersion: row.row_version },
      newValue: { status: "COMPLETED", rowVersion: newVersion },
      metadata: { reference: row.reference },
    });

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function markNoShowBooking(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  bookingId: string,
  expectedRowVersion: number,
  nowOverride?: Date,
): Promise<BookingSummaryAdmin> {
  const now = getServerNow(nowOverride);

  return withTransaction(async (client) => {
    const initial = await fetchBookingForAdminUpdate(client, bookingId, false);
    await lockCourts(client, [initial.court_id]);
    const row = await fetchBookingForAdminUpdate(client, bookingId, true);
    assertExpectedVersion(row, expectedRowVersion);

    if (row.status !== "CONFIRMED") {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        "Only confirmed bookings can be marked no-show.",
      );
    }
    if (now.getTime() < row.starts_at.getTime()) {
      throw new ConflictError(
        "BOOKING_NOT_STARTED",
        "Cannot mark a booking as no-show before its scheduled start time.",
      );
    }
    if (row.checked_in_at) {
      throw new ConflictError(
        "ALREADY_CHECKED_IN",
        "Checked-in bookings cannot be marked no-show without first recording a check-in correction.",
      );
    }

    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET status = 'NO_SHOW',
           row_version = $3,
           updated_at = $2
       WHERE id = $1`,
      [bookingId, now, newVersion],
    );

    if (now.getTime() >= row.ends_at.getTime()) {
      await client.query(
        `UPDATE allocations
         SET is_active = false,
             released_at = $2
         WHERE booking_id = $1 AND is_active = true`,
        [bookingId, now],
      );
    }

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_MARKED_NO_SHOW",
      previousValue: { status: "CONFIRMED", rowVersion: row.row_version },
      newValue: {
        status: "NO_SHOW",
        rowVersion: newVersion,
        allocationRetainedUntilEnd: now.getTime() < row.ends_at.getTime(),
      },
      metadata: { reference: row.reference },
    });

    const updated = await fetchBookingForAdminUpdate(client, bookingId, false);
    return mapBookingRow(updated);
  }, pool);
}

export async function getAdminBookingsView(
  pool: Pool = getPool(),
  opts: {
    date: string;
    view: "day" | "week";
    status?: string;
    search?: string;
    courtId?: string;
    nowOverride?: Date;
    venueOverride?: VenuePolicy;
  },
) {
  const now = getServerNow(opts.nowOverride);
  const venue = opts.venueOverride ?? (await getPrimaryVenue(pool));
  const { dayStartUtc, dayEndUtc } = localDateToUtcRange(opts.date, venue.timezone);
  const rangeEndUtc = opts.view === "week" ? addDays(dayStartUtc, 7) : dayEndUtc;
  const todayLocal = getVenueLocalDateStr(now, venue.timezone);
  const trimmedSearch = opts.search?.trim() ?? "";

  const [
    courtsRes,
    bookingsRes,
    searchRes,
    blocksRes,
    pendingQueueRes,
    awaitingRes,
    dayKpiRes,
    occupiedNowRes,
  ] = await Promise.all([
    pool.query<{
      id: string;
      name: string;
      surface_label: string;
      hourly_rate_php: number;
      is_active: boolean;
      sort_order: number;
    }>(
      `SELECT id, name, surface_label, hourly_rate_php, is_active, sort_order
       FROM courts
       WHERE venue_id = $1
       ORDER BY sort_order ASC, name ASC`,
      [venue.id],
    ),
    pool.query<BookingDbRow>(
      `${BOOKING_SELECT_WITH_RECEIPT}
       WHERE b.venue_id = $1
         AND b.starts_at >= $2
         AND b.starts_at < $3
         ${opts.courtId ? "AND b.court_id = $4" : ""}
       ORDER BY b.starts_at ASC, c.sort_order ASC`,
      opts.courtId
        ? [venue.id, dayStartUtc, rangeEndUtc, opts.courtId]
        : [venue.id, dayStartUtc, rangeEndUtc],
    ),
    trimmedSearch.length > 0
      ? pool.query<BookingDbRow>(
          `${BOOKING_SELECT_WITH_RECEIPT}
           WHERE b.venue_id = $1
             AND (
               b.reference ILIKE $2
               OR b.customer_name ILIKE $2
               OR b.customer_email ILIKE $2
               OR b.customer_phone ILIKE $2
               OR c.name ILIKE $2
             )
           ORDER BY b.starts_at DESC
           LIMIT 100`,
          [venue.id, `%${trimmedSearch}%`],
        )
      : Promise.resolve(null),
    pool.query<{
      id: string;
      court_id: string;
      court_name: string;
      starts_at: Date;
      ends_at: Date;
      reason: string;
    }>(
      `SELECT cb.id, cb.court_id, c.name AS court_name, cb.starts_at, cb.ends_at, cb.reason
       FROM court_blocks cb
       JOIN courts c ON c.id = cb.court_id
       WHERE c.venue_id = $1
         AND cb.is_active = true
         AND cb.starts_at < $3
         AND cb.ends_at > $2
       ORDER BY cb.starts_at ASC`,
      [venue.id, dayStartUtc, rangeEndUtc],
    ),
    // Pending approval queue contains only receipt-submitted (or manual pending) requests ready for review
    pool.query<BookingDbRow>(
      `${BOOKING_SELECT_WITH_RECEIPT}
       WHERE b.venue_id = $1
         AND b.status = 'PENDING'
         AND (b.expires_at IS NULL OR b.expires_at > $2)
       ORDER BY b.updated_at ASC, b.starts_at ASC`,
      [venue.id, now],
    ),
    pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM bookings
       WHERE venue_id = $1
         AND status = 'AWAITING_PAYMENT_PROOF'
         AND expires_at > $2`,
      [venue.id, now],
    ),
    pool.query<{
      confirmed_count: string;
      booked_minutes: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'CONFIRMED')::text AS confirmed_count,
         COALESCE(
           SUM(cardinality(slot_starts) * 60)
           FILTER (WHERE status IN ('CONFIRMED', 'COMPLETED')),
           0
         )::text AS booked_minutes
       FROM bookings
       WHERE venue_id = $1
         AND starts_at >= $2
         AND starts_at < $3`,
      [venue.id, dayStartUtc, dayEndUtc],
    ),
    pool.query<{ court_id: string }>(
      `SELECT DISTINCT a.court_id
       FROM allocations a
       LEFT JOIN bookings b ON b.id = a.booking_id
       WHERE a.is_active = true
         AND a.starts_at <= $1
         AND a.ends_at > $1
         AND (
           a.kind = 'BLOCK'
           OR (
             b.id IS NOT NULL
             AND NOT (
               b.status IN ('AWAITING_PAYMENT_PROOF', 'PENDING')
               AND b.expires_at IS NOT NULL
               AND b.expires_at <= $1
             )
           )
         )`,
      [now],
    ),
  ]);

  let searchMatches: BookingSummaryAdmin[] | null = searchRes
    ? searchRes.rows.map((row) => mapBookingRowWithEffectiveStatus(row, now))
    : null;
  if (searchMatches) {
    if (opts.courtId) {
      searchMatches = searchMatches.filter((b) => b.courtId === opts.courtId);
    }
    if (opts.status && opts.status !== "ALL") {
      searchMatches = searchMatches.filter((b) => b.status === opts.status);
    }
  }

  const activeCourts = courtsRes.rows.filter((c) => c.is_active);
  const occupiedNowSet = new Set(occupiedNowRes.rows.map((r) => r.court_id));
  const hoursByCourt = await resolveCourtsEffectiveHoursForDate(
    pool,
    venue,
    activeCourts.map((c) => c.id),
    todayLocal,
  );

  let openCourtsNowCount = 0;
  let courtsAvailableNow = 0;
  for (const c of activeCourts) {
    const hrs = hoursByCourt.get(c.id)!;
    const isOpenNow =
      hrs.isOpen &&
      now.getTime() >= hrs.openUtc.getTime() &&
      now.getTime() < hrs.closeUtc.getTime();
    if (isOpenNow) {
      openCourtsNowCount++;
      if (!occupiedNowSet.has(c.id)) {
        courtsAvailableNow++;
      }
    }
  }

  let mappedBookings = bookingsRes.rows.map((row) => mapBookingRowWithEffectiveStatus(row, now));

  if (opts.status && opts.status !== "ALL") {
    mappedBookings = mappedBookings.filter((b) => b.status === opts.status);
  }

  const confirmedCount = Number(dayKpiRes.rows[0]?.confirmed_count ?? "0");
  const bookedMinutes = Number(dayKpiRes.rows[0]?.booked_minutes ?? "0");

  return {
    venue,
    date: opts.date,
    view: opts.view,
    serverNowIso: now.toISOString(),
    kpis: {
      pendingCount: pendingQueueRes.rows.length,
      awaitingReceiptCount: Number(awaitingRes.rows[0]?.count ?? "0"),
      confirmedSelectedDayCount: confirmedCount,
      bookedHoursSelectedDay: Math.round((bookedMinutes / 60) * 10) / 10,
      courtsAvailableNow,
      openCourtsNowCount,
      totalActiveCourts: activeCourts.length,
    },
    courts: courtsRes.rows.map((c) => ({
      id: c.id,
      name: c.name,
      surfaceLabel: c.surface_label,
      hourlyRatePhp: c.hourly_rate_php,
      isActive: c.is_active,
    })),
    bookings: mappedBookings,
    searchResults: searchMatches,
    blocks: blocksRes.rows.map((b) => ({
      id: b.id,
      courtId: b.court_id,
      courtName: b.court_name,
      startsAtIso: b.starts_at.toISOString(),
      endsAtIso: b.ends_at.toISOString(),
      reason: b.reason,
    })),
    pendingQueue: pendingQueueRes.rows.map(mapBookingRow),
  };
}

export async function getAdminBookingDetail(pool: Pool = getPool(), bookingId: string) {
  const row = await fetchBookingForAdminUpdate(pool, bookingId, false);
  const receiptsRes = await pool.query<{
    id: string;
    original_filename: string;
    mime_type: AllowedImageMime;
    size_bytes: number;
    payment_reference: string | null;
    uploaded_at: Date;
    is_current: boolean;
    superseded_at: Date | null;
  }>(
    `SELECT id, original_filename, mime_type, size_bytes, payment_reference, uploaded_at, is_current, superseded_at
     FROM booking_receipts
     WHERE booking_id = $1
     ORDER BY uploaded_at DESC`,
    [bookingId],
  );

  const auditRes = await pool.query<{
    id: string;
    occurred_at: Date;
    actor_type: string;
    actor_label: string;
    action: string;
    reason: string | null;
    previous_value: Record<string, unknown> | null;
    new_value: Record<string, unknown> | null;
  }>(
    `SELECT id::text, occurred_at, actor_type, actor_label, action, reason, previous_value, new_value
     FROM audit_events
     WHERE booking_id = $1
     ORDER BY occurred_at DESC, id DESC`,
    [bookingId],
  );

  const notifRes = await pool.query<{
    id: string;
    event_type: NotificationEventType;
    recipient_email: string;
    subject: string;
    status: NotificationStatus;
    attempts: number;
    max_attempts: number;
    next_attempt_at: Date;
    last_error: string | null;
    sent_at: Date | null;
    created_at: Date;
  }>(
    `SELECT id, event_type, recipient_email, subject, status, attempts, max_attempts,
            next_attempt_at, last_error, sent_at, created_at
     FROM notification_outbox
     WHERE booking_id = $1
     ORDER BY created_at DESC`,
    [bookingId],
  );

  const receipts: BookingReceiptSummary[] = receiptsRes.rows.map((r) => ({
    id: r.id,
    originalFilename: r.original_filename,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    paymentReference: r.payment_reference,
    uploadedAtIso: r.uploaded_at.toISOString(),
    isCurrent: r.is_current,
    supersededAtIso: r.superseded_at ? r.superseded_at.toISOString() : null,
  }));

  return {
    booking: mapBookingRow(row),
    receipts,
    history: auditRes.rows.map((a) => ({
      id: a.id,
      occurredAtIso: a.occurred_at.toISOString(),
      actorType: a.actor_type,
      actorLabel: a.actor_label,
      action: a.action,
      reason: a.reason,
      previousValue: a.previous_value,
      newValue: a.new_value,
    })),
    notifications: notifRes.rows.map((n) => ({
      id: n.id,
      eventType: n.event_type,
      recipientEmail: n.recipient_email,
      subject: n.subject,
      status: n.status,
      attempts: n.attempts,
      maxAttempts: n.max_attempts,
      nextAttemptAtIso: n.next_attempt_at.toISOString(),
      lastError: n.last_error,
      sentAtIso: n.sent_at ? n.sent_at.toISOString() : null,
      createdAtIso: n.created_at.toISOString(),
    })),
  };
}

export async function getAdminBookingReceiptBinary(
  pool: Pool = getPool(),
  bookingId: string,
  receiptId?: string,
): Promise<{
  fileData: Buffer;
  mimeType: AllowedImageMime;
  originalFilename: string;
}> {
  const res = await pool.query<{
    file_data: Buffer;
    mime_type: AllowedImageMime;
    original_filename: string;
  }>(
    receiptId
      ? `SELECT file_data, mime_type, original_filename
         FROM booking_receipts
         WHERE booking_id = $1 AND id = $2
         LIMIT 1`
      : `SELECT file_data, mime_type, original_filename
         FROM booking_receipts
         WHERE booking_id = $1 AND is_current = true
         LIMIT 1`,
    receiptId ? [bookingId, receiptId] : [bookingId],
  );

  const row = res.rows[0];
  if (!row) {
    throw new NotFoundError("Receipt not found.", "RECEIPT_NOT_FOUND");
  }

  return {
    fileData: row.file_data,
    mimeType: row.mime_type,
    originalFilename: row.original_filename,
  };
}

export async function getAdminOverview(pool: Pool = getPool(), nowOverride?: Date) {
  const now = getServerNow(nowOverride);
  const venue = await getPrimaryVenue(pool);
  const todayLocal = getVenueLocalDateStr(now, venue.timezone);
  const { dayStartUtc, dayEndUtc } = localDateToUtcRange(todayLocal, venue.timezone);

  const [summaryRes, workerRes, retention] = await Promise.all([
    pool.query<{
      pending_count: string;
      awaiting_receipt_count: string;
      confirmed_today: string;
      cancellation_requests: string;
      failed_notifications: string;
      oldest_pending_outbox: Date | null;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM bookings WHERE venue_id = $1 AND status = 'PENDING' AND (expires_at IS NULL OR expires_at > $2))::text AS pending_count,
         (SELECT COUNT(*) FROM bookings WHERE venue_id = $1 AND status = 'AWAITING_PAYMENT_PROOF' AND expires_at > $2)::text AS awaiting_receipt_count,
         (SELECT COUNT(*) FROM bookings WHERE venue_id = $1 AND status = 'CONFIRMED' AND starts_at >= $3 AND starts_at < $4)::text AS confirmed_today,
         (SELECT COUNT(*) FROM bookings WHERE venue_id = $1 AND status IN ('AWAITING_PAYMENT_PROOF', 'PENDING', 'CONFIRMED') AND cancellation_requested_at IS NOT NULL)::text AS cancellation_requests,
         (SELECT COUNT(*) FROM notification_outbox WHERE status = 'FAILED')::text AS failed_notifications,
         (SELECT MIN(created_at) FROM notification_outbox WHERE status IN ('PENDING', 'RETRYING')) AS oldest_pending_outbox`,
      [venue.id, now, dayStartUtc, dayEndUtc],
    ),
    pool.query<{
      worker_name: string;
      last_beat_at: Date;
      status: string;
      details: Record<string, unknown>;
    }>(`SELECT worker_name, last_beat_at, status, details FROM worker_heartbeats ORDER BY worker_name ASC`),
    getRetentionStatusSummary(pool, now, venue),
  ]);

  const row = summaryRes.rows[0]!;
  const oldestPendingAgeSeconds = row.oldest_pending_outbox
    ? Math.max(0, Math.floor((now.getTime() - row.oldest_pending_outbox.getTime()) / 1000))
    : 0;

  const env = getEnv();
  const staleThresholdMs = env.workerHeartbeatStaleSeconds * 1000;

  return {
    venue,
    retention,
    todayLocal,
    serverNowIso: now.toISOString(),
    metrics: {
      pendingCount: Number(row.pending_count),
      awaitingReceiptCount: Number(row.awaiting_receipt_count),
      confirmedToday: Number(row.confirmed_today),
      cancellationRequests: Number(row.cancellation_requests),
      failedNotifications: Number(row.failed_notifications),
      oldestPendingOutboxAgeSeconds: oldestPendingAgeSeconds,
      outboxBacklogAlert: oldestPendingAgeSeconds > 300,
      retentionConfigured: venue.retentionDays >= 1,
    },
    workerRuntime: {
      mode: env.isVercel ? ("vercel-cron" as const) : ("local-worker" as const),
      inlineOutboxFlush: env.inlineOutboxFlush,
      staleThresholdSeconds: env.workerHeartbeatStaleSeconds,
    },
    workers: workerRes.rows.map((w) => ({
      workerName: w.worker_name,
      lastBeatAtIso: w.last_beat_at.toISOString(),
      stale: now.getTime() - w.last_beat_at.getTime() > staleThresholdMs,
      status: w.status,
      details: w.details,
    })),
  };
}

export async function listNotifications(
  pool: Pool = getPool(),
  statusFilter?: string,
) {
  const hasFilter = Boolean(statusFilter && statusFilter !== "ALL");
  const res = await pool.query<{
    id: string;
    booking_id: string;
    reference: string;
    event_type: NotificationEventType;
    recipient_email: string;
    subject: string;
    status: NotificationStatus;
    attempts: number;
    max_attempts: number;
    next_attempt_at: Date;
    sent_at: Date | null;
    last_error: string | null;
    created_at: Date;
  }>(
    `WITH matching_bookings AS (
       SELECT booking_id, MAX(created_at) AS latest_at
       FROM notification_outbox
       ${hasFilter ? "WHERE status = $1" : ""}
       GROUP BY booking_id
       ORDER BY latest_at DESC
       LIMIT 100
     )
     SELECT
       n.id, n.booking_id, b.reference, n.event_type, n.recipient_email,
       n.subject, n.status, n.attempts, n.max_attempts, n.next_attempt_at,
       n.sent_at, n.last_error, n.created_at
     FROM notification_outbox n
     JOIN matching_bookings mb ON mb.booking_id = n.booking_id
     JOIN bookings b ON b.id = n.booking_id
     ORDER BY mb.latest_at DESC, n.created_at DESC`,
    hasFilter ? [statusFilter] : [],
  );

  return res.rows.map((n) => ({
    id: n.id,
    bookingId: n.booking_id,
    reference: n.reference,
    eventType: n.event_type,
    recipientEmail: n.recipient_email,
    subject: n.subject,
    status: n.status,
    attempts: n.attempts,
    maxAttempts: n.max_attempts,
    nextAttemptAtIso: n.next_attempt_at.toISOString(),
    sentAtIso: n.sent_at ? n.sent_at.toISOString() : null,
    lastError: n.last_error,
    createdAtIso: n.created_at.toISOString(),
  }));
}

export async function retryNotification(
  pool: Pool = getPool(),
  admin: AdminSessionContext,
  notificationId: string,
) {
  return withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      booking_id: string;
      status: NotificationStatus;
      event_type: NotificationEventType;
      anonymized_at: Date | null;
    }>(
      `SELECT n.id, n.booking_id, n.status, n.event_type, b.anonymized_at
       FROM notification_outbox n
       JOIN bookings b ON b.id = n.booking_id
       WHERE n.id = $1
       FOR UPDATE OF n`,
      [notificationId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError("Notification record not found.");
    }
    if (row.anonymized_at) {
      throw new ConflictError(
        "BOOKING_ANONYMIZED",
        "Cannot retry notification because customer data was anonymized by the retention policy.",
      );
    }
    if (row.status === "SENT" || row.status === "SUPPRESSED") {
      throw new ConflictError(
        "NOTIFICATION_ALREADY_TERMINAL",
        `Notification is already ${row.status.toLowerCase()}.`,
      );
    }

    await client.query(
      `UPDATE notification_outbox
       SET status = 'PENDING',
           attempts = 0,
           next_attempt_at = now(),
           last_error = NULL,
           updated_at = now()
       WHERE id = $1`,
      [notificationId],
    );

    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: admin.adminUserId,
      actorLabel: admin.email,
      entityType: "notification_outbox",
      entityId: notificationId,
      bookingId: row.booking_id,
      action: "NOTIFICATION_RETRY_QUEUED",
      metadata: { eventType: row.event_type, previousStatus: row.status },
    });

    return { id: notificationId, status: "PENDING" as NotificationStatus };
  }, pool);
}

export async function listAuditEvents(pool: Pool = getPool(), limit = 100) {
  const safeLimit = Math.min(500, Math.max(1, limit));
  const res = await pool.query<{
    id: string;
    occurred_at: Date;
    actor_type: string;
    actor_label: string;
    entity_type: string;
    entity_id: string | null;
    booking_id: string | null;
    reference: string | null;
    action: string;
    reason: string | null;
    previous_value: Record<string, unknown> | null;
    new_value: Record<string, unknown> | null;
  }>(
    `SELECT
       a.id::text, a.occurred_at, a.actor_type, a.actor_label, a.entity_type,
       a.entity_id, a.booking_id, b.reference, a.action, a.reason,
       a.previous_value, a.new_value
     FROM audit_events a
     LEFT JOIN bookings b ON b.id = a.booking_id
     ORDER BY a.occurred_at DESC, a.id DESC
     LIMIT $1`,
    [safeLimit],
  );

  return res.rows.map((a) => ({
    id: a.id,
    occurredAtIso: a.occurred_at.toISOString(),
    actorType: a.actor_type,
    actorLabel: a.actor_label,
    entityType: a.entity_type,
    entityId: a.entity_id,
    bookingId: a.booking_id,
    reference: a.reference,
    action: a.action,
    reason: a.reason,
    previousValue: a.previous_value,
    newValue: a.new_value,
  }));
}
