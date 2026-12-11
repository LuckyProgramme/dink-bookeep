import { after } from "next/server";
import type { Pool } from "pg";
import { getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { createConfiguredEmailProvider, type EmailProvider } from "@/lib/email/provider";
import { logWarn } from "@/lib/logger";
import { drainOutboxQueue } from "@/worker/processor";

export interface OutboxFlushResult {
  skipped: boolean;
  sent: number;
  retried: number;
  failed: number;
  suppressed: number;
}

/**
 * Best-effort outbox flush for serverless environments where no always-on worker runs.
 * Never throws; failed deliveries remain queued in notification_outbox for scheduled retries.
 */
export async function flushOutboxBestEffort(opts?: {
  pool?: Pool;
  batchSize?: number;
}): Promise<OutboxFlushResult> {
  const env = getEnv();
  if (!env.inlineOutboxFlush) {
    return { skipped: true, sent: 0, retried: 0, failed: 0, suppressed: 0 };
  }

  let emailProvider: EmailProvider | null = null;
  try {
    const pool = opts?.pool ?? getPool();
    emailProvider = createConfiguredEmailProvider();
    const stats = await drainOutboxQueue(pool, emailProvider, {
      batchSize: opts?.batchSize ?? 25,
      retryBaseMs: env.workerRetryBaseMs,
      maxDurationMs: 10_000,
    });
    return {
      skipped: false,
      sent: stats.sent,
      retried: stats.retried,
      failed: stats.failed,
      suppressed: stats.suppressed,
    };
  } catch (err) {
    logWarn("Inline outbox flush skipped/failed; scheduled worker will retry", {
      error: err instanceof Error ? err.message : "Unknown error",
    });
    return { skipped: false, sent: 0, retried: 0, failed: 0, suppressed: 0 };
  } finally {
    emailProvider?.close?.();
  }
}

/**
 * Schedules a non-blocking outbox flush via Next.js after() so responses return immediately
 * while transactional emails are dispatched in the background on Vercel Fluid Compute.
 */
export function scheduleOutboxFlush(): void {
  if (!getEnv().inlineOutboxFlush) {
    return;
  }

  try {
    after(async () => {
      await flushOutboxBestEffort();
    });
  } catch (err) {
    logWarn("Unable to register after() outbox flush outside request scope", {
      error: err instanceof Error ? err.message : "Unknown error",
    });
  }
}
