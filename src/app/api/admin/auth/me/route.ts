import type { NextRequest } from "next/server";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireAdminSession(req, { requireCsrf: false });
    return jsonNoStore({
      admin: {
        id: session.adminUserId,
        email: session.email,
        fullName: session.fullName,
      },
      csrfToken: session.csrfToken,
      expiresAtIso: session.expiresAt.toISOString(),
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
