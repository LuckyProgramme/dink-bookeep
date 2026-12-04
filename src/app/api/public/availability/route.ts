import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { ValidationError, jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { getPublicAvailability } from "@/lib/booking/availability";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueLocalDateStr } from "@/lib/time";
import { localDateSchema, uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const pool = getPool();
    const venue = await getPrimaryVenue(pool);
    const { searchParams } = new URL(req.url);

    const rawDate = searchParams.get("date") ?? getVenueLocalDateStr(getServerNow(), venue.timezone);
    const date = localDateSchema.parse(rawDate);

    const rawDuration = searchParams.get("durationMinutes");
    const durationMinutes = rawDuration ? Number(rawDuration) : venue.minDurationMinutes;
    if (!Number.isInteger(durationMinutes)) {
      throw new ValidationError("durationMinutes must be an integer.");
    }

    const rawCourtId = searchParams.get("courtId");
    const courtId = rawCourtId ? uuidSchema.parse(rawCourtId) : undefined;

    const data = await getPublicAvailability(pool, {
      date,
      durationMinutes,
      courtId,
      venueOverride: venue,
    });
    return jsonNoStore(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
