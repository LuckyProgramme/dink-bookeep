import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { updateCourtAdmin } from "@/lib/booking/config-service";
import { updateCourtSchema, uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminSession(req);
    const { id } = await context.params;
    const courtId = uuidSchema.parse(id);
    const body = await req.json();
    const parsed = updateCourtSchema.parse(body);
    await updateCourtAdmin(getPool(), admin, courtId, parsed);
    return jsonNoStore({ ok: true });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
