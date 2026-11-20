import type { NextRequest } from "next/server";
import { PRD_DEFAULTS } from "@/lib/config";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import {
  requireAdminSession,
  revokeAdminSessionByToken,
} from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    await requireAdminSession(req);
    const token = req.cookies.get(PRD_DEFAULTS.adminSessionCookieName)?.value;
    if (token) {
      await revokeAdminSessionByToken(getPool(), token);
    }

    const res = jsonNoStore({ ok: true });
    res.cookies.set(PRD_DEFAULTS.adminSessionCookieName, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    res.cookies.set(PRD_DEFAULTS.adminCsrfCookieName, "", {
      httpOnly: false,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return res;
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
