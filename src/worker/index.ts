import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config();

import { getEnv } from "@/lib/config";
import { closeAllPools, getPool } from "@/lib/db";
import { createConfiguredEmailProvider } from "@/lib/email/provider";
import { logError, logInfo } from "@/lib/logger";
import {
  recordWorkerHeartbeat,
  runExpiryCycle,
  runMaintenanceCleanupCycle,
  runOutboxCycle,
  runRetentionCycle,
} from "./processor";

async function main() {
  const env = getEnv();
  const pool = getPool(env.databaseUrl);
  const emailProvider = createConfiguredEmailProvider();

  let stopping = false;
  let inFlight = false;

  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logInfo("Worker shutting down", { signal });
    while (inFlight) {
      await new Promise((r) => setTimeout(r, 100));
    }
    emailProvider.close?.();
    await closeAllPools();
    process.exit(0);
  };

  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));

  logInfo("DinkVision durable worker started", {
    expiryIntervalMs: env.workerExpiryIntervalMs,
    outboxIntervalMs: env.workerOutboxIntervalMs,
    retentionIntervalMs: env.workerRetentionIntervalMs,
    emailProvider: emailProvider.name,
  });

  let lastExpiryAt = 0;
  let lastCleanupAt = 0;
  let lastRetentionAt = 0;
  let lastRetentionSweepIso: string | null = null;
  let lastRetentionAnonymized = 0;

  while (!stopping) {
    const loopStart = Date.now();
    inFlight = true;
    try {
      let expiredCount = 0;
      if (loopStart - lastExpiryAt >= env.workerExpiryIntervalMs) {
        expiredCount = await runExpiryCycle(pool);
        lastExpiryAt = loopStart;
      }

      const outboxStats = await runOutboxCycle(pool, emailProvider, {
        retryBaseMs: env.workerRetryBaseMs,
      });

      if (loopStart - lastCleanupAt >= 60_000) {
        await runMaintenanceCleanupCycle(pool);
        lastCleanupAt = loopStart;
      }

      if (loopStart - lastRetentionAt >= env.workerRetentionIntervalMs) {
        const retentionRes = await runRetentionCycle(pool);
        lastRetentionAt = loopStart;
        lastRetentionSweepIso = retentionRes.ranAtIso;
        lastRetentionAnonymized = retentionRes.bookingsAnonymized;
      }

      await recordWorkerHeartbeat(pool, "dinkvision-worker", "OK", {
        expiredCount,
        ...outboxStats,
        lastRetentionSweepIso,
        lastRetentionAnonymized,
        emailProvider: emailProvider.name,
      });
    } catch (err) {
      logError("Worker cycle error", {
        error: err instanceof Error ? err.message : "Unknown error",
      });
      try {
        await recordWorkerHeartbeat(pool, "dinkvision-worker", "DEGRADED", {
          error: err instanceof Error ? err.message : "Unknown error",
        });
      } catch {
        // Ignore heartbeat error during transient DB outage
      }
    } finally {
      inFlight = false;
    }

    const elapsed = Date.now() - loopStart;
    const sleepMs = Math.max(500, env.workerOutboxIntervalMs - elapsed);
    await new Promise((r) => setTimeout(r, sleepMs));
  }
}

main().catch(async (err) => {
  logError("Worker fatal startup failure", {
    error: err instanceof Error ? err.message : String(err),
  });
  await closeAllPools();
  process.exit(1);
});
