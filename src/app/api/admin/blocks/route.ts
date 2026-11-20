import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { createCourtBlockAdmin, listCourtBlocksAdmin } from "@/lib/booking/config-service";
import { createBlockSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const blocks = await listCourtBlocksAdmin(getPool());
    return jsonNoStore({ blocks });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);
    const body = await req.json();
    const parsed = createBlockSchema.parse(body);
    const result = await createCourtBlockAdmin(getPool(), admin, parsed);
    return jsonNoStore(result, { status: 201 });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
