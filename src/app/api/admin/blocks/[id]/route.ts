import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { releaseCourtBlockAdmin } from "@/lib/booking/config-service";
import { uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminSession(req);
    const { id } = await context.params;
    const blockId = uuidSchema.parse(id);
    await releaseCourtBlockAdmin(getPool(), admin, blockId);
    return jsonNoStore({ ok: true });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
