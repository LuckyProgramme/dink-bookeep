import type { Pool } from "pg";
import { PRD_DEFAULTS, getEnv } from "@/lib/config";
import {
  canonicalJsonHash,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  sha256Hex,
} from "@/lib/crypto";
import { getPool, isExclusionViolation, lockCourts, withTransaction } from "@/lib/db";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { writeAuditEvent } from "@/lib/audit";
import { buildNotificationSubject, type EmailTemplatePayload } from "@/lib/email/templates";
import { addDays, addMinutes, getServerNow } from "@/lib/time";
import { normalizeEmail, normalizeFullName, normalizePhone } from "@/lib/validation";
import { expireDuePendingBookingsForCourts } from "./expiry";
import { getPrimaryVenue, validateBookingIntervalAgainstPolicy } from "./policy";
import type { BookingStatus, PrivateBookingStatusView } from "./types";

export interface CreateGuestBookingInput {
  courtId: string;
  startsAt: string;
  durationMinutes: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

export interface GuestBookingCreateResult {
  bookingId: string;
  reference: string;
  status: BookingStatus;
  courtId: string;
  courtName: string;
  venueName: string;
  timezone: string;
  startsAtIso: string;
  endsAtIso: string;
  expiresAtIso: string;
  privateStatusUrl: string;
  rawToken: string;
  idempotentReplay: boolean;
}

export async function createGuestBookingRequest(
  pool: Pool = getPool(),
  input: CreateGuestBookingInput,
  idempotencyKey: string,
  nowOverride?: Date,
): Promise<GuestBookingCreateResult> {
  const cleanKey = idempotencyKey.trim();
  if (cleanKey.length < 8 || cleanKey.length > 128) {
    throw new ValidationError("Valid Idempotency-Key header is required.");
  }

  const now = getServerNow(nowOverride);
  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    throw new ValidationError("Invalid start timestamp.");
  }

  const normalizedName = normalizeFullName(input.customerName);
  const normalizedEmail = normalizeEmail(input.customerEmail);
  const normalizedPhone = normalizePhone(input.customerPhone);

  const canonicalPayload = {
    courtId: input.courtId,
    startsAt: startsAt.toISOString(),
    durationMinutes: input.durationMinutes,
    customerName: normalizedName,
    customerEmail: normalizedEmail,
    customerPhone: normalizedPhone,
  };
  const payloadHash = canonicalJsonHash(canonicalPayload);

  return withTransaction(async (client) => {
    // 1. Serialize same idempotency key before acquiring court locks
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`idem:${cleanKey}`]);

    const existingIdem = await client.query<{
      payload_hash: string;
      response_body: Omit<GuestBookingCreateResult, "rawToken" | "privateStatusUrl" | "idempotentReplay">;
      encrypted_token: string | null;
      expires_at: Date;
    }>(
      `SELECT payload_hash, response_body, encrypted_token, expires_at
       FROM idempotency_keys
       WHERE key = $1`,
      [cleanKey],
    );

    if (existingIdem.rows[0]) {
      const row = existingIdem.rows[0];
      if (row.payload_hash !== payloadHash) {
        throw new ConflictError(
          "IDEMPOTENCY_PAYLOAD_MISMATCH",
          "Idempotency key was reused with different booking details. Start a new booking request.",
        );
      }
      const rawToken = row.encrypted_token ? decryptSecret(row.encrypted_token) : "";
      const appBaseUrl = getEnv().appBaseUrl;
      const privateStatusUrl = rawToken
        ? `${appBaseUrl}/booking/access#${rawToken}`
        : `${appBaseUrl}/booking/status`;
      return {
        ...row.response_body,
        rawToken,
        privateStatusUrl,
        idempotentReplay: true,
      };
    }

    // 2. Lock court deterministically and clean up expired holds first
    const locked = await lockCourts(client, [input.courtId]);
    if (locked.length === 0) {
      throw new NotFoundError("Selected court was not found.");
    }

    await expireDuePendingBookingsForCourts(client, [input.courtId], now);

    const venue = await getPrimaryVenue(client);
    const endsAt = addMinutes(startsAt, input.durationMinutes);

