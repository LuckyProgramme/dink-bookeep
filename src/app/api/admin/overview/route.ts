import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { getAdminOverview } from "@/lib/booking/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const data = await getAdminOverview(getPool());
    return jsonNoStore(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
