import dotenv from "dotenv";
import { hashPassword } from "../src/lib/crypto";
import { createPool } from "../src/lib/db";
import { writeAuditEvent } from "../src/lib/audit";
import { normalizeEmail } from "../src/lib/validation";

dotenv.config({ path: ".env.local" });
dotenv.config();

function parseArg(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return undefined;
}

function assertStrongPassword(password: string) {
  if (password.length < 10) {
    throw new Error("Admin password must be at least 10 characters.");
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error("Admin password must include both letters and digits.");
  }
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const emailRaw = parseArg(args, "--email") ?? process.env.ADMIN_EMAIL;
  const fullName = (parseArg(args, "--name") ?? process.env.ADMIN_NAME ?? "Venue Admin").trim();
  const password = parseArg(args, "--password") ?? process.env.ADMIN_PASSWORD;

  if (!command || !["provision", "reset-password", "deactivate"].includes(command)) {
    console.error(
      "Usage:\n" +
        "  npm run admin:provision -- --email owner@example.com --name \"Venue Owner\" --password \"StrongPass123!\"\n" +
        "  npm run admin:reset-password -- --email owner@example.com --password \"NewStrongPass123!\"\n" +
        "  tsx scripts/admin-cli.ts deactivate --email owner@example.com",
    );
    process.exit(1);
  }

  if (!emailRaw) {
    throw new Error("--email is required.");
  }
  const email = normalizeEmail(emailRaw);

  const databaseUrl =
    process.env.DIRECT_URL ||
    process.env.DATABASE_URL ||
    "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_dev";
  const pool = createPool(databaseUrl, 2);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    if (command === "provision") {
      if (!password) {
        throw new Error("--password is required for provision.");
      }
      assertStrongPassword(password);
      const pwHash = hashPassword(password);
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM admin_users WHERE email = $1`,
        [email],
      );
      if (existing.rows[0]) {
        const id = existing.rows[0].id;
        await client.query(
          `UPDATE admin_users
           SET full_name = $2, password_hash = $3, is_active = true, updated_at = now()
           WHERE id = $1`,
          [id, fullName, pwHash],
        );
        await writeAuditEvent(client, {
          actorType: "SYSTEM",
          actorLabel: "owner-cli",
          entityType: "admin_user",
          entityId: id,
          action: "ADMIN_REPROVISIONED",
          metadata: { fullName },
        });
        console.log(`Updated & activated admin account id=${id}.`);
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO admin_users (email, full_name, password_hash, is_active)
           VALUES ($1, $2, $3, true)
           RETURNING id`,
          [email, fullName, pwHash],
        );
        const id = inserted.rows[0]!.id;
        await writeAuditEvent(client, {
          actorType: "SYSTEM",
          actorLabel: "owner-cli",
          entityType: "admin_user",
          entityId: id,
          action: "ADMIN_PROVISIONED",
          metadata: { fullName },
        });
        console.log(`Provisioned new admin account id=${id}.`);
      }
    } else if (command === "reset-password") {
      if (!password) {
        throw new Error("--password is required for reset-password.");
      }
      assertStrongPassword(password);
      const pwHash = hashPassword(password);
      const res = await client.query<{ id: string }>(
        `UPDATE admin_users
         SET password_hash = $2, is_active = true, updated_at = now()
         WHERE email = $1
         RETURNING id`,
        [email, pwHash],
      );
      if (!res.rows[0]) {
        throw new Error(`No admin account found for that email.`);
      }
      const id = res.rows[0].id;
      await client.query(
        `UPDATE admin_sessions
         SET revoked_at = now()
         WHERE admin_user_id = $1 AND revoked_at IS NULL`,
        [id],
      );
      await writeAuditEvent(client, {
        actorType: "SYSTEM",
        actorLabel: "owner-cli",
        entityType: "admin_user",
        entityId: id,
        action: "ADMIN_PASSWORD_RESET",
      });
      console.log(`Password reset and all active sessions revoked for admin id=${id}.`);
    } else if (command === "deactivate") {
      const res = await client.query<{ id: string }>(
        `UPDATE admin_users
         SET is_active = false, updated_at = now()
         WHERE email = $1
         RETURNING id`,
        [email],
      );
      if (!res.rows[0]) {
        throw new Error("Admin account not found.");
      }
      const id = res.rows[0].id;
      await client.query(
        `UPDATE admin_sessions
         SET revoked_at = now()
         WHERE admin_user_id = $1 AND revoked_at IS NULL`,
        [id],
      );
      await writeAuditEvent(client, {
        actorType: "SYSTEM",
        actorLabel: "owner-cli",
        entityType: "admin_user",
        entityId: id,
        action: "ADMIN_DEACTIVATED",
      });
      console.log(`Deactivated admin account id=${id} and revoked active sessions.`);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Admin CLI failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
