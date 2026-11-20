import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { listAuditEvents } from "@/lib/booking/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const { searchParams } = new URL(req.url);
    const limit = Number(searchParams.get("limit") ?? "100");
    const events = await listAuditEvents(getPool(), Number.isFinite(limit) ? limit : 100);
    return jsonNoStore({ events });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
