import type { NextRequest } from "next/server";
import { PRD_DEFAULTS, getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { enforceRateLimit } from "@/lib/rate-limit";
import {
  buildAdminCookieOptions,
  extractRequestAuthMeta,
  loginAdmin,
} from "@/lib/auth/admin";
import { adminLoginSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const env = getEnv();
    const pool = getPool();
    await enforceRateLimit(req, {
      scope: "admin-login",
      limitPerMinute: env.rateLimitAdminLoginPerMin,
      pool,
    });

    const body = await req.json();
    const { email, password } = adminLoginSchema.parse(body);

    const { sessionToken, csrfToken, expiresAt, admin } = await loginAdmin(
      pool,
      email,
      password,
      extractRequestAuthMeta(req),
    );

    const res = jsonNoStore({
      admin,
      csrfToken,
      expiresAtIso: expiresAt.toISOString(),
    });
    res.cookies.set(
      PRD_DEFAULTS.adminSessionCookieName,
      sessionToken,
      buildAdminCookieOptions(expiresAt, true),
    );
    res.cookies.set(
      PRD_DEFAULTS.adminCsrfCookieName,
      csrfToken,
      buildAdminCookieOptions(expiresAt, false),
    );
    return res;
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
