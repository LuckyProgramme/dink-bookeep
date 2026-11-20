import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { getVenueSettingsAdmin, updateVenueSettingsAdmin } from "@/lib/booking/config-service";
import { updateVenueSettingsSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const data = await getVenueSettingsAdmin(getPool());
    return jsonNoStore(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);
    const body = await req.json();
    const parsed = updateVenueSettingsSchema.parse(body);
    const venue = await updateVenueSettingsAdmin(getPool(), admin, parsed);
    return jsonNoStore({ venue });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
