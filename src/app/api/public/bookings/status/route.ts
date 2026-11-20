import type { NextRequest } from "next/server";
import { PRD_DEFAULTS, getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getPrivateBookingStatus } from "@/lib/booking/service";

export const dynamic = "force-dynamic";

export function extractBookingToken(req: NextRequest): string | undefined {
  const auth = req.headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return req.cookies.get(PRD_DEFAULTS.bookingSessionCookieName)?.value;
}

export async function GET(req: NextRequest) {
  try {
    const env = getEnv();
    const pool = getPool();
    await enforceRateLimit(req, {
      scope: "public-booking-status",
      limitPerMinute: env.rateLimitStatusPerMin,
      pool,
    });

    const token = extractBookingToken(req);
    const status = await getPrivateBookingStatus(pool, token);
    return jsonNoStore({ booking: status });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
