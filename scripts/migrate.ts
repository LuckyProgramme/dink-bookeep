import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createPool } from "../src/lib/db";

dotenv.config({ path: ".env.local" });
dotenv.config();

export async function runMigrations(databaseUrl: string): Promise<string[]> {
  const pool = createPool(databaseUrl, 2);
  const migrationsDir = path.resolve(process.cwd(), "supabase/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const applied: string[] = [];
  const client = await pool.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const existing = await client.query<{ version: string }>(
      `SELECT version FROM schema_migrations`,
    );
    const done = new Set(existing.rows.map((r) => r.version));

    for (const file of files) {
      if (done.has(file)) {
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO schema_migrations (version) VALUES ($1)`,
          [file],
        );
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    client.release();
    await pool.end();
  }

  return applied;
}

function resolveTargetUrl(argv: string[]): { label: string; url: string } {
  const idx = argv.indexOf("--database-url");
  if (idx !== -1 && argv[idx + 1]) {
    return { label: "custom", url: argv[idx + 1]! };
  }
  if (argv.includes("--test")) {
    return {
      label: "test",
      url:
        process.env.TEST_DATABASE_URL ??
        "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_test",
    };
  }
  if (argv.includes("--load")) {
    return {
      label: "load",
      url:
        process.env.LOAD_DATABASE_URL ??
        "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_load",
    };
  }
  if (argv.includes("--restore")) {
    return {
      label: "restore-test",
      url:
        process.env.RESTORE_TEST_DATABASE_URL ??
        "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_restore_test",
    };
  }
  return {
    label: process.env.DIRECT_URL ? "direct" : "dev",
    url:
      process.env.DIRECT_URL ||
      process.env.DATABASE_URL ||
      "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_dev",
  };
}

const isEntrypoint =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith("migrate");

if (isEntrypoint) {
  const target = resolveTargetUrl(process.argv.slice(2));
  runMigrations(target.url)
    .then((applied) => {
      if (applied.length === 0) {
        console.log(`[migrate:${target.label}] Up to date (0 pending migrations).`);
      } else {
        console.log(`[migrate:${target.label}] Applied migrations: ${applied.join(", ")}`);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error(`[migrate:${target.label}] Migration failed:`, err);
      process.exit(1);
    });
}
