import type { NextRequest } from "next/server";
import { PRD_DEFAULTS, getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { ConflictError, jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createGuestBookingRequest } from "@/lib/booking/service";
import { getPublicAvailability } from "@/lib/booking/availability";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getVenueLocalDateStr } from "@/lib/time";
import { createGuestBookingSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const env = getEnv();
    const pool = getPool();
    await enforceRateLimit(req, {
      scope: "public-booking-create",
      limitPerMinute: env.rateLimitBookingPerMin,
      pool,
    });

    const idempotencyKey = req.headers.get("idempotency-key") ?? "";
    const json = await req.json();
    const parsed = createGuestBookingSchema.parse(json);

    try {
      const result = await createGuestBookingRequest(pool, parsed, idempotencyKey);
      const { rawToken, ...publicResult } = result;

      const res = jsonNoStore(publicResult, { status: result.idempotentReplay ? 200 : 201 });
      if (rawToken) {
        res.cookies.set(PRD_DEFAULTS.bookingSessionCookieName, rawToken, {
          httpOnly: true,
          sameSite: "lax",
          secure: env.appBaseUrl.startsWith("https://"),
          path: "/",
          maxAge: PRD_DEFAULTS.privateTokenRetentionDaysAfterEnd * 86_400,
        });
      }
      return res;
    } catch (err) {
      if (err instanceof ConflictError && err.code === "SLOT_UNAVAILABLE") {
        const venue = await getPrimaryVenue(pool);
        const dateStr = getVenueLocalDateStr(new Date(parsed.startsAt), venue.timezone);
        const freshAvailability = await getPublicAvailability(pool, {
          date: dateStr,
          durationMinutes: parsed.durationMinutes,
        });
        throw new ConflictError("SLOT_UNAVAILABLE", err.message, { freshAvailability });
      }
      throw err;
    }
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
