import { cookies, headers } from "next/headers";
import type { NextRequest } from "next/server";
import type { Pool } from "pg";
import { PRD_DEFAULTS, getEnv } from "@/lib/config";
import { generateOpaqueToken, sha256Hex, verifyPassword } from "@/lib/crypto";
import { getPool } from "@/lib/db";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { writeAuditEvent } from "@/lib/audit";
import { getClientIpHash } from "@/lib/rate-limit";

export interface AdminSessionContext {
  sessionId: string;
  adminUserId: string;
  email: string;
  fullName: string;
  csrfToken: string;
  expiresAt: Date;
}

export async function loginAdmin(
  pool: Pool,
  email: string,
  password: string,
  meta: { userAgent?: string | null; ipHash?: string | null },
): Promise<{
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
  admin: { id: string; email: string; fullName: string };
}> {
  const userRes = await pool.query<{
    id: string;
    email: string;
    full_name: string;
    password_hash: string;
    is_active: boolean;
  }>(
    `SELECT id, email, full_name, password_hash, is_active
     FROM admin_users
     WHERE email = $1`,
    [email.trim().toLowerCase()],
  );

  const user = userRes.rows[0];
  // Always run scrypt check against a dummy hash if user missing to prevent timing user-enumeration
  if (!user) {
    verifyPassword(
      password,
      "scrypt$00000000000000000000000000000000$" + "0".repeat(128),
    );
    throw new UnauthorizedError("Invalid email or password.", "INVALID_CREDENTIALS");
  }

  if (!user.is_active || !verifyPassword(password, user.password_hash)) {
    throw new UnauthorizedError("Invalid email or password.", "INVALID_CREDENTIALS");
  }

  const sessionToken = generateOpaqueToken(32);
  const csrfToken = generateOpaqueToken(24);
  const tokenHash = sha256Hex(sessionToken);
  const ttlHours = getEnv().adminSessionTtlHours;
  const expiresAt = new Date(Date.now() + ttlHours * 3600_000);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO admin_sessions (
         admin_user_id, session_token_hash, csrf_token, expires_at, user_agent, ip_hash
       ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        user.id,
        tokenHash,
        csrfToken,
        expiresAt,
        meta.userAgent?.slice(0, 200) ?? null,
        meta.ipHash ?? null,
      ],
    );
    await client.query(`UPDATE admin_users SET last_login_at = now() WHERE id = $1`, [user.id]);
    await writeAuditEvent(client, {
      actorType: "ADMIN",
      actorId: user.id,
      actorLabel: user.email,
      entityType: "admin_session",
      entityId: user.id,
      action: "ADMIN_LOGIN_SUCCESS",
    });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return {
    sessionToken,
    csrfToken,
    expiresAt,
    admin: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
    },
  };
}

