import crypto from "node:crypto";
import dotenv from "dotenv";
import { buildAcceptedPrivacyConsent } from "../src/lib/booking/privacy";
import { DateTime } from "luxon";
import { Pool } from "pg";
import { PRD_DEFAULTS } from "../src/lib/config";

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

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx]! * 10) / 10;
}

async function main() {
  const args = process.argv.slice(2);
  const clients = parseNumArg(args, "clients", 50);
  const durationSec = parseNumArg(args, "duration-sec", 1800);
  const baseUrl = (process.env.LOAD_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
  const dbUrl =
    process.env.LOAD_DATABASE_URL ??
    "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_load";

  const pool = new Pool({ connectionString: dbUrl });

  const courtsRes = await pool.query<{ id: string }>(
    `SELECT id FROM courts WHERE is_active = true ORDER BY sort_order ASC`,
  );
  const courtIds = courtsRes.rows.map((r) => r.id);
  if (courtIds.length === 0) {
    throw new Error("No active courts found in LOAD_DATABASE_URL. Run npm run db:seed:load first.");
  }

  // Sign in as admin to run mixed admin confirms/reads alongside guest reads/writes
  const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.99.0.1" },
    body: JSON.stringify({
      email: "admin@dinkvision.local",
      password: process.env.LOAD_ADMIN_PASSWORD ?? "DinkAdmin!2026",
    }),
  });
  if (!loginRes.ok) {
    throw new Error(`Admin login failed (${loginRes.status}). Ensure server points to LOAD_DATABASE_URL.`);
  }
  const setCookies = loginRes.headers.getSetCookie?.() ?? [];
  const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  const loginData = (await loginRes.json()) as { csrfToken: string };

  const readLatencies: number[] = [];
  const writeLatencies: number[] = [];
  let totalRequests = 0;
  let unexpected5xx = 0;
  let expected409 = 0;
  let createdBookings = 0;

  const tomorrowManila = DateTime.now()
    .setZone(PRD_DEFAULTS.timezone)
    .plus({ days: 2 })
    .startOf("day");

  console.log(
    `[load-test] Starting ${clients} concurrent virtual clients for ${durationSec}s against ${baseUrl}`,
  );
  const stopAt = Date.now() + durationSec * 1000;
  const startedAt = Date.now();
  let lastProgressAt = startedAt;
  const progressTimer = setInterval(() => {
    const now = Date.now();
    if (now - lastProgressAt >= 55_000) {
      lastProgressAt = now;
      console.log(
        JSON.stringify({
          phase: "load-progress",
          elapsedSec: Math.round((now - startedAt) / 1000),
          durationSec,
          totalRequests,
          createdBookings,
          expected409Conflicts: expected409,
          unexpected5xx,
        }),
      );
    }
  }, 60_000);

  const runWorker = async (workerId: number) => {
    const clientIp = `10.10.${Math.floor(workerId / 250)}.${(workerId % 250) + 1}`;
    let iter = 0;

    while (Date.now() < stopAt) {
      iter++;
      const roll = iter % 10;

      try {
        if (roll < 7) {
          // 70% public availability reads across dates 1..10
          const dayOffset = (iter + workerId) % 10;
          const dateStr = tomorrowManila.plus({ days: dayOffset }).toISODate()!;
          const t0 = performance.now();
          const res = await fetch(
            `${baseUrl}/api/public/availability?date=${dateStr}`,
            { headers: { "X-Forwarded-For": clientIp } },
          );
          const dt = performance.now() - t0;
          readLatencies.push(dt);
          totalRequests++;
          if (res.status >= 500) unexpected5xx++;
        } else if (roll < 9) {
          // 20% guest booking write attempts (evenings 18:00-21:00 on future days)
          const dayOffset = 1 + ((iter + workerId) % 20);
          const hour = 18 + ((iter + workerId) % 4);
          const courtId = courtIds[(iter + workerId) % courtIds.length]!;
          const startUtc = tomorrowManila
            .plus({ days: dayOffset })
            .set({ hour, minute: 0, second: 0, millisecond: 0 })
            .toUTC()
            .toISO()!;

          const t0 = performance.now();
          const res = await fetch(`${baseUrl}/api/public/bookings`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": `load-${workerId}-${iter}-${crypto.randomUUID()}`,
              "X-Forwarded-For": clientIp,
            },
            body: JSON.stringify({
              courtId,
              slots: [startUtc],
              customerName: `Load Player ${workerId}`,
              customerEmail: `load${workerId}@example.test`,
              customerPhone: `+63917${String(1000000 + workerId).slice(0, 7)}`,
              privacyConsent: buildAcceptedPrivacyConsent(),
            }),
          });
          const dt = performance.now() - t0;
          writeLatencies.push(dt);
          totalRequests++;
          if (res.status === 201) createdBookings++;
          else if (res.status === 409) expected409++;
          else if (res.status >= 500) unexpected5xx++;
        } else {
          // 10% admin calendar read
          const dateStr = tomorrowManila.toISODate()!;
          const t0 = performance.now();
          const res = await fetch(`${baseUrl}/api/admin/bookings?date=${dateStr}&view=day`, {
            headers: {
              Cookie: cookieHeader,
              "X-CSRF-Token": loginData.csrfToken,
              "X-Forwarded-For": clientIp,
            },
          });
          const dt = performance.now() - t0;
          readLatencies.push(dt);
          totalRequests++;
          if (res.status >= 500) unexpected5xx++;
        }
      } catch {
        totalRequests++;
        unexpected5xx++;
      }

      await new Promise((r) => setTimeout(r, 80));
    }
  };

  await Promise.all(Array.from({ length: clients }, (_, i) => runWorker(i + 1)));
  clearInterval(progressTimer);

  // Verify database correctness invariant: zero overlapping active allocations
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
  await pool.end();

  readLatencies.sort((a, b) => a - b);
  writeLatencies.sort((a, b) => a - b);

  const errorRatePct = totalRequests > 0 ? (unexpected5xx / totalRequests) * 100 : 0;

  console.log(
    JSON.stringify(
      {
        clients,
        durationSec,
        totalRequests,
        createdBookings,
        expected409Conflicts: expected409,
        unexpected5xx,
        errorRatePct: Number(errorRatePct.toFixed(3)),
        readP50Ms: percentile(readLatencies, 50),
        readP95Ms: percentile(readLatencies, 95),
        writeP50Ms: percentile(writeLatencies, 50),
        writeP95Ms: percentile(writeLatencies, 95),
        overlappingActiveAllocations: overlaps,
      },
      null,
      2,
    ),
  );

  if (overlaps > 0 || errorRatePct >= 0.1) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[load-test] Fatal error:", err);
  process.exit(1);
});
