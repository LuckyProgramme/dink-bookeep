import type { Pool, PoolClient } from "pg";
import { getPool, lockCourts, withTransaction } from "@/lib/db";
import { writeAuditEvent } from "@/lib/audit";
import { buildNotificationSubject, type EmailTemplatePayload } from "@/lib/email/templates";
import { getServerNow } from "@/lib/time";
import type { BookingCurrency, BookingStatus } from "./types";

interface ExpiredBookingRow {
  id: string;
  court_id: string;
  court_name: string;
  venue_name: string;
  timezone: string;
  reference: string;
  customer_name: string;
  customer_email: string;
  status: BookingStatus;
  starts_at: Date;
  ends_at: Date;
  slot_starts: Date[];
  currency: BookingCurrency;
  hourly_rate_php: number;
  total_amount_php: number;
  expires_at: Date;
  row_version: number;
}

/**
 * Releases expired AWAITING_PAYMENT_PROOF (or legacy PENDING) holds for already-locked courts
 * inside an active transaction. Uses strict server time comparison: expires_at <= now.
 */
export async function expireDuePendingBookingsForCourts(
  client: PoolClient,
  courtIds: string[],
  now: Date,
): Promise<string[]> {
  if (courtIds.length === 0) {
    return [];
  }

  const dueRes = await client.query<ExpiredBookingRow>(
    `SELECT
       b.id,
       b.court_id,
       c.name AS court_name,
       v.name AS venue_name,
       v.timezone,
       b.reference,
       b.customer_name,
       b.customer_email,
       b.status,
       b.starts_at,
       b.ends_at,
       b.slot_starts,
       b.currency,
       b.hourly_rate_php,
       b.total_amount_php,
       b.expires_at,
       b.row_version
     FROM bookings b
     JOIN courts c ON c.id = b.court_id
     JOIN venues v ON v.id = b.venue_id
     WHERE b.court_id = ANY($1::uuid[])
       AND b.status IN ('AWAITING_PAYMENT_PROOF', 'PENDING')
       AND b.expires_at IS NOT NULL
       AND b.expires_at <= $2
     ORDER BY b.expires_at ASC, b.id ASC
     FOR UPDATE OF b`,
    [courtIds, now],
  );

  const expiredIds: string[] = [];

  for (const row of dueRes.rows) {
    const newVersion = row.row_version + 1;
    await client.query(
      `UPDATE bookings
       SET status = 'EXPIRED',
           row_version = $2,
           updated_at = $3
       WHERE id = $1`,
      [row.id, newVersion, now],
    );

    await client.query(
      `UPDATE allocations
       SET is_active = false,
           released_at = $2
       WHERE booking_id = $1 AND is_active = true`,
      [row.id, now],
    );

    await writeAuditEvent(client, {
      actorType: "WORKER",
      actorLabel: "expiry-sweep",
      entityType: "booking",
      entityId: row.id,
      bookingId: row.id,
      action: "BOOKING_EXPIRED",
      previousValue: { status: row.status, rowVersion: row.row_version },
      newValue: { status: "EXPIRED", rowVersion: newVersion },
      metadata: {
        reference: row.reference,
        expiresAt: row.expires_at.toISOString(),
        expiredAt: now.toISOString(),
      },
    });

    const payload: EmailTemplatePayload = {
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
       ) VALUES ($1, $2, 'BOOKING_EXPIRED', $3, $4, $5::jsonb, $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        row.id,
        newVersion,
        row.customer_email,
        buildNotificationSubject("BOOKING_EXPIRED", row.reference),
        JSON.stringify(payload),
        `${row.id}:BOOKING_EXPIRED:${newVersion}`,
      ],
    );

    expiredIds.push(row.id);
  }

  return expiredIds;
}

/**
 * Worker sweep: discovers any courts with expired holds, locks them in
 * deterministic ascending court-ID order, and expires due holds safely.
 */
export async function sweepAllExpiredPendingBookings(
  pool: Pool = getPool(),
  nowOverride?: Date,
): Promise<number> {
  const now = getServerNow(nowOverride);
  const candidateCourts = await pool.query<{ court_id: string }>(
    `SELECT DISTINCT court_id
     FROM bookings
     WHERE status IN ('AWAITING_PAYMENT_PROOF', 'PENDING')
       AND expires_at IS NOT NULL
       AND expires_at <= $1
     ORDER BY court_id ASC`,
    [now],
  );

  const courtIds = candidateCourts.rows.map((r) => r.court_id);
  if (courtIds.length === 0) {
    return 0;
  }

  const expiredIds = await withTransaction(async (client) => {
    await lockCourts(client, courtIds);
    return expireDuePendingBookingsForCourts(client, courtIds, now);
  }, pool);

  return expiredIds.length;
}
