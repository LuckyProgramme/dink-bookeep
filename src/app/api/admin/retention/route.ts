import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import {
  getRetentionStatusSummary,
  runCustomerDataRetention,
} from "@/lib/booking/retention";
import { adminRunRetentionSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const retention = await getRetentionStatusSummary(getPool());
    return jsonNoStore({ retention });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);
    const rawBody = await req.json().catch(() => ({}));
    const { dryRun } = adminRunRetentionSchema.parse(rawBody);

    const pool = getPool();
    const result = await runCustomerDataRetention(pool, {
      dryRun,
      triggerSource: "ADMIN",
      actorId: admin.adminUserId,
      triggeredByLabel: admin.email,
    });
    const retention = await getRetentionStatusSummary(pool);

    return jsonNoStore({ result, retention });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
