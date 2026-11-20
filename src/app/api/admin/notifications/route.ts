import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { listNotifications } from "@/lib/booking/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") ?? "ALL";
    const notifications = await listNotifications(getPool(), status);
    return jsonNoStore({ notifications });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