export async function revokeAdminSessionByToken(
  pool: Pool,
  sessionToken: string,
): Promise<void> {
  const tokenHash = sha256Hex(sessionToken);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const res = await client.query<{ id: string; admin_user_id: string }>(
      `UPDATE admin_sessions
       SET revoked_at = now()
       WHERE session_token_hash = $1 AND revoked_at IS NULL
       RETURNING id, admin_user_id`,
      [tokenHash],
    );
    if (res.rows[0]) {
      await writeAuditEvent(client, {
        actorType: "ADMIN",
        actorId: res.rows[0].admin_user_id,
        actorLabel: "admin",
        entityType: "admin_session",
        entityId: res.rows[0].id,
        action: "ADMIN_LOGOUT",
      });
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function resolveAdminSession(
  sessionToken: string | undefined,
  pool: Pool = getPool(),
): Promise<AdminSessionContext | null> {
  if (!sessionToken || sessionToken.length < 16) {
    return null;
  }
  const tokenHash = sha256Hex(sessionToken);
  const idleMinutes = getEnv().adminIdleTimeoutMinutes;

  const res = await pool.query<{
    session_id: string;
    admin_user_id: string;
    email: string;
    full_name: string;
    csrf_token: string;
    expires_at: Date;
    last_seen_at: Date;
    is_active: boolean;
  }>(
    `SELECT
       s.id AS session_id,
       s.admin_user_id,
       u.email,
       u.full_name,
       s.csrf_token,
       s.expires_at,
       s.last_seen_at,
       u.is_active
     FROM admin_sessions s
     JOIN admin_users u ON u.id = s.admin_user_id
     WHERE s.session_token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > now()`,
    [tokenHash],
  );

  const row = res.rows[0];
  if (!row || !row.is_active) {
    return null;
  }

  const idleCutoff = Date.now() - idleMinutes * 60_000;
  if (row.last_seen_at.getTime() < idleCutoff) {
    await pool.query(
      `UPDATE admin_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
      [row.session_id],
    );
    return null;
  }

  // Throttle last_seen_at writes to at most once per 60s
  if (Date.now() - row.last_seen_at.getTime() > 60_000) {
    await pool.query(`UPDATE admin_sessions SET last_seen_at = now() WHERE id = $1`, [
      row.session_id,
    ]);
  }

  return {
    sessionId: row.session_id,
    adminUserId: row.admin_user_id,
    email: row.email,
    fullName: row.full_name,
    csrfToken: row.csrf_token,
    expiresAt: row.expires_at,
  };
}

export async function getServerAdminSession(
  pool: Pool = getPool(),
): Promise<AdminSessionContext | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PRD_DEFAULTS.adminSessionCookieName)?.value;
  // Touch headers() so Next.js always marks caller dynamic
  await headers();
  return resolveAdminSession(token, pool);
}

function assertSameOriginIfPresent(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin) {
    return;
  }
  const host = req.headers.get("host");
  const appBase = new URL(getEnv().appBaseUrl);
  try {
    const parsedOrigin = new URL(origin);
    const originHostMatches = host ? parsedOrigin.host === host : false;
    const baseHostMatches = parsedOrigin.host === appBase.host;
    if (!originHostMatches && !baseHostMatches) {
      throw new ForbiddenError("Cross-origin mutation rejected.", "CSRF_ORIGIN_MISMATCH");
    }
  } catch (err) {
    if (err instanceof ForbiddenError) throw err;
    throw new ForbiddenError("Invalid origin header.", "CSRF_ORIGIN_MISMATCH");
  }
}

export async function requireAdminSession(
  req: NextRequest,
  opts: { requireCsrf?: boolean; pool?: Pool } = {},
): Promise<AdminSessionContext> {
  const pool = opts.pool ?? getPool();
  const token = req.cookies.get(PRD_DEFAULTS.adminSessionCookieName)?.value;
  const session = await resolveAdminSession(token, pool);

  if (!session) {
    throw new UnauthorizedError("Admin session expired or missing. Please sign in.", "SESSION_EXPIRED");
  }

  const method = req.method.toUpperCase();
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(method);
  if (isMutation && opts.requireCsrf !== false) {
    assertSameOriginIfPresent(req);
    const headerCsrf = req.headers.get("x-csrf-token");
    const cookieCsrf = req.cookies.get(PRD_DEFAULTS.adminCsrfCookieName)?.value;
    if (
      !headerCsrf ||
      !cookieCsrf ||
      headerCsrf !== session.csrfToken ||
      cookieCsrf !== session.csrfToken
    ) {
      throw new ForbiddenError("Invalid or missing CSRF token.", "CSRF_INVALID");
    }
  }

  return session;
}

export function buildAdminCookieOptions(expiresAt: Date, httpOnly: boolean) {
  const isProdHttps = getEnv().appBaseUrl.startsWith("https://");
  return {
    httpOnly,
    sameSite: "lax" as const,
    secure: isProdHttps,
    path: "/",
    expires: expiresAt,
  };
}

export function extractRequestAuthMeta(req: NextRequest) {
  return {
    userAgent: req.headers.get("user-agent"),
    ipHash: getClientIpHash(req),
  };
}
