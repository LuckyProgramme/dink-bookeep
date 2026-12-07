import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { createManualBooking, getAdminBookingsView } from "@/lib/booking/admin-service";
import { scheduleOutboxFlush } from "@/lib/email/flush";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueLocalDateStr } from "@/lib/time";
import { createManualBookingSchema, localDateSchema, uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const pool = getPool();
    const venue = await getPrimaryVenue(pool);
    const { searchParams } = new URL(req.url);

    const rawDate = searchParams.get("date") ?? getVenueLocalDateStr(getServerNow(), venue.timezone);
    const date = localDateSchema.parse(rawDate);
    const view = searchParams.get("view") === "week" ? "week" : "day";
    const status = searchParams.get("status") ?? "ALL";
    const search = searchParams.get("search") ?? undefined;
    const rawCourtId = searchParams.get("courtId");
    const courtId = rawCourtId ? uuidSchema.parse(rawCourtId) : undefined;

    const data = await getAdminBookingsView(pool, {
      date,
      view,
      status,
      search,
      courtId,
      venueOverride: venue,
    });
    return jsonNoStore(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);
    const body = await req.json();
    const parsed = createManualBookingSchema.parse(body);
    const result = await createManualBooking(getPool(), admin, parsed);
    scheduleOutboxFlush();
    return jsonNoStore(result, { status: 201 });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
