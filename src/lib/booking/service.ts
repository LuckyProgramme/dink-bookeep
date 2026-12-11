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
import { type AllowedImageMime, validateImageBuffer } from "@/lib/image-validation";
import { addDays, addMinutes, getServerNow } from "@/lib/time";
import { normalizeEmail, normalizeFullName, normalizePhone } from "@/lib/validation";
import { expireDuePendingBookingsForCourts } from "./expiry";
import { buildGuestSelfCancelReason, evaluateGuestCancellationMode } from "./cancellation";
import { getPrimaryVenue, validateBookingSlotsAgainstPolicy } from "./policy";
import { calculateBookingPricing, formatPhpHourlyRate } from "./pricing";
import { PRIVACY_CONSENT_VERSION, type PrivacyConsentPayload } from "./privacy";
import {
  SLOT_DURATION_MINUTES,
  mergeSlotStartsIntoRanges,
  type BookingTimeRange,
} from "./slots";
import type {
  BookingCurrency,
  BookingReceiptSummary,
  BookingStatus,
  PrivateBookingStatusView,
} from "./types";

export interface CreateGuestBookingInput {
  courtId: string;
  slots: string[];
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  expectedHourlyRatePhp?: number;
  privacyConsent: PrivacyConsentPayload;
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
  slotStartsIso: string[];
  ranges: BookingTimeRange[];
  totalHours: number;
  currency: BookingCurrency;
  hourlyRatePhp: number;
  totalAmountPhp: number;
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

  if (!Array.isArray(input.slots) || input.slots.length === 0) {
    throw new ValidationError("Select at least one time slot.");
  }

  if (
    !input.privacyConsent ||
    input.privacyConsent.accepted !== true ||
    input.privacyConsent.version !== PRIVACY_CONSENT_VERSION
  ) {
    throw new ValidationError(
      "You must agree to the Terms of Service and acknowledge the Privacy Notice before booking.",
    );
  }

  const now = getServerNow(nowOverride);
  const normalizedName = normalizeFullName(input.customerName);
  const normalizedEmail = normalizeEmail(input.customerEmail);
  const normalizedPhone = normalizePhone(input.customerPhone);
  const canonicalSlots = [...input.slots.map((s) => s.trim())].sort();

