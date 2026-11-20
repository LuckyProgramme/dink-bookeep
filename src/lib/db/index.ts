import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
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

export function createPool(connectionString: string, max = 25): Pool {
  return new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "dinkvision-booking",
  });
}

export function getPool(connectionString = getEnv().databaseUrl): Pool {
  const map = getPoolMap();
  const existing = map.get(connectionString);
  if (existing) {
    return existing;
  }
  const pool = createPool(connectionString);
  map.set(connectionString, pool);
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