    const { courtName } = await validateBookingIntervalAgainstPolicy(client, {
      venue,
      courtId: input.courtId,
      startsAt,
      endsAt,
      now,
      mode: "GUEST",
    });

    const holdCandidate = addMinutes(now, venue.holdDurationMinutes);
    const expiresAt =
      holdCandidate.getTime() < startsAt.getTime() ? holdCandidate : new Date(startsAt.getTime());

    if (expiresAt.getTime() <= now.getTime()) {
      throw new ValidationError("Selected slot starts too soon to place a pending hold.");
    }

    const seqRes = await client.query<{ seq: string }>(
      `SELECT nextval('booking_reference_seq')::text AS seq`,
    );
    const reference = `DV-${seqRes.rows[0]!.seq.padStart(5, "0")}`;

    const bookingRes = await client.query<{ id: string }>(
      `INSERT INTO bookings (
         venue_id, court_id, reference, customer_name, customer_email, customer_phone,
         starts_at, ends_at, status, source, expires_at, policy_version
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', 'GUEST_WEB', $9, $10)
       RETURNING id`,
      [
        venue.id,
        input.courtId,
        reference,
        normalizedName,
        normalizedEmail,
        normalizedPhone,
        startsAt,
        endsAt,
        expiresAt,
        venue.policyVersion,
      ],
    );
    const bookingId = bookingRes.rows[0]!.id;

    // 3. Enforce DB-level exclusion constraint
    try {
      await client.query(
        `INSERT INTO allocations (court_id, starts_at, ends_at, kind, booking_id, is_active)
         VALUES ($1, $2, $3, 'BOOKING', $4, true)`,
        [input.courtId, startsAt, endsAt, bookingId],
      );
    } catch (err) {
      if (isExclusionViolation(err)) {
        throw new ConflictError(
          "SLOT_UNAVAILABLE",
          "That court time was just reserved or blocked. Please choose another available slot.",
        );
      }
      throw err;
    }

    // 4. Create unguessable revocable private access token
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const tokenExpiresAt = addDays(endsAt, PRD_DEFAULTS.privateTokenRetentionDaysAfterEnd);

