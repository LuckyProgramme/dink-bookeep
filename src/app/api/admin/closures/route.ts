import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { createSpecialClosureAdmin, listClosuresAdmin } from "@/lib/booking/config-service";
import { createClosureSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const closures = await listClosuresAdmin(getPool());
    return jsonNoStore({ closures });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);
    const body = await req.json();
    const parsed = createClosureSchema.parse(body);
    const result = await createSpecialClosureAdmin(getPool(), admin, parsed);
    return jsonNoStore(result, { status: 201 });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
