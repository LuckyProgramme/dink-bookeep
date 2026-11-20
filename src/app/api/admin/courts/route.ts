import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { createCourtAdmin, listCourtsAdmin } from "@/lib/booking/config-service";
import { createCourtSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const courts = await listCourtsAdmin(getPool());
    return jsonNoStore({ courts });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);
    const body = await req.json();
    const parsed = createCourtSchema.parse(body);
    const courtId = await createCourtAdmin(getPool(), admin, parsed);
    return jsonNoStore({ id: courtId }, { status: 201 });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
