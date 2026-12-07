import type { NextRequest } from "next/server";
import { z } from "zod";
import { PRD_DEFAULTS, getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { NotFoundError, jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { enforceRateLimit } from "@/lib/rate-limit";
import { verifyPrivateBookingToken } from "@/lib/booking/service";

export const dynamic = "force-dynamic";

const exchangeSchema = z.object({
  token: z.string().trim().min(10).max(256),
});

export async function POST(req: NextRequest) {
  try {
    const env = getEnv();
    const pool = getPool();
    await enforceRateLimit(req, {
      scope: "public-booking-status",
      limitPerMinute: env.rateLimitStatusPerMin,
      pool,
    });

    const body = await req.json();
    const { token } = exchangeSchema.parse(body);

    const bookingId = await verifyPrivateBookingToken(pool, token);
    if (!bookingId) {
      throw new NotFoundError(
        "Booking link is invalid, expired, or no longer active.",
        "BOOKING_NOT_FOUND",
      );
    }

    const res = jsonNoStore({ ok: true });
    res.cookies.set(PRD_DEFAULTS.bookingSessionCookieName, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: env.appBaseUrl.startsWith("https://"),
      path: "/",
      maxAge: PRD_DEFAULTS.privateTokenRetentionDaysAfterEnd * 86_400,
    });
    return res;
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function DELETE() {
  const isProdHttps = getEnv().appBaseUrl.startsWith("https://");
  const res = jsonNoStore({ ok: true });
  res.cookies.set(PRD_DEFAULTS.bookingSessionCookieName, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isProdHttps,
    path: "/",
    maxAge: 0,
  });
  return res;
}
