import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { enforceRateLimit } from "@/lib/rate-limit";
import { requestBookingCancellation } from "@/lib/booking/service";
import { scheduleOutboxFlush } from "@/lib/email/flush";
import { cancelRequestSchema } from "@/lib/validation";
import { extractBookingToken } from "../status/route";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const env = getEnv();
    const pool = getPool();
    await enforceRateLimit(req, {
      scope: "public-booking-status",
      limitPerMinute: env.rateLimitStatusPerMin,
      pool,
    });

    const token = extractBookingToken(req);
    const body = await req.json().catch(() => ({}));
    const parsed = cancelRequestSchema.parse(body);

    const { statusView, alreadyRequested, cancelledImmediately } =
      await requestBookingCancellation(pool, token, parsed.note);

    if (!cancelledImmediately) {
      scheduleOutboxFlush();
    }
    return jsonNoStore({
      booking: statusView,
      alreadyRequested,
      cancelledImmediately,
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
