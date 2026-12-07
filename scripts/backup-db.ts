import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config();

function resolveDockerBin(): string {
  const winDocker = "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
  if (fs.existsSync(winDocker)) {
    return winDocker;
  }
  return "docker";
}

function hasLocalPgDump(): boolean {
  try {
    execFileSync("pg_dump", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function deriveBackupKey(hexKey: string): Buffer {
  const clean = hexKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return Buffer.from(clean, "hex");
  }
  return crypto.createHash("sha256").update(clean, "utf8").digest();
}

export function createEncryptedBackup(opts?: {
  databaseName?: string;
  outDir?: string;
  fileName?: string;
  remote?: boolean;
  databaseUrl?: string;
}): {
  filePath: string;
  checksumPath: string;
  sha256: string;
  plaintextBytes: number;
  encryptedBytes: number;
  durationMs: number;
} {
  const start = Date.now();
  const isRemote = Boolean(opts?.remote || opts?.databaseUrl);
  const container = process.env.DOCKER_POSTGRES_CONTAINER ?? "dinkvision-postgres";
  const pgUser = process.env.POSTGRES_ADMIN_USER ?? "dinkvision";
  const dbName = opts?.databaseName ?? "dinkvision_dev";

  const rawEnvKey = process.env.BACKUP_ENCRYPTION_KEY?.trim() ?? "";
  if (isRemote && (!rawEnvKey || rawEnvKey.startsWith("REPLACE_WITH_"))) {
    throw new Error(
      "BACKUP_ENCRYPTION_KEY must be set in your environment or .env.local for remote Supabase backups.",
    );
  }
  const encKeyHex =
    rawEnvKey || "9a7c5e3b1d0f8a6c4e2b0d9f7a5c3e1b8d6f4a2c0e9b7d5f3a1c8e6b4d2f0a9c";

  const outDir = path.resolve(process.cwd(), opts?.outDir ?? "backups");
  fs.mkdirSync(outDir, { recursive: true });

  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const defaultPrefix = isRemote ? "dinkvision_supabase" : `dinkvision_${dbName}`;
  const baseName = opts?.fileName ?? `${defaultPrefix}_${ts}.sql.enc`;
  const filePath = path.join(outDir, baseName);
  const checksumPath = `${filePath}.sha256`;

  let dumpBuffer: Buffer;
  if (isRemote) {
    const targetUrl = (opts?.databaseUrl ?? process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "").trim();
    if (!targetUrl || targetUrl.includes("YOUR_PROJECT_REF") || targetUrl.includes("YOUR_DB_PASSWORD")) {
      throw new Error(
        "DIRECT_URL or DATABASE_URL must be set to a valid Supabase PostgreSQL URL for --remote backups.",
      );
    }

    if (hasLocalPgDump()) {
      dumpBuffer = execFileSync(
        "pg_dump",
        ["--dbname", targetUrl, "--format=plain", "--no-owner", "--no-privileges"],
        {
          maxBuffer: 100 * 1024 * 1024,
          env: { ...process.env, PGSSLMODE: "require" },
        },
      );
    } else {
      const docker = resolveDockerBin();
      dumpBuffer = execFileSync(
        docker,
        [
          "run",
          "--rm",
          "-e",
          "PGSSLMODE=require",
          "postgres:16-alpine",
          "pg_dump",
          "--dbname",
          targetUrl,
          "--format=plain",
          "--no-owner",
          "--no-privileges",
        ],
        { maxBuffer: 100 * 1024 * 1024 },
      );
    }
  } else {
    const docker = resolveDockerBin();
    dumpBuffer = execFileSync(
      docker,
      [
        "exec",
        container,
        "pg_dump",
        "-U",
        pgUser,
        "-d",
        dbName,
        "--format=plain",
        "--no-owner",
        "--no-privileges",
      ],
      { maxBuffer: 100 * 1024 * 1024 },
    );
  }

  const key = deriveBackupKey(encKeyHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encryptedBody = Buffer.concat([cipher.update(dumpBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Format: Magic(8B "DVENC001") + IV(12B) + Tag(16B) + Ciphertext
  const header = Buffer.from("DVENC001", "ascii");
  const finalBuf = Buffer.concat([header, iv, authTag, encryptedBody]);
  fs.writeFileSync(filePath, finalBuf);

  const sha256 = crypto.createHash("sha256").update(finalBuf).digest("hex");
  fs.writeFileSync(checksumPath, `${sha256}  ${path.basename(filePath)}\n`, "utf8");

  return {
    filePath,
    checksumPath,
    sha256,
    plaintextBytes: dumpBuffer.length,
    encryptedBytes: finalBuf.length,
    durationMs: Date.now() - start,
  };
}

const isEntrypoint =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith("backup-db");

if (isEntrypoint) {
  const args = process.argv.slice(2);
  const dbIdx = args.indexOf("--db");
  const databaseName = dbIdx !== -1 && args[dbIdx + 1] ? args[dbIdx + 1] : undefined;
  const urlIdx = args.indexOf("--database-url");
  const databaseUrl = urlIdx !== -1 && args[urlIdx + 1] ? args[urlIdx + 1] : undefined;
  const remote = args.includes("--remote") || Boolean(databaseUrl);
  const result = createEncryptedBackup({ databaseName, remote, databaseUrl });
  console.log(
    `[backup] Encrypted backup created: ${result.filePath}\n` +
      `[backup] Plaintext=${result.plaintextBytes}B Encrypted=${result.encryptedBytes}B SHA256=${result.sha256} Duration=${result.durationMs}ms`,
  );
}
