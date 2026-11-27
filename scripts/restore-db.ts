import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { Pool } from "pg";
import { verifyPassword } from "../src/lib/crypto";

dotenv.config({ path: ".env.local" });
dotenv.config();

function resolveDockerBin(): string {
  const winDocker = "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
  if (fs.existsSync(winDocker)) {
    return winDocker;
  }
  return "docker";
}

function deriveBackupKey(hexKey: string): Buffer {
  const clean = hexKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return Buffer.from(clean, "hex");
  }
  return crypto.createHash("sha256").update(clean, "utf8").digest();
}

export function findLatestBackupFile(dir = path.resolve(process.cwd(), "backups")): string {
  if (!fs.existsSync(dir)) {
    throw new Error(`Backup directory does not exist: ${dir}`);
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql.enc"))
    .sort((a, b) => b.localeCompare(a));
  if (!files[0]) {
    throw new Error(`No .sql.enc backup files found in ${dir}`);
  }
  return path.join(dir, files[0]);
}

export async function restoreAndVerifyEncryptedBackup(opts?: {
  filePath?: string;
  targetDbName?: string;
  verifyAdminEmail?: string;
  verifyAdminPassword?: string;
}) {
  const start = Date.now();
  const container = process.env.DOCKER_POSTGRES_CONTAINER ?? "dinkvision-postgres";
  const pgUser = process.env.POSTGRES_ADMIN_USER ?? "dinkvision";
  const pgPass = process.env.POSTGRES_ADMIN_PASSWORD ?? "dinkvision_local_dev";
  const targetDb = opts?.targetDbName ?? "dinkvision_restore_test";
  const encKeyHex =
    process.env.BACKUP_ENCRYPTION_KEY ??
    "9a7c5e3b1d0f8a6c4e2b0d9f7a5c3e1b8d6f4a2c0e9b7d5f3a1c8e6b4d2f0a9c";

  const filePath = opts?.filePath ?? findLatestBackupFile();
  const buf = fs.readFileSync(filePath);
  if (buf.subarray(0, 8).toString("ascii") !== "DVENC001") {
    throw new Error("Invalid backup file header.");
  }

  const iv = buf.subarray(8, 20);
  const tag = buf.subarray(20, 36);
  const ciphertext = buf.subarray(36);
  const key = deriveBackupKey(encKeyHex);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plaintextSql = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

  const docker = resolveDockerBin();

  // Terminate connections & recreate clean isolated target database
  execFileSync(docker, [
    "exec",
    container,
    "psql",
    "-U",
    pgUser,
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${targetDb}' AND pid <> pg_backend_pid();`,
  ]);
  execFileSync(docker, [
    "exec",
    container,
    "psql",
    "-U",
    pgUser,
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `DROP DATABASE IF EXISTS ${targetDb};`,
  ]);
  execFileSync(docker, [
    "exec",
    container,
    "psql",
    "-U",
    pgUser,
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `CREATE DATABASE ${targetDb} OWNER ${pgUser};`,
  ]);

  // Restore SQL dump cleanly
  execFileSync(
    docker,
    [
      "exec",
      "-i",
      container,
      "psql",
      "-U",
      pgUser,
      "-d",
      targetDb,
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input: plaintextSql, maxBuffer: 100 * 1024 * 1024 },
  );

  // Verify restored schema, constraints, counts, and admin login capability
  const restoreUrl = `postgresql://${pgUser}:${pgPass}@localhost:54329/${targetDb}`;
  const pool = new Pool({ connectionString: restoreUrl });

  try {
    const countsRes = await pool.query<{
      venues: string;
      courts: string;
      bookings: string;
      booking_receipts: string;
      retention_runs: string;
      allocations: string;
      admin_users: string;
      audit_events: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM venues)::text AS venues,
        (SELECT COUNT(*) FROM courts)::text AS courts,
        (SELECT COUNT(*) FROM bookings)::text AS bookings,
        (SELECT COUNT(*) FROM booking_receipts)::text AS booking_receipts,
        (SELECT COUNT(*) FROM retention_runs)::text AS retention_runs,
        (SELECT COUNT(*) FROM allocations)::text AS allocations,
        (SELECT COUNT(*) FROM admin_users)::text AS admin_users,
        (SELECT COUNT(*) FROM audit_events)::text AS audit_events
    `);

    const constraintRes = await pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_constraint WHERE conname = 'no_overlapping_active_allocations'
       ) AS exists`,
    );
    const triggerRes = await pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_events_immutable'
       ) AS exists`,
    );

    if (!constraintRes.rows[0]?.exists) {
      throw new Error("Restored database is missing exclusion constraint no_overlapping_active_allocations");
    }
    if (!triggerRes.rows[0]?.exists) {
      throw new Error("Restored database is missing append-only trigger trg_audit_events_immutable");
    }

    let adminAuthVerified = false;
    if (opts?.verifyAdminEmail && opts?.verifyAdminPassword) {
      const adminRes = await pool.query<{ password_hash: string; is_active: boolean }>(
        `SELECT password_hash, is_active FROM admin_users WHERE email = $1`,
        [opts.verifyAdminEmail.toLowerCase()],
      );
      const row = adminRes.rows[0];
      if (!row || !row.is_active || !verifyPassword(opts.verifyAdminPassword, row.password_hash)) {
        throw new Error("Restored admin user failed password verification.");
      }
      adminAuthVerified = true;
    }

    const row = countsRes.rows[0]!;
    return {
      filePath,
      targetDb,
      counts: {
        venues: Number(row.venues),
        courts: Number(row.courts),
        bookings: Number(row.bookings),
        bookingReceipts: Number(row.booking_receipts),
        retentionRuns: Number(row.retention_runs),
        allocations: Number(row.allocations),
        adminUsers: Number(row.admin_users),
        auditEvents: Number(row.audit_events),
      },
      exclusionConstraintPresent: true,
      auditTriggerPresent: true,
      adminAuthVerified,
      durationMs: Date.now() - start,
    };
  } finally {
    await pool.end();
  }
}

const isEntrypoint =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith("restore-db");

if (isEntrypoint) {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf("--file");
  const filePath = fileIdx !== -1 && args[fileIdx + 1] ? args[fileIdx + 1] : undefined;
  restoreAndVerifyEncryptedBackup({
    filePath,
    verifyAdminEmail: "admin@dinkvision.local",
    verifyAdminPassword: process.env.VERIFY_ADMIN_PASSWORD ?? "DinkAdmin!2026",
  })
    .then((res) => {
      console.log(
        `[restore] Restored ${res.filePath} -> ${res.targetDb} in ${res.durationMs}ms\n` +
          `[restore] Counts: ${JSON.stringify(res.counts)}\n` +
          `[restore] ExclusionConstraint=${res.exclusionConstraintPresent} AuditTrigger=${res.auditTriggerPresent} AdminAuthVerified=${res.adminAuthVerified}`,
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error("[restore] Failed:", err);
      process.exit(1);
    });
}