  const canonicalPayload = {
    courtId: input.courtId,
    slots: canonicalSlots,
    customerName: normalizedName,
    customerEmail: normalizedEmail,
    customerPhone: normalizedPhone,
    privacyConsentVersion: input.privacyConsent.version,
    ...(input.expectedHourlyRatePhp !== undefined
      ? { expectedHourlyRatePhp: input.expectedHourlyRatePhp }
      : {}),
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

    // Always read venue policy fresh inside transaction (no long-lived cache)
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
      mode: "GUEST",
    });

    if (
      input.expectedHourlyRatePhp !== undefined &&
      input.expectedHourlyRatePhp !== courtHourlyRatePhp
    ) {
      throw new ConflictError(
        "PRICE_CHANGED",
        `The hourly rate for ${courtName} was updated to ${formatPhpHourlyRate(courtHourlyRatePhp)}. Please review the updated total and confirm again.`,
        {
          previousHourlyRatePhp: input.expectedHourlyRatePhp,
          currentHourlyRatePhp: courtHourlyRatePhp,
        },
      );
    }

    const pricing = calculateBookingPricing(courtHourlyRatePhp, slotStartsUtc.length);

    const holdCandidate = addMinutes(now, venue.holdDurationMinutes);
    const expiresAt =
      holdCandidate.getTime() < firstSlotStart.getTime()
        ? holdCandidate
        : new Date(firstSlotStart.getTime());

    if (expiresAt.getTime() <= now.getTime()) {
      throw new ValidationError("Selected slot starts too soon to place a payment receipt hold.");
    }

    const seqRes = await client.query<{ seq: string }>(
      `SELECT nextval('booking_reference_seq')::text AS seq`,
    );
    const reference = `DV-${seqRes.rows[0]!.seq.padStart(5, "0")}`;

    const bookingRes = await client.query<{ id: string }>(
      `INSERT INTO bookings (
         venue_id, court_id, reference, customer_name, customer_email, customer_phone,
         starts_at, ends_at, slot_starts, currency, hourly_rate_php, total_amount_php,
         status, source, expires_at, policy_version,
         privacy_consent_accepted_at, privacy_consent_version
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'AWAITING_PAYMENT_PROOF', 'GUEST_WEB', $13, $14, $15, $16)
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
        expiresAt,
        venue.policyVersion,
        now,
        input.privacyConsent.version,
      ],
    );
    const bookingId = bookingRes.rows[0]!.id;

    // 3. Enforce DB-level exclusion constraint across ALL selected 1-hour slots atomically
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
          "One or more selected court time slots were just reserved or blocked. Please adjust your selection.",
        );
      }
      throw err;
    }

    // 4. Create unguessable revocable private access token
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const tokenExpiresAt = addDays(lastSlotEnd, PRD_DEFAULTS.privateTokenRetentionDaysAfterEnd);

    await client.query(
      `INSERT INTO booking_private_tokens (booking_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [bookingId, tokenHash, tokenExpiresAt],
    );

    const appBaseUrl = getEnv().appBaseUrl;
    const privateStatusUrl = `${appBaseUrl}/booking/access#${rawToken}`;

    const slotStartsIso = slotStartsUtc.map((d) => d.toISOString());
    const ranges = mergeSlotStartsIntoRanges(slotStartsIso);
    const totalHours = slotStartsIso.length;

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
        startsAt: firstSlotStart.toISOString(),
        endsAt: lastSlotEnd.toISOString(),
        slots: slotLocals,
        totalHours,
        currency: pricing.currency,
        hourlyRatePhp: pricing.hourlyRatePhp,
        totalAmountPhp: pricing.totalAmountPhp,
        status: "AWAITING_PAYMENT_PROOF",
        expiresAt: expiresAt.toISOString(),
        policyVersion: venue.policyVersion,
        privacyConsentVersion: input.privacyConsent.version,
        privacyConsentAcceptedAt: now.toISOString(),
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
      expiresAtIso: expiresAt.toISOString(),
      customerName: normalizedName,
      paymentInstructions: venue.paymentInstructions,
      currency: pricing.currency,
      hourlyRatePhp: pricing.hourlyRatePhp,
      totalAmountPhp: pricing.totalAmountPhp,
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
      status: "AWAITING_PAYMENT_PROOF" as BookingStatus,
      courtId: input.courtId,
      courtName,
      venueName: venue.name,
      timezone: venue.timezone,
      startsAtIso: firstSlotStart.toISOString(),
      endsAtIso: lastSlotEnd.toISOString(),
      slotStartsIso,
      ranges,
      totalHours,
      currency: pricing.currency,
      hourlyRatePhp: pricing.hourlyRatePhp,
      totalAmountPhp: pricing.totalAmountPhp,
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

  // Ensure inline expiry check if hold just elapsed
  const initialRes = await pool.query<{ court_id: string; status: BookingStatus; expires_at: Date | null }>(
    `SELECT court_id, status, expires_at FROM bookings WHERE id = $1`,
    [bookingId],
  );
  const initial = initialRes.rows[0];
  if (!initial) {
    throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
  }
  if (
    (initial.status === "AWAITING_PAYMENT_PROOF" || initial.status === "PENDING") &&
    initial.expires_at &&
    initial.expires_at.getTime() <= now.getTime()
  ) {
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
    slot_starts: Date[];
    currency: BookingCurrency;
    hourly_rate_php: number;
    total_amount_php: number;
    privacy_consent_accepted_at: Date | null;
    privacy_consent_version: string | null;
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
       b.starts_at, b.ends_at, b.slot_starts,
       b.currency, b.hourly_rate_php, b.total_amount_php,
       b.privacy_consent_accepted_at, b.privacy_consent_version,
       b.expires_at, b.checked_in_at,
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

  const venue = await getPrimaryVenue(pool);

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

  const currentReceiptRow = receiptsRes.rows.find((r) => r.is_current) ?? null;
  const currentReceipt: BookingReceiptSummary | null = currentReceiptRow
    ? {
        id: currentReceiptRow.id,
        originalFilename: currentReceiptRow.original_filename,
        mimeType: currentReceiptRow.mime_type,
        sizeBytes: currentReceiptRow.size_bytes,
        paymentReference: currentReceiptRow.payment_reference,
        uploadedAtIso: currentReceiptRow.uploaded_at.toISOString(),
        isCurrent: currentReceiptRow.is_current,
        supersededAtIso: currentReceiptRow.superseded_at
          ? currentReceiptRow.superseded_at.toISOString()
          : null,
      }
    : null;

  const canUploadReceipt =
    (row.status === "AWAITING_PAYMENT_PROOF" &&
      Boolean(row.expires_at && now.getTime() < row.expires_at.getTime())) ||
    row.status === "PENDING";

  const cancellationMode = evaluateGuestCancellationMode({
    status: row.status,
    receiptCount: receiptsRes.rows.length,
    startsAt: row.starts_at,
    now,
  });
  const canCancelImmediately = cancellationMode === "IMMEDIATE";
  const canRequestCancellation = cancellationMode === "REQUEST_ADMIN";

  const slotStartsIso =
    row.slot_starts && row.slot_starts.length > 0
      ? row.slot_starts.map((d) => d.toISOString()).sort()
      : [row.starts_at.toISOString()];
  const ranges = mergeSlotStartsIntoRanges(slotStartsIso);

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
    slotStartsIso,
    ranges,
    totalHours: slotStartsIso.length,
    currency: row.currency,
    hourlyRatePhp: row.hourly_rate_php,
    totalAmountPhp: row.total_amount_php,
    privacyConsentAcceptedAtIso: row.privacy_consent_accepted_at
      ? row.privacy_consent_accepted_at.toISOString()
      : null,
    privacyConsentVersion: row.privacy_consent_version,
    expiresAtIso: row.expires_at ? row.expires_at.toISOString() : null,
    checkedInAtIso: row.checked_in_at ? row.checked_in_at.toISOString() : null,
    cancellationRequestedAtIso: row.cancellation_requested_at
      ? row.cancellation_requested_at.toISOString()
      : null,
    cancellationRequestNote: row.cancellation_request_note,
    decisionReason: row.decision_reason,
    paymentInstructions: venue.paymentInstructions,
    paymentQrUrl: venue.paymentQrUrl,
    currentReceipt,
    receiptHistoryCount: receiptsRes.rows.length,
    canUploadReceipt,
    canCancelImmediately,
    canRequestCancellation,
    serverNowIso: now.toISOString(),
  };
}

