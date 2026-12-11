import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { createConfiguredEmailProvider } from "@/lib/email/provider";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { logError } from "@/lib/logger";
import {
  drainOutboxQueue,
  recordWorkerHeartbeat,
  runExpiryCycle,
  runMaintenanceCleanupCycle,
  runRetentionCycle,
} from "@/worker/processor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorizeCronRequest(req: NextRequest) {
  const secret = getEnv().cronSecret;
  if (!secret) {
    return jsonNoStore(
      {
        error: "CRON_SECRET is not configured on this deployment.",
        code: "CRON_NOT_CONFIGURED",
      },
      { status: 503 },
    );
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const expectedHeader = `Bearer ${secret}`;
  const providedBuf = Buffer.from(authHeader, "utf8");
  const expectedBuf = Buffer.from(expectedHeader, "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return jsonNoStore(
      {
        error: "Unauthorized cron invocation.",
        code: "UNAUTHORIZED",
      },
      { status: 401 },
    );
  }

  return null;
}

async function handleCronWorker(req: NextRequest) {
  const authError = authorizeCronRequest(req);
  if (authError) {
    return authError;
  }

  const skipRetention = req.nextUrl.searchParams.get("skipRetention") === "true";
  const pool = getPool();
  const env = getEnv();
  const emailProvider = createConfiguredEmailProvider();

  try {
    const expiredCount = await runExpiryCycle(pool);
    const outboxStats = await drainOutboxQueue(pool, emailProvider, {
      batchSize: 25,
      retryBaseMs: env.workerRetryBaseMs,
      maxDurationMs: 40_000,
    });
    await runMaintenanceCleanupCycle(pool);
    const retention = skipRetention ? null : await runRetentionCycle(pool);

    await recordWorkerHeartbeat(pool, "dinkvision-worker", "OK", {
      mode: "vercel-cron",
      expiredCount,
      ...outboxStats,
      lastRetentionSweepIso: retention?.ranAtIso ?? null,
      lastRetentionAnonymized: retention?.bookingsAnonymized ?? 0,
      emailProvider: emailProvider.name,
    });

    return jsonNoStore({
      ok: true,
      mode: "vercel-cron",
      expiredCount,
      outbox: outboxStats,
      retention: retention
        ? {
            ranAtIso: retention.ranAtIso,
            bookingsAnonymized: retention.bookingsAnonymized,
          }
        : null,
    });
  } catch (err) {
    logError("Cron worker execution failed", {
      error: err instanceof Error ? err.message : "Unknown error",
    });
    try {
      await recordWorkerHeartbeat(pool, "dinkvision-worker", "DEGRADED", {
        mode: "vercel-cron",
        error: err instanceof Error ? err.message : "Unknown error",
      });
    } catch {
      // Ignore heartbeat write error during transient DB outage
    }
    return toApiErrorResponse(err);
  } finally {
    emailProvider.close?.();
  }
}

export async function GET(req: NextRequest) {
  return handleCronWorker(req);
}

export async function POST(req: NextRequest) {
  return handleCronWorker(req);
}
