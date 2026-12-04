import type { Pool } from "pg";
import { writeAuditEvent } from "@/lib/audit";
import { getPool, withTransaction } from "@/lib/db";
import { getServerNow } from "@/lib/time";
import { getPrimaryVenue } from "./policy";
import type {
  RetentionRunRecord,
  RetentionStatusSummary,
  RetentionSweepResult,
  VenuePolicy,
} from "./types";

export const ANONYMIZED_CUSTOMER_NAME = "Anonymized Customer";
export const ANONYMIZED_CUSTOMER_EMAIL = "redacted@anonymized.local";
export const ANONYMIZED_CUSTOMER_PHONE = "REDACTED";

const DAY_MS = 86_400_000;

interface RetentionRunDbRow {
  id: string;
  trigger_source: "WORKER" | "ADMIN" | "CLI";
  triggered_by_label: string;
  retention_days: number;
  cutoff_at: Date;
  bookings_anonymized: number;
  receipts_deleted: number;
  tokens_deleted: number;
  notifications_scrubbed: number;
  duration_ms: number;
  ran_at: Date;
}

function mapRetentionRunRow(row: RetentionRunDbRow): RetentionRunRecord {
  return {
    id: row.id,
    triggerSource: row.trigger_source,
    triggeredByLabel: row.triggered_by_label,
    retentionDays: row.retention_days,
    cutoffIso: row.cutoff_at.toISOString(),
    bookingsAnonymized: row.bookings_anonymized,
    receiptsDeleted: row.receipts_deleted,
    tokensDeleted: row.tokens_deleted,
    notificationsScrubbed: row.notifications_scrubbed,
    durationMs: row.duration_ms,
    ranAtIso: row.ran_at.toISOString(),
  };
}

export async function getRetentionStatusSummary(
  pool: Pool = getPool(),
  nowOverride?: Date,
  venueOverride?: VenuePolicy,
): Promise<RetentionStatusSummary> {
  const now = getServerNow(nowOverride);
  const venue = venueOverride ?? (await getPrimaryVenue(pool));
  const cutoff = new Date(now.getTime() - venue.retentionDays * DAY_MS);

  const [countsRes, lastRunRes] = await Promise.all([
    pool.query<{
      eligible_bookings: string;
      eligible_receipts: string;
      eligible_tokens: string;
      eligible_notifications: string;
      total_anonymized: string;
    }>(
      `SELECT
         (SELECT COUNT(*)
          FROM bookings b
          WHERE b.venue_id = $1 AND b.anonymized_at IS NULL AND b.ends_at <= $2)::text AS eligible_bookings,
         (SELECT COUNT(*)
          FROM booking_receipts r
          JOIN bookings b ON b.id = r.booking_id
          WHERE b.venue_id = $1 AND b.anonymized_at IS NULL AND b.ends_at <= $2)::text AS eligible_receipts,
         (SELECT COUNT(*)
          FROM booking_private_tokens t
          JOIN bookings b ON b.id = t.booking_id
          WHERE b.venue_id = $1 AND b.anonymized_at IS NULL AND b.ends_at <= $2)::text AS eligible_tokens,
         (SELECT COUNT(*)
          FROM notification_outbox n
          JOIN bookings b ON b.id = n.booking_id
          WHERE b.venue_id = $1 AND b.anonymized_at IS NULL AND b.ends_at <= $2)::text AS eligible_notifications,
         (SELECT COUNT(*)
          FROM bookings b
          WHERE b.venue_id = $1 AND b.anonymized_at IS NOT NULL)::text AS total_anonymized`,
      [venue.id, cutoff],
    ),
    pool.query<RetentionRunDbRow>(
      `SELECT
         id, trigger_source, triggered_by_label, retention_days, cutoff_at,
         bookings_anonymized, receipts_deleted, tokens_deleted, notifications_scrubbed,
         duration_ms, ran_at
       FROM retention_runs
       WHERE venue_id = $1
       ORDER BY ran_at DESC, id DESC
       LIMIT 1`,
      [venue.id],
    ),
  ]);

  const counts = countsRes.rows[0]!;
  return {
    retentionDays: venue.retentionDays,
    cutoffIso: cutoff.toISOString(),
    eligibleBookingsCount: Number(counts.eligible_bookings),
    eligibleReceiptsCount: Number(counts.eligible_receipts),
    eligibleTokensCount: Number(counts.eligible_tokens),
    eligibleNotificationsCount: Number(counts.eligible_notifications),
    totalAnonymizedCount: Number(counts.total_anonymized),
    lastRun: lastRunRes.rows[0] ? mapRetentionRunRow(lastRunRes.rows[0]) : null,
  };
}

