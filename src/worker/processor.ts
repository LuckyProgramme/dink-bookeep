import type { Pool } from "pg";
import { getEnv } from "@/lib/config";
import { decryptSecret } from "@/lib/crypto";
import { getPool } from "@/lib/db";
import { logError, logInfo, logWarn } from "@/lib/logger";
import { getServerNow } from "@/lib/time";
import type { EmailProvider } from "@/lib/email/provider";
import { renderNotificationEmail, type EmailTemplatePayload } from "@/lib/email/templates";
import { sweepAllExpiredPendingBookings } from "@/lib/booking/expiry";
import { runCustomerDataRetention } from "@/lib/booking/retention";
import type {
  BookingStatus,
  NotificationEventType,
  RetentionSweepResult,
} from "@/lib/booking/types";

interface OutboxRow {
  id: string;
  booking_id: string;
  booking_version: number;
  event_type: NotificationEventType;
  recipient_email: string;
  subject: string;
  payload: EmailTemplatePayload;
  encrypted_private_url: string | null;
  attempts: number;
  max_attempts: number;
}

export function isNotificationStale(
  eventType: NotificationEventType,
  currentBookingStatus: BookingStatus,
): boolean {
  switch (eventType) {
    case "BOOKING_SUBMITTED":
      return (
        currentBookingStatus === "DECLINED" ||
        currentBookingStatus === "CANCELLED" ||
        currentBookingStatus === "EXPIRED"
      );
    case "RECEIPT_UPLOADED":
    case "RECEIPT_UPLOADED_ADMIN":
      return currentBookingStatus !== "PENDING";
    case "RECEIPT_REUPLOAD_REQUESTED":
      return currentBookingStatus !== "AWAITING_PAYMENT_PROOF";
    case "BOOKING_CONFIRMED":
      return currentBookingStatus !== "CONFIRMED";
    case "BOOKING_RESCHEDULED":
    case "CANCELLATION_REQUESTED":
      return (
        currentBookingStatus !== "AWAITING_PAYMENT_PROOF" &&
        currentBookingStatus !== "PENDING" &&
        currentBookingStatus !== "CONFIRMED"
      );
    case "BOOKING_DECLINED":
    case "BOOKING_CANCELLED":
    case "BOOKING_EXPIRED":
      return false;
  }
}

export async function runExpiryCycle(
  pool: Pool = getPool(),
  nowOverride?: Date,
): Promise<number> {
  const count = await sweepAllExpiredPendingBookings(pool, nowOverride);
  if (count > 0) {
    logInfo("Expired pending holds", { expiredCount: count });
  }
  return count;
}

export async function runRetentionCycle(
  pool: Pool = getPool(),
  nowOverride?: Date,
): Promise<RetentionSweepResult> {
  const res = await runCustomerDataRetention(pool, {
    triggerSource: "WORKER",
    triggeredByLabel: "dinkvision-worker",
    nowOverride,
  });
  if (res.bookingsAnonymized > 0) {
    logInfo("Customer data retention sweep completed", {
      retentionDays: res.retentionDays,
      bookingsAnonymized: res.bookingsAnonymized,
      receiptsDeleted: res.receiptsDeleted,
      tokensDeleted: res.tokensDeleted,
      notificationsScrubbed: res.notificationsScrubbed,
    });
  }
  return res;
}