export async function uploadBookingReceipt(
  pool: Pool = getPool(),
  rawToken: string | undefined | null,
  input: {
    buffer: Buffer;
    originalFilename: string;
    paymentReference?: string | null;
  },
  nowOverride?: Date,
): Promise<PrivateBookingStatusView> {
  const validated = validateImageBuffer(input.buffer, input.originalFilename);
  const cleanRefNote = input.paymentReference?.trim()
    ? input.paymentReference.trim().slice(0, 160)
    : null;

  const now = getServerNow(nowOverride);
  const bookingId = await verifyPrivateBookingToken(pool, rawToken, now);
  if (!bookingId) {
    throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
  }

  await withTransaction(async (client) => {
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
      slot_starts: Date[];
      currency: BookingCurrency;
      hourly_rate_php: number;
      total_amount_php: number;
      expires_at: Date | null;
      customer_name: string;
      customer_email: string;
      row_version: number;
      court_name: string;
      venue_name: string;
      timezone: string;
      admin_notification_email: string;
    }>(
      `SELECT
         b.id, b.reference, b.status, b.starts_at, b.ends_at, b.slot_starts,
         b.currency, b.hourly_rate_php, b.total_amount_php, b.expires_at,
         b.customer_name, b.customer_email, b.row_version,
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

    if (booking.status === "EXPIRED") {
      throw new ConflictError(
        "HOLD_EXPIRED",
        "Your hold expired before a payment receipt was uploaded. Please book an available slot again.",
      );
    }

    if (booking.status !== "AWAITING_PAYMENT_PROOF" && booking.status !== "PENDING") {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Cannot upload a receipt because this booking is ${booking.status.toLowerCase()}.`,
      );
    }

    if (
      booking.status === "AWAITING_PAYMENT_PROOF" &&
      booking.expires_at &&
      now.getTime() >= booking.expires_at.getTime()
    ) {
      throw new ConflictError(
        "HOLD_EXPIRED",
        "Your hold expired before a payment receipt was uploaded. Please book an available slot again.",
      );
    }

    const priorRes = await client.query<{ id: string }>(
      `UPDATE booking_receipts
       SET is_current = false,
           superseded_at = $2
       WHERE booking_id = $1 AND is_current = true
       RETURNING id`,
      [booking.id, now],
    );
    const isReplacement = priorRes.rows.length > 0;

    const receiptRes = await client.query<{ id: string }>(
      `INSERT INTO booking_receipts (
         booking_id, is_current, original_filename, mime_type, size_bytes,
         sha256_hex, payment_reference, file_data, uploaded_at
       ) VALUES ($1, true, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        booking.id,
        validated.originalFilename,
        validated.mimeType,
        validated.sizeBytes,
        validated.sha256Hex,
        cleanRefNote,
        validated.buffer,
        now,
      ],
    );
    const receiptId = receiptRes.rows[0]!.id;

    const newVersion = booking.row_version + 1;
    // Transition AWAITING_PAYMENT_PROOF -> PENDING and clear auto-expiry so paid bookings never auto-cancel
    await client.query(
      `UPDATE bookings
       SET status = 'PENDING',
           expires_at = NULL,
           decision_reason = CASE
             WHEN status = 'AWAITING_PAYMENT_PROOF' THEN NULL
             ELSE decision_reason
           END,
           row_version = $2,
           updated_at = $3
       WHERE id = $1`,
      [booking.id, newVersion, now],
    );

    await writeAuditEvent(client, {
      actorType: "GUEST",
      actorLabel: "guest",
      entityType: "booking",
      entityId: booking.id,
      bookingId: booking.id,
      action: isReplacement ? "RECEIPT_REPLACED" : "RECEIPT_UPLOADED",
      reason: null,
      previousValue: { status: booking.status, rowVersion: booking.row_version },
      newValue: {
        status: "PENDING",
        rowVersion: newVersion,
        receiptId,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        sha256Hex: validated.sha256Hex,
      },
      metadata: { reference: booking.reference, hasPaymentReference: Boolean(cleanRefNote) },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: booking.reference,
      courtName: booking.court_name,
      venueName: booking.venue_name,
      timezone: booking.timezone,
      startsAtIso: booking.starts_at.toISOString(),
      endsAtIso: booking.ends_at.toISOString(),
      slotStartsIso: booking.slot_starts.map((d) => d.toISOString()),
      customerName: booking.customer_name,
      paymentReference: cleanRefNote,
      currency: booking.currency,
      hourlyRatePhp: booking.hourly_rate_php,
      totalAmountPhp: booking.total_amount_php,
    };

    const privateStatusUrl = `${getEnv().appBaseUrl}/booking/access#${rawToken!.trim()}`;

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload,
         encrypted_private_url, dedupe_key
       ) VALUES ($1, $2, 'RECEIPT_UPLOADED', $3, $4, $5::jsonb, $6, $7)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        booking.id,
        newVersion,
        booking.customer_email,
        buildNotificationSubject("RECEIPT_UPLOADED", booking.reference),
        JSON.stringify(emailPayload),
        encryptSecret(privateStatusUrl),
        `${booking.id}:RECEIPT_UPLOADED:${newVersion}`,
      ],
    );

    await client.query(
      `INSERT INTO notification_outbox (
         booking_id, booking_version, event_type, recipient_email, subject, payload, dedupe_key
       ) VALUES ($1, $2, 'RECEIPT_UPLOADED_ADMIN', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        booking.id,
        newVersion,
        booking.admin_notification_email,
        buildNotificationSubject("RECEIPT_UPLOADED_ADMIN", booking.reference),
        JSON.stringify(emailPayload),
        `${booking.id}:RECEIPT_UPLOADED_ADMIN:${newVersion}`,
      ],
    );
  }, pool);

  return getPrivateBookingStatus(pool, rawToken, now);
}

export async function getPrivateBookingReceiptBinary(
  pool: Pool = getPool(),
  rawToken: string | undefined | null,
  receiptId?: string,
  nowOverride?: Date,
): Promise<{
  fileData: Buffer;
  mimeType: AllowedImageMime;
  originalFilename: string;
}> {
  const now = getServerNow(nowOverride);
  const bookingId = await verifyPrivateBookingToken(pool, rawToken, now);
  if (!bookingId) {
    throw new NotFoundError("Receipt not found.", "RECEIPT_NOT_FOUND");
  }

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

export async function requestBookingCancellation(
  pool: Pool = getPool(),
  rawToken: string | undefined | null,
  note?: string,
  nowOverride?: Date,
): Promise<{
  statusView: PrivateBookingStatusView;
  alreadyRequested: boolean;
  cancelledImmediately: boolean;
}> {
  const now = getServerNow(nowOverride);
  const bookingId = await verifyPrivateBookingToken(pool, rawToken, now);
  if (!bookingId) {
    throw new NotFoundError("Booking link is invalid, expired, or no longer active.", "BOOKING_NOT_FOUND");
  }

  const cleanNote = note?.trim() ? note.trim().slice(0, 300) : null;

  const txResult = await withTransaction(async (client) => {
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
      slot_starts: Date[];
      currency: BookingCurrency;
      hourly_rate_php: number;
      total_amount_php: number;
      customer_name: string;
      cancellation_requested_at: Date | null;
      decided_by_admin_id: string | null;
      row_version: number;
      court_name: string;
      venue_name: string;
      timezone: string;
      admin_notification_email: string;
    }>(
      `SELECT
         b.id, b.reference, b.status, b.starts_at, b.ends_at, b.slot_starts,
         b.currency, b.hourly_rate_php, b.total_amount_php,
         b.customer_name, b.cancellation_requested_at, b.decided_by_admin_id, b.row_version,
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

    if (booking.status === "CANCELLED" && booking.decided_by_admin_id === null) {
      return { alreadyRequested: false, cancelledImmediately: true };
    }

    if (booking.cancellation_requested_at) {
      return { alreadyRequested: true, cancelledImmediately: false };
    }

    if (
      booking.status !== "AWAITING_PAYMENT_PROOF" &&
      booking.status !== "PENDING" &&
      booking.status !== "CONFIRMED"
    ) {
      throw new ConflictError(
        "INVALID_BOOKING_STATE",
        `Cannot cancel this reservation because it is ${booking.status.toLowerCase()}.`,
      );
    }

    const receiptCountRes = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM booking_receipts WHERE booking_id = $1`,
      [booking.id],
    );
    const receiptCount = Number(receiptCountRes.rows[0]?.count ?? "0");
    if (receiptCount > 0) {
      throw new ConflictError(
        "RECEIPT_ALREADY_SUBMITTED",
        "Online cancellation is unavailable once a payment receipt has been submitted.",
      );
    }

    if (now.getTime() >= booking.starts_at.getTime()) {
      throw new ConflictError(
        "BOOKING_ALREADY_STARTED",
        "Cancellations must be submitted before the scheduled booking start time.",
      );
    }

    const mode = evaluateGuestCancellationMode({
      status: booking.status,
      receiptCount,
      startsAt: booking.starts_at,
      now,
    });

    const newVersion = booking.row_version + 1;

    if (mode === "IMMEDIATE") {
      const cancelReason = buildGuestSelfCancelReason(cleanNote);

      await client.query(
        `UPDATE bookings
         SET status = 'CANCELLED',
             expires_at = NULL,
             decision_reason = $2,
             decided_at = $3,
             row_version = $4,
             updated_at = $3
         WHERE id = $1`,
        [booking.id, cancelReason, now, newVersion],
      );

      await client.query(
        `UPDATE allocations
         SET is_active = false,
             released_at = $2
         WHERE booking_id = $1 AND is_active = true`,
        [booking.id, now],
      );

      await writeAuditEvent(client, {
        actorType: "GUEST",
        actorLabel: "guest",
        entityType: "booking",
        entityId: booking.id,
        bookingId: booking.id,
        action: "BOOKING_CANCELLED_BY_GUEST",
        reason: cancelReason,
        previousValue: { status: booking.status, rowVersion: booking.row_version },
        newValue: { status: "CANCELLED", rowVersion: newVersion },
        metadata: { reference: booking.reference, hasCancellationNote: Boolean(cleanNote) },
      });

      return { alreadyRequested: false, cancelledImmediately: true };
    }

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
      reason: null,
      previousValue: { cancellationRequestedAt: null },
      newValue: { cancellationRequestedAt: now.toISOString(), status: booking.status },
      metadata: { reference: booking.reference, hasCancellationNote: Boolean(cleanNote) },
    });

    const emailPayload: EmailTemplatePayload = {
      reference: booking.reference,
      courtName: booking.court_name,
      venueName: booking.venue_name,
      timezone: booking.timezone,
      startsAtIso: booking.starts_at.toISOString(),
      endsAtIso: booking.ends_at.toISOString(),
      slotStartsIso: booking.slot_starts.map((d) => d.toISOString()),
      customerName: booking.customer_name,
      cancellationNote: cleanNote,
      currency: booking.currency,
      hourlyRatePhp: booking.hourly_rate_php,
      totalAmountPhp: booking.total_amount_php,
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

    return { alreadyRequested: false, cancelledImmediately: false };
  }, pool);

  const statusView = await getPrivateBookingStatus(pool, rawToken, now);
  return {
    statusView,
    alreadyRequested: txResult.alreadyRequested,
    cancelledImmediately: txResult.cancelledImmediately,
  };
}
