import { Pool, type PoolClient, type PoolConfig, type QueryResult, type QueryResultRow } from "pg";
import { getEnv } from "@/lib/config";
import { isPgErrorCode } from "@/lib/errors";

const globalForPg = globalThis as unknown as {
  __dinkvisionPools?: Map<string, Pool>;
};

function getPoolMap(): Map<string, Pool> {
  if (!globalForPg.__dinkvisionPools) {
    globalForPg.__dinkvisionPools = new Map();
  }
  return globalForPg.__dinkvisionPools;
}

export function buildPgPoolConfig(connectionString: string, maxOverride?: number): PoolConfig {
  const env = getEnv();
  let finalUrl = connectionString;
  let ssl: PoolConfig["ssl"] | undefined;

  try {
    const parsed = new URL(connectionString);
    const hostname = parsed.hostname.toLowerCase();
    const isSupabaseHost =
      hostname.endsWith(".supabase.co") || hostname.endsWith(".supabase.com");
    const sslModeParam = parsed.searchParams.get("sslmode")?.toLowerCase() ?? null;

    if (env.pgSsl === "disable" || (env.pgSsl === "auto" && sslModeParam === "disable")) {
      ssl = undefined;
      if (parsed.searchParams.has("sslmode")) {
        parsed.searchParams.delete("sslmode");
        finalUrl = parsed.toString();
      }
    } else if (
      env.pgSsl === "verify-full" ||
      (env.pgSsl === "auto" && (sslModeParam === "verify-full" || sslModeParam === "verify-ca"))
    ) {
      ssl = { rejectUnauthorized: true };
      if (parsed.searchParams.has("sslmode")) {
        parsed.searchParams.delete("sslmode");
        finalUrl = parsed.toString();
      }
    } else if (
      env.pgSsl === "require" ||
      isSupabaseHost ||
      sslModeParam === "require" ||
      sslModeParam === "prefer" ||
      sslModeParam === "no-verify"
    ) {
      ssl = { rejectUnauthorized: false };
      if (parsed.searchParams.has("sslmode")) {
        parsed.searchParams.delete("sslmode");
        finalUrl = parsed.toString();
      }
    }
  } catch {
    if (env.pgSsl === "verify-full") {
      ssl = { rejectUnauthorized: true };
    } else if (env.pgSsl === "require") {
      ssl = { rejectUnauthorized: false };
    }
  }

  const max = maxOverride ?? env.pgPoolMax;
  const idleTimeoutMillis = process.env.VERCEL === "1" ? 10_000 : 30_000;

  return {
    connectionString: finalUrl,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis: 10_000,
    application_name: "dinkvision-booking",
    ...(ssl !== undefined ? { ssl } : {}),
  };
}

export function createPool(connectionString: string, max?: number): Pool {
  return new Pool(buildPgPoolConfig(connectionString, max));
}

export function getPool(connectionString = getEnv().databaseUrl): Pool {
  const env = getEnv();
  const key = `${connectionString}|${env.pgSsl}|${env.pgPoolMax}|${process.env.VERCEL ?? ""}`;
  const map = getPoolMap();
  const existing = map.get(key);
  if (existing) {
    return existing;
  }
  const pool = createPool(connectionString);
  map.set(key, pool);
  return pool;
}

export async function closeAllPools(): Promise<void> {
  const map = getPoolMap();
  for (const pool of map.values()) {
    await pool.end();
  }
  map.clear();
}

export type DbQueryable = Pick<PoolClient, "query">;

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  pool: Pool = getPool(),
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback errors if connection died
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Serializes all court-affecting mutations in deterministic ascending UUID order
 * to prevent cross-court deadlocks during reschedules or multi-court closures.
 */
export async function lockCourts(client: PoolClient, courtIds: string[]): Promise<string[]> {
  const uniqueSorted = Array.from(new Set(courtIds.filter(Boolean))).sort((a, b) =>
    a.localeCompare(b),
  );
  if (uniqueSorted.length === 0) {
    return [];
  }
  const res = await client.query<{ id: string }>(
    `SELECT id
     FROM courts
     WHERE id = ANY($1::uuid[])
     ORDER BY id ASC
     FOR UPDATE`,
    [uniqueSorted],
  );
  return res.rows.map((r) => r.id);
}

export async function queryOne<T extends QueryResultRow>(
  db: DbQueryable,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const res: QueryResult<T> = await db.query<T>(sql, params);
  return res.rows[0] ?? null;
}

export function isExclusionViolation(err: unknown): boolean {
  return isPgErrorCode(err, "23P01");
}

export function isUniqueViolation(err: unknown): boolean {
  return isPgErrorCode(err, "23505");
}