export interface RunRetentionOptions {
  dryRun?: boolean;
  batchSize?: number;
  maxBatches?: number;
  triggerSource?: "WORKER" | "ADMIN" | "CLI";
  actorId?: string | null;
  triggeredByLabel?: string;
  nowOverride?: Date;
}

export async function runCustomerDataRetention(
  pool: Pool = getPool(),
  opts: RunRetentionOptions = {},
): Promise<RetentionSweepResult> {
  const startMs = Date.now();
  const now = getServerNow(opts.nowOverride);
  const dryRun = Boolean(opts.dryRun);
  const batchSize = Math.max(1, Math.min(1000, opts.batchSize ?? 200));
  const maxBatches = Math.max(1, Math.min(500, opts.maxBatches ?? 50));
  const triggerSource = opts.triggerSource ?? "WORKER";
  const triggeredByLabel =
    opts.triggeredByLabel ??
    (triggerSource === "CLI" ? "retention-cli" : "retention-worker");

  if (dryRun) {
    const preview = await getRetentionStatusSummary(pool, now);
    const activeAllocRes = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c
       FROM allocations a
       JOIN bookings b ON b.id = a.booking_id
       WHERE b.venue_id = (SELECT id FROM venues ORDER BY created_at ASC LIMIT 1)
         AND b.anonymized_at IS NULL
         AND b.ends_at <= $1
         AND a.is_active = true`,
      [new Date(preview.cutoffIso)],
    );
    return {
      dryRun: true,
      retentionDays: preview.retentionDays,
      cutoffIso: preview.cutoffIso,
      bookingsAnonymized: preview.eligibleBookingsCount,
      receiptsDeleted: preview.eligibleReceiptsCount,
      tokensDeleted: preview.eligibleTokensCount,
      notificationsScrubbed: preview.eligibleNotificationsCount,
      allocationsReleased: Number(activeAllocRes.rows[0]?.c ?? "0"),
      durationMs: Math.max(0, Date.now() - startMs),
      ranAtIso: now.toISOString(),
    };
  }

  const venue = await getPrimaryVenue(pool);
  const cutoff = new Date(now.getTime() - venue.retentionDays * DAY_MS);

  let bookingsAnonymized = 0;
  let receiptsDeleted = 0;
  let tokensDeleted = 0;
  let notificationsScrubbed = 0;
  let allocationsReleased = 0;

  for (let batchIdx = 0; batchIdx < maxBatches; batchIdx++) {
    const batchStats = await withTransaction(async (client) => {
      const dueRes = await client.query<{ id: string }>(
        `SELECT id
         FROM bookings
         WHERE venue_id = $1
           AND anonymized_at IS NULL
           AND ends_at <= $2
         ORDER BY ends_at ASC, id ASC
         LIMIT $3
         FOR UPDATE SKIP LOCKED`,
        [venue.id, cutoff, batchSize],
      );

      const ids = dueRes.rows.map((r) => r.id);
      if (ids.length === 0) {
        return null;
      }

      const allocUpd = await client.query(
        `UPDATE allocations
         SET is_active = false,
             released_at = $2
         WHERE booking_id = ANY($1::uuid[])
           AND is_active = true`,
        [ids, now],
      );

      const receiptDel = await client.query(
        `DELETE FROM booking_receipts
         WHERE booking_id = ANY($1::uuid[])`,
        [ids],
      );

      const tokenDel = await client.query(
        `DELETE FROM booking_private_tokens
         WHERE booking_id = ANY($1::uuid[])`,
        [ids],
      );

      const notifUpd = await client.query(
        `UPDATE notification_outbox
         SET recipient_email = $2,
             encrypted_private_url = NULL,
             payload = (payload - 'cancellationNote' - 'paymentReference')
                       || jsonb_build_object('customerName', $3::text),
             status = CASE
               WHEN status IN ('PENDING', 'RETRYING', 'FAILED') THEN 'SUPPRESSED'::notification_status
               ELSE status
             END,
             last_error = CASE
               WHEN status IN ('PENDING', 'RETRYING', 'FAILED')
                 THEN COALESCE(last_error, 'Suppressed by customer data retention policy')
               ELSE last_error
             END,
             updated_at = $4
         WHERE booking_id = ANY($1::uuid[])`,
        [ids, ANONYMIZED_CUSTOMER_EMAIL, ANONYMIZED_CUSTOMER_NAME, now],
      );

      const bookUpd = await client.query(
        `UPDATE bookings
         SET customer_name = $2,
             customer_email = $3,
             customer_phone = $4,
             cancellation_request_note = NULL,
             expires_at = NULL,
             status = CASE
               WHEN status IN ('AWAITING_PAYMENT_PROOF', 'PENDING') THEN 'EXPIRED'::booking_status
               ELSE status
             END,
             anonymized_at = $5,
             row_version = row_version + 1,
             updated_at = $5
         WHERE id = ANY($1::uuid[])`,
        [
          ids,
          ANONYMIZED_CUSTOMER_NAME,
          ANONYMIZED_CUSTOMER_EMAIL,
          ANONYMIZED_CUSTOMER_PHONE,
          now,
        ],
      );

      return {
        bookings: bookUpd.rowCount ?? 0,
        receipts: receiptDel.rowCount ?? 0,
        tokens: tokenDel.rowCount ?? 0,
        notifications: notifUpd.rowCount ?? 0,
        allocations: allocUpd.rowCount ?? 0,
      };
    }, pool);

    if (!batchStats) {
      break;
    }

    bookingsAnonymized += batchStats.bookings;
    receiptsDeleted += batchStats.receipts;
    tokensDeleted += batchStats.tokens;
    notificationsScrubbed += batchStats.notifications;
    allocationsReleased += batchStats.allocations;

    if (batchStats.bookings < batchSize) {
      break;
    }
  }

  const durationMs = Math.max(0, Date.now() - startMs);

  // Record a durable run log & single batch audit entry whenever records were anonymized or manually/CLI invoked
  if (bookingsAnonymized > 0 || triggerSource !== "WORKER") {
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO retention_runs (
           venue_id, trigger_source, triggered_by_label, retention_days, cutoff_at,
           bookings_anonymized, receipts_deleted, tokens_deleted, notifications_scrubbed,
           duration_ms, ran_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          venue.id,
          triggerSource,
          triggeredByLabel,
          venue.retentionDays,
          cutoff,
          bookingsAnonymized,
          receiptsDeleted,
          tokensDeleted,
          notificationsScrubbed,
          durationMs,
          now,
        ],
      );

      await writeAuditEvent(client, {
        actorType:
          triggerSource === "ADMIN" ? "ADMIN" : triggerSource === "CLI" ? "SYSTEM" : "WORKER",
        actorId: opts.actorId ?? null,
        actorLabel: triggeredByLabel,
        entityType: "venue",
        entityId: venue.id,
        action: "CUSTOMER_DATA_RETENTION_SWEEP",
        newValue: {
          retentionDays: venue.retentionDays,
          cutoffIso: cutoff.toISOString(),
          bookingsAnonymized,
          receiptsDeleted,
          tokensDeleted,
          notificationsScrubbed,
          allocationsReleased,
          durationMs,
        },
      });
    }, pool);
  }

  return {
    dryRun: false,
    retentionDays: venue.retentionDays,
    cutoffIso: cutoff.toISOString(),
    bookingsAnonymized,
    receiptsDeleted,
    tokensDeleted,
    notificationsScrubbed,
    allocationsReleased,
    durationMs,
    ranAtIso: now.toISOString(),
  };
}
