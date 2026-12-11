import crypto from "node:crypto";
import dotenv from "dotenv";
import { DateTime } from "luxon";
import { Pool } from "pg";
import { PRD_DEFAULTS } from "../src/lib/config";
import {
  createGuestBookingRequest,
  requestBookingCancellation,
  uploadBookingReceipt,
} from "../src/lib/booking/service";
import {
  cancelBooking,
  confirmPendingBooking,
  declinePendingBooking,
} from "../src/lib/booking/admin-service";
import { getPublicAvailability } from "../src/lib/booking/availability";
import { sweepAllExpiredPendingBookings } from "../src/lib/booking/expiry";
import { buildAcceptedPrivacyConsent } from "../src/lib/booking/privacy";
import type { AdminSessionContext } from "../src/lib/auth/admin";

const SOAK_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

dotenv.config({ path: ".env.local" });
dotenv.config();

function parseNumArg(argv: string[], name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  if (hit) {
    const val = Number(hit.slice(prefix.length));
    if (Number.isFinite(val) && val > 0) return val;
  }
  return fallback;
}

async function main() {
  const args = process.argv.slice(2);
  const durationSec = parseNumArg(args, "duration-sec", 43200);
  const dbUrl =
    process.env.LOAD_DATABASE_URL ??
    "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_load";

  const pool = new Pool({ connectionString: dbUrl, max: 20 });

  const adminRes = await pool.query<{ id: string; email: string; full_name: string }>(
    `SELECT id, email, full_name FROM admin_users LIMIT 1`,
  );
  const adminRow = adminRes.rows[0];
  if (!adminRow) {
    throw new Error("No admin user in database for soak test.");
  }
  const adminCtx: AdminSessionContext = {
    sessionId: crypto.randomUUID(),
    adminUserId: adminRow.id,
    email: adminRow.email,
    fullName: adminRow.full_name,
    csrfToken: "soak",
    expiresAt: new Date(Date.now() + 86_400_000),
  };

  const courtsRes = await pool.query<{ id: string }>(
    `SELECT id FROM courts WHERE is_active = true ORDER BY sort_order ASC`,
  );
  const courtIds = courtsRes.rows.map((r) => r.id);
  const baseDay = DateTime.now()
    .setZone(PRD_DEFAULTS.timezone)
    .plus({ days: 22 })
    .startOf("day");

  console.log(`[soak-test] Starting soak run for ${durationSec}s against ${dbUrl}`);
  const startMs = Date.now();
  const stopAt = startMs + durationSec * 1000;

  let cycles = 0;
  let reads = 0;
  let creates = 0;
  let confirms = 0;
  let declines = 0;
  let cancels = 0;
  let expiries = 0;
  let unexpectedErrors = 0;

  const rssSamplesMb: number[] = [];
  let lastHeartbeatLogAt = startMs;

  while (Date.now() < stopAt) {
    cycles++;
    const dayStr = baseDay.plus({ days: cycles % 5 }).toISODate()!;
    try {
      await getPublicAvailability(pool, { date: dayStr });
      reads++;

      const courtId = courtIds[cycles % courtIds.length]!;
      const hour = 19 + (cycles % 2);
      const startUtc = baseDay
        .plus({ days: 2 + (cycles % 6) })
        .set({ hour, minute: 0, second: 0, millisecond: 0 })
        .toUTC()
        .toISO()!;

      const created = await createGuestBookingRequest(
        pool,
        {
          courtId,
          slots: [startUtc],
          customerName: `Soak Tester ${cycles}`,
          customerEmail: `soak${cycles}@example.test`,
          customerPhone: "+639175551234",
          privacyConsent: buildAcceptedPrivacyConsent(),
        },
        `soak-${cycles}-${crypto.randomUUID()}`,
      );
      creates++;

      if (cycles % 3 === 0) {
        const cancelRes = await requestBookingCancellation(
          pool,
          created.rawToken,
          "Soak immediate cancel",
        );
        if (cancelRes.cancelledImmediately && cancelRes.statusView.status === "CANCELLED") {
          cancels++;
        }
      } else if (cycles % 3 === 1) {
        await uploadBookingReceipt(pool, created.rawToken, {
          buffer: SOAK_PNG,
          originalFilename: "soak.png",
          paymentReference: `SOAK-${cycles}`,
        });
        const confirmed = await confirmPendingBooking(pool, adminCtx, created.bookingId, 2);
        if (confirmed.status === "CONFIRMED") {
          confirms++;
          await cancelBooking(pool, adminCtx, created.bookingId, 3, "Soak slot release");
          cancels++;
        }
      } else {
        const declined = await declinePendingBooking(
          pool,
          adminCtx,
          created.bookingId,
          1,
          "Soak decline test",
        );
        if (declined.status === "DECLINED") declines++;
      }

      if (cycles % 5 === 0) {
        expiries += await sweepAllExpiredPendingBookings(pool);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("just reserved") && !msg.includes("Conflict")) {
        unexpectedErrors++;
      }
    }

    if (cycles % 10 === 0) {
      const rssMb = Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10;
      rssSamplesMb.push(rssMb);
    }

    if (Date.now() - lastHeartbeatLogAt >= 300_000) {
      lastHeartbeatLogAt = Date.now();
      console.log(
        JSON.stringify({
          phase: "soak-progress",
          elapsedSec: Math.round((lastHeartbeatLogAt - startMs) / 1000),
          durationSec,
          cycles,
          reads,
          creates,
          confirms,
          declines,
          cancels,
          expiries,
          unexpectedErrors,
          rssMb: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
        }),
      );
    }

    await new Promise((r) => setTimeout(r, 150));
  }

  const overlapRes = await pool.query<{ overlaps: string }>(`
    SELECT COUNT(*)::text AS overlaps
    FROM allocations a1
    JOIN allocations a2
      ON a1.court_id = a2.court_id
     AND a1.id < a2.id
     AND a1.is_active = true
     AND a2.is_active = true
     AND a1.interval_range && a2.interval_range
  `);
  const overlaps = Number(overlapRes.rows[0]?.overlaps ?? "0");
  const poolMetrics = {
    totalCount: pool.totalCount,
    idleCount: pool.idleCount,
    waitingCount: pool.waitingCount,
  };
  await pool.end();

  console.log(
    JSON.stringify(
      {
        durationSec,
        cycles,
        reads,
        creates,
        confirms,
        declines,
        cancels,
        expiries,
        unexpectedErrors,
        overlappingActiveAllocations: overlaps,
        rssSamplesMb,
        poolMetrics,
      },
      null,
      2,
    ),
  );

  if (overlaps > 0 || unexpectedErrors > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[soak-test] Fatal error:", err);
  process.exit(1);
});
