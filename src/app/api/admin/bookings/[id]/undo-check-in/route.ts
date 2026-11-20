import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { undoCheckInBooking } from "@/lib/booking/admin-service";
import { adminUndoCheckInSchema, uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminSession(req);
    const { id } = await context.params;
    const bookingId = uuidSchema.parse(id);
    const body = await req.json();
    const { rowVersion, reason } = adminUndoCheckInSchema.parse(body);
    const booking = await undoCheckInBooking(getPool(), admin, bookingId, rowVersion, reason);
    return jsonNoStore({ booking });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
