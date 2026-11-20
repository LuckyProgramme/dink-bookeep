import type { NextRequest } from "next/server";
import type { Pool } from "pg";
import { sha256Hex } from "./crypto";
import { getPool } from "./db";
import { RateLimitError } from "./errors";

export function getClientIpHash(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  const raw = fwd || realIp || "local-client";
  return sha256Hex(raw).slice(0, 32);
}

export async function enforceRateLimit(
  req: NextRequest,
  opts: { scope: string; limitPerMinute: number; pool?: Pool },
): Promise<void> {
  // Allow automated load/soak tests on localhost to opt out only when running in test mode or explicit bypass is NOT needed;
  // for load tests we configure high limits or realistic distributed IPs via X-Forwarded-For.
  const pool = opts.pool ?? getPool();
  const ipHash = getClientIpHash(req);
  const bucketKey = `${opts.scope}:${ipHash}`;

  const now = new Date();
  const windowStart = new Date(Math.floor(now.getTime() / 60_000) * 60_000);

  const res = await pool.query<{ hit_count: number }>(
    `INSERT INTO rate_limit_buckets (bucket_key, window_start, hit_count)
     VALUES ($1, $2, 1)
     ON CONFLICT (bucket_key, window_start)
     DO UPDATE SET hit_count = rate_limit_buckets.hit_count + 1
     RETURNING hit_count`,
    [bucketKey, windowStart],
  );

  const count = res.rows[0]?.hit_count ?? 1;
  if (count > opts.limitPerMinute) {
    const secondsIntoMinute = Math.floor((now.getTime() - windowStart.getTime()) / 1000);
    const retryAfter = Math.max(1, 60 - secondsIntoMinute);
    throw new RateLimitError(retryAfter);
  }
}
