import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { retryNotification } from "@/lib/booking/admin-service";
import { scheduleOutboxFlush } from "@/lib/email/flush";
import { uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminSession(req);
    const { id } = await context.params;
    const notifId = uuidSchema.parse(id);
    const result = await retryNotification(getPool(), admin, notifId);
    scheduleOutboxFlush();
    return jsonNoStore(result);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