    await client.query(
      `INSERT INTO booking_private_tokens (booking_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [bookingId, tokenHash, tokenExpiresAt],
    );

    const appBaseUrl = getEnv().appBaseUrl;
    const privateStatusUrl = `${appBaseUrl}/booking/access#${rawToken}`;

    // 5. Audit + durable notification outbox inside the same transaction
    await writeAuditEvent(client, {
      actorType: "GUEST",
      actorLabel: "guest",
      entityType: "booking",
      entityId: bookingId,
      bookingId,
      action: "BOOKING_SUBMITTED",
      newValue: {
        reference,
        courtId: input.courtId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        status: "PENDING",
        expiresAt: expiresAt.toISOString(),
        policyVersion: venue.policyVersion,
      },
    });

    const emailPayload: EmailTemplatePayload = {
      reference,
      courtName,
      venueName: venue.name,
      timezone: venue.timezone,
      startsAtIso: startsAt.toISOString(),
      endsAtIso: endsAt.toISOString(),
      expiresAtIso: expiresAt.toISOString(),
      customerName: normalizedName,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload,
         encrypted_private_url, dedupe_key
       ) VALUES ($1, 1, 'BOOKING_SUBMITTED', $2, $3, $4::jsonb, $5, $6)`,
      [
        bookingId,
        normalizedEmail,
        buildNotificationSubject("BOOKING_SUBMITTED", reference),
        JSON.stringify(emailPayload),
        encryptSecret(privateStatusUrl),
        `${bookingId}:BOOKING_SUBMITTED:1`,
      ],
    );

    const responseBody = {
      bookingId,
      reference,
      status: "PENDING" as BookingStatus,
      courtId: input.courtId,
      courtName,
      venueName: venue.name,
      timezone: venue.timezone,
      startsAtIso: startsAt.toISOString(),
      endsAtIso: endsAt.toISOString(),
      expiresAtIso: expiresAt.toISOString(),
    };

    await client.query(
      `INSERT INTO idempotency_keys (
         key, scope, payload_hash, booking_id, response_status, response_body, encrypted_token, expires_at
       ) VALUES ($1, 'GUEST_BOOKING_CREATE', $2, $3, 201, $4::jsonb, $5, $6)`,
      [
        cleanKey,
        payloadHash,
        bookingId,
        JSON.stringify(responseBody),
        encryptSecret(rawToken),
        addMinutes(now, 15),
      ],
    );

    return {
      ...responseBody,
      rawToken,
      privateStatusUrl,
      idempotentReplay: false,
    };
  }, pool);
}

export async function verifyPrivateBookingToken(
  pool: Pool = getPool(),
  rawToken: string | undefined | null,
  nowOverride?: Date,
): Promise<string | null> {
  if (!rawToken || rawToken.trim().length < 16) {
    return null;
  }
  const now = getServerNow(nowOverride);
  const tokenHash = sha256Hex(rawToken.trim());

  const res = await pool.query<{ booking_id: string }>(
    `SELECT booking_id
     FROM booking_private_tokens
     WHERE token_hash = $1
       AND revoked_at IS NULL
       AND expires_at > $2`,
    [tokenHash, now],
  );
  return res.rows[0]?.booking_id ?? null;
}

export async function getPrivateBookingStatus(
  pool: Pool = getPool(),
  rawToken: string | undefined | null,
  nowOverride?: Date,
): Promise<PrivateBookingStatusView> {
  const now = getServerNow(nowOverride);
  const bookingId = await verifyPrivateBookingToken(pool, rawToken, now);
  if (!bookingId) {
    throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
  }

  // Ensure inline expiry check if pending hold just elapsed
  const initialRes = await pool.query<{ court_id: string; status: BookingStatus; expires_at: Date | null }>(
    `SELECT court_id, status, expires_at FROM bookings WHERE id = $1`,
    [bookingId],
  );
  const initial = initialRes.rows[0];
  if (!initial) {
    throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
  }
  if (initial.status === "PENDING" && initial.expires_at && initial.expires_at.getTime() <= now.getTime()) {
    await withTransaction(async (client) => {
      await lockCourts(client, [initial.court_id]);
      await expireDuePendingBookingsForCourts(client, [initial.court_id], now);
    }, pool);
  }

  const res = await pool.query<{
    id: string;
    reference: string;
    status: BookingStatus;
    court_id: string;
    court_name: string;
    surface_label: string;
    venue_name: string;
    timezone: string;
    starts_at: Date;
    ends_at: Date;
    expires_at: Date | null;
    checked_in_at: Date | null;
    cancellation_requested_at: Date | null;
    cancellation_request_note: string | null;
    decision_reason: string | null;
  }>(
    `SELECT
       b.id, b.reference, b.status, b.court_id,
       c.name AS court_name, c.surface_label,
       v.name AS venue_name, v.timezone,
       b.starts_at, b.ends_at, b.expires_at, b.checked_in_at,
       b.cancellation_requested_at, b.cancellation_request_note, b.decision_reason
     FROM bookings b
     JOIN courts c ON c.id = b.court_id
     JOIN venues v ON v.id = b.venue_id
     WHERE b.id = $1`,
    [bookingId],
  );

  const row = res.rows[0];
  if (!row) {
    throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
  }

  const canRequestCancellation =
    (row.status === "PENDING" || row.status === "CONFIRMED") &&
    now.getTime() < row.starts_at.getTime();

  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    courtId: row.court_id,
    courtName: row.court_name,
    surfaceLabel: row.surface_label,
    venueName: row.venue_name,
    timezone: row.timezone,
    startsAtIso: row.starts_at.toISOString(),
    endsAtIso: row.ends_at.toISOString(),
    expiresAtIso: row.expires_at ? row.expires_at.toISOString() : null,
    checkedInAtIso: row.checked_in_at ? row.checked_in_at.toISOString() : null,
    cancellationRequestedAtIso: row.cancellation_requested_at
      ? row.cancellation_requested_at.toISOString()
      : null,
    cancellationRequestNote: row.cancellation_request_note,
    decisionReason: row.decision_reason,
    canRequestCancellation,
    serverNowIso: now.toISOString(),
  };
}

export async function requestBookingCancellation(
  pool: Pool = getPool(),
  rawToken: string | undefined | null,
  note?: string,
  nowOverride?: Date,
): Promise<{ statusView: PrivateBookingStatusView; alreadyRequested: boolean }> {
  const now = getServerNow(nowOverride);
  const bookingId = await verifyPrivateBookingToken(pool, rawToken, now);
  if (!bookingId) {
    throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
  }

  const cleanNote = note?.trim() ? note.trim().slice(0, 300) : null;

  const alreadyRequested = await withTransaction(async (client) => {
    const preRes = await client.query<{ court_id: string }>(
      `SELECT court_id FROM bookings WHERE id = $1`,
      [bookingId],
    );
    const courtId = preRes.rows[0]?.court_id;
    if (!courtId) {
      throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
    }

    await lockCourts(client, [courtId]);
    await expireDuePendingBookingsForCourts(client, [courtId], now);

    const bRes = await client.query<{
      id: string;
      reference: string;
      status: BookingStatus;
      starts_at: Date;
      ends_at: Date;
      customer_name: string;
      cancellation_requested_at: Date | null;
      row_version: number;
      court_name: string;
      venue_name: string;
      timezone: string;
      admin_notification_email: string;
    }>(
      `SELECT
         b.id, b.reference, b.status, b.starts_at, b.ends_at,
         b.customer_name, b.cancellation_requested_at, b.row_version,
         c.name AS court_name, v.name AS venue_name, v.timezone, v.admin_notification_email
       FROM bookings b
       JOIN courts c ON c.id = b.court_id
       JOIN venues v ON v.id = b.venue_id
       WHERE b.id = $1
       FOR UPDATE OF b`,
      [bookingId],
    );

    const booking = bRes.rows[0];
    if (!booking) {
      throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
    }

    if (booking.cancellation_requested_at) {
      return true;
    }

    if (booking.status !== "PENDING" && booking.status !== "CONFIRMED") {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Cannot request cancellation because this booking is ${booking.status.toLowerCase()}.`,
      );
    }

    if (now.getTime() >= booking.starts_at.getTime()) {
      throw new ConflictError(
        "BOOKING_ALREADY_STARTED",
        "Cancellation requests must be submitted before the scheduled booking start time.",
      );
    }

    const newVersion = booking.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET cancellation_requested_at = $2,
           cancellation_request_note = $3,
           row_version = $4,
           updated_at = $2
       WHERE id = $1`,
      [booking.id, now, cleanNote, newVersion],
    );

    // Note: active allocation is intentionally retained until admin cancels or hold expires (FR05)
    await writeAuditEvent(client, {
      actorType: "GUEST",
      actorLabel: "guest",
      entityType: "booking",
      entityId: booking.id,
      bookingId: booking.id,
      action: "CANCELLATION_REQUESTED",
      reason: cleanNote,
      previousValue: { cancellationRequestedAt: null },
      newValue: { cancellationRequestedAt: now.toISOString(), status: booking.status },
      metadata: { reference: booking.reference },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: booking.reference,
      courtName: booking.court_name,
      venueName: booking.venue_name,
      timezone: booking.timezone,
      startsAtIso: booking.starts_at.toISOString(),
      endsAtIso: booking.ends_at.toISOString(),
      customerName: booking.customer_name,
      cancellationNote: cleanNote,
    };

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload, dedupe_key
       ) VALUES ($1, $2, 'CANCELLATION_REQUESTED', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        booking.id,
        newVersion,
        booking.admin_notification_email,
        buildNotificationSubject("CANCELLATION_REQUESTED", booking.reference),
        JSON.stringify(emailPayload),
        `${booking.id}:CANCELLATION_REQUESTED:${newVersion}`,
      ],
    );

    return false;
  }, pool);

  const statusView = await getPrivateBookingStatus(pool, rawToken, now);
  return { statusView, alreadyRequested };
}