export async function runOutboxCycle(
  pool: Pool = getPool(),
  emailProvider: EmailProvider,
  opts: {
    batchSize?: number;
    retryBaseMs?: number;
    nowOverride?: Date;
  } = {},
): Promise<{ sent: number; retried: number; failed: number; suppressed: number }> {
  const now = getServerNow(opts.nowOverride);
  const batchSize = opts.batchSize ?? 20;
  const retryBaseMs = opts.retryBaseMs ?? getEnv().workerRetryBaseMs;
  const leaseUntil = new Date(now.getTime() + 60_000);

  // Claim due rows with short lock + lease to avoid holding DB connections open during network I/O
  const client = await pool.connect();
  let claimed: OutboxRow[] = [];
  try {
    await client.query("BEGIN");
    const res = await client.query<OutboxRow>(
      `SELECT o.id, o.booking_id, o.booking_version, o.event_type, o.recipient_email,
              o.subject, o.payload, o.encrypted_private_url, o.attempts, o.max_attempts
       FROM notification_outbox o
       WHERE o.status IN ('PENDING', 'RETRYING')
         AND o.next_attempt_at <= $1
       ORDER BY o.next_attempt_at ASC, o.created_at ASC
       LIMIT $2
       FOR UPDATE OF o SKIP LOCKED`,
      [now, batchSize],
    );
    claimed = res.rows;
    if (claimed.length > 0) {
      await client.query(
        `UPDATE notification_outbox
         SET next_attempt_at = $2, updated_at = $3
         WHERE id = ANY($1::uuid[])`,
        [claimed.map((c) => c.id), leaseUntil, now],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  let sent = 0;
  let retried = 0;
  let failed = 0;
  let suppressed = 0;

  for (const item of claimed) {
    const startMs = Date.now();
    const bookingRes = await pool.query<{ status: BookingStatus; row_version: number }>(
      `SELECT status, row_version FROM bookings WHERE id = $1`,
      [item.booking_id],
    );
    const currentBooking = bookingRes.rows[0];

    if (!currentBooking || isNotificationStale(item.event_type, currentBooking.status)) {
      const reason = currentBooking
        ? `Suppressed stale ${item.event_type}: booking is currently ${currentBooking.status}`
        : `Suppressed ${item.event_type}: booking missing`;
      await pool.query(
        `UPDATE notification_outbox
         SET status = 'SUPPRESSED',
             encrypted_private_url = NULL,
             last_error = $2,
             updated_at = $3
         WHERE id = $1`,
        [item.id, reason, now],
      );
      await pool.query(
        `INSERT INTO notification_attempts (outbox_id, attempt_number, provider, status, error_message, duration_ms)
         VALUES ($1, $2, $3, 'SUPPRESSED', $4, $5)`,
        [item.id, item.attempts + 1, emailProvider.name, reason, Date.now() - startMs],
      );
      suppressed++;
      continue;
    }

    let privateUrl: string | null = null;
    if (item.encrypted_private_url) {
      try {
        privateUrl = decryptSecret(item.encrypted_private_url);
      } catch {
        privateUrl = null;
      }
    }

    const rendered = renderNotificationEmail(item.event_type, item.payload, privateUrl);
    const attemptNumber = item.attempts + 1;

    try {
      const result = await emailProvider.send({
        to: item.recipient_email,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        idempotencyKey: item.id,
      });

      await pool.query(
        `UPDATE notification_outbox
         SET status = 'SENT',
             attempts = $2,
             sent_at = $3,
             provider_message_id = $4,
             encrypted_private_url = NULL,
             last_error = NULL,
             updated_at = $3
         WHERE id = $1`,
        [item.id, attemptNumber, new Date(), result.providerMessageId],
      );
      await pool.query(
        `INSERT INTO notification_attempts (
           outbox_id, attempt_number, provider, status, provider_message_id, duration_ms
         ) VALUES ($1, $2, $3, 'SENT', $4, $5)`,
        [item.id, attemptNumber, result.provider, result.providerMessageId, Date.now() - startMs],
      );
      sent++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message.slice(0, 500) : "Email delivery error";
      const isFinalFailure = attemptNumber >= item.max_attempts;
      const delayMs = retryBaseMs * Math.pow(2, Math.max(0, attemptNumber - 1));
      const nextAttempt = new Date(Date.now() + delayMs);

      await pool.query(
        `UPDATE notification_outbox
         SET status = $2,
             attempts = $3,
             next_attempt_at = $4,
             last_error = $5,
             updated_at = $6
         WHERE id = $1`,
        [
          item.id,
          isFinalFailure ? "FAILED" : "RETRYING",
          attemptNumber,
          isFinalFailure ? now : nextAttempt,
          errMsg,
          new Date(),
        ],
      );
      await pool.query(
        `INSERT INTO notification_attempts (
           outbox_id, attempt_number, provider, status, error_message, duration_ms
         ) VALUES ($1, $2, $3, 'FAILED', $4, $5)`,
        [item.id, attemptNumber, emailProvider.name, errMsg, Date.now() - startMs],
      );

      if (isFinalFailure) {
        logError("Notification permanently failed after max attempts", {
          outboxId: item.id,
          bookingId: item.booking_id,
          eventType: item.event_type,
          attempts: attemptNumber,
        });
        failed++;
      } else {
        logWarn("Notification delivery failed; scheduled retry", {
          outboxId: item.id,
          bookingId: item.booking_id,
          attemptNumber,
          nextAttemptIso: nextAttempt.toISOString(),
        });
        retried++;
      }
    }
  }

  return { sent, retried, failed, suppressed };
}

export async function drainOutboxQueue(
  pool: Pool = getPool(),
  emailProvider: EmailProvider,
  opts: {
    batchSize?: number;
    retryBaseMs?: number;
    maxDurationMs?: number;
    maxBatches?: number;
    nowOverride?: Date;
  } = {},
): Promise<{
  sent: number;
  retried: number;
  failed: number;
  suppressed: number;
  batches: number;
}> {
  const batchSize = Math.max(1, opts.batchSize ?? 25);
  const maxDurationMs = Math.max(1_000, opts.maxDurationMs ?? 30_000);
  const maxBatches = Math.max(1, opts.maxBatches ?? 50);
  const startedAt = Date.now();

  let sent = 0;
  let retried = 0;
  let failed = 0;
  let suppressed = 0;
  let batches = 0;

  while (batches < maxBatches && Date.now() - startedAt < maxDurationMs) {
    const stats = await runOutboxCycle(pool, emailProvider, {
      batchSize,
      retryBaseMs: opts.retryBaseMs,
      nowOverride: opts.nowOverride,
    });
    sent += stats.sent;
    retried += stats.retried;
    failed += stats.failed;
    suppressed += stats.suppressed;
    batches++;

    const processed = stats.sent + stats.retried + stats.failed + stats.suppressed;
    if (processed < batchSize) {
      break;
    }
  }

  return { sent, retried, failed, suppressed, batches };
}

export async function runMaintenanceCleanupCycle(pool: Pool = getPool()): Promise<void> {
  // Scrub encrypted private tokens from idempotency cache once replay window passes
  await pool.query(
    `UPDATE idempotency_keys
     SET encrypted_token = NULL
     WHERE encrypted_token IS NOT NULL AND expires_at < now()`,
  );
  // Delete old idempotency records (> 24 hours old) and stale rate-limit buckets (> 1 hour old)
  await pool.query(`DELETE FROM idempotency_keys WHERE expires_at < now() - interval '24 hours'`);
  await pool.query(`DELETE FROM rate_limit_buckets WHERE window_start < now() - interval '1 hour'`);
}

export async function recordWorkerHeartbeat(
  pool: Pool = getPool(),
  workerName: string,
  status: "OK" | "DEGRADED",
  details: Record<string, unknown>,
): Promise<void> {
  await pool.query(
    `INSERT INTO worker_heartbeats (worker_name, last_beat_at, status, details)
     VALUES ($1, now(), $2, $3::jsonb)
     ON CONFLICT (worker_name)
     DO UPDATE SET last_beat_at = now(), status = EXCLUDED.status, details = EXCLUDED.details`,
    [workerName, status, JSON.stringify(details)],
  );
}
