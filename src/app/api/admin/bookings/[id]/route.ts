import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { getAdminBookingDetail } from "@/lib/booking/admin-service";
import { uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const { id } = await context.params;
    const bookingId = uuidSchema.parse(id);
    const detail = await getAdminBookingDetail(getPool(), bookingId);
    return jsonNoStore(detail);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
