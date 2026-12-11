import { DateTime } from "luxon";
import dotenv from "dotenv";
import { Pool } from "pg";
import { PRD_DEFAULTS } from "../src/lib/config";
import { hashPassword } from "../src/lib/crypto";

dotenv.config({ path: ".env.local" });
dotenv.config();

/**
 * Seeds the PRD Section 9 load-test fixture into LOAD_DATABASE_URL:
 * - 10 active courts
 * - 90 days of schedule data (past 80 days historical + next 10 days active)
 * - >= 10,000 bookings
 */
async function seedLoadFixture() {
  const databaseUrl =
    process.env.LOAD_DATABASE_URL ??
    "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_load";
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    console.log("[seed:load] Preparing 10-court / 90-day / 10,000-booking fixture...");
    await client.query("BEGIN");

    await client.query(`
      TRUNCATE TABLE
        notification_attempts,
        notification_outbox,
        idempotency_keys,
        booking_private_tokens,
        allocations,
        bookings,
        court_blocks,
        special_closures,
        court_weekly_hours,
        courts,
        venue_policy_snapshots,
        venues,
        admin_sessions,
        admin_users,
        rate_limit_buckets,
        worker_heartbeats
      RESTART IDENTITY CASCADE
    `);

    const adminRes = await client.query<{ id: string }>(
      `INSERT INTO admin_users (email, full_name, password_hash, is_active)
       VALUES ($1, $2, $3, true)
       RETURNING id`,
      ["admin@dinkvision.local", "Load Test Admin", hashPassword("DinkAdmin!2026")],
    );
    const adminId = adminRes.rows[0]!.id;

    const venueRes = await client.query<{ id: string }>(
      `INSERT INTO venues (
         slug, name, timezone, slot_interval_minutes, min_duration_minutes,
         max_duration_minutes, booking_window_days, min_notice_minutes,
         hold_duration_minutes, retention_days, policy_version
       ) VALUES ($1, $2, $3, 60, 60, 120, 30, 60, 30, 90, 1)
       RETURNING id`,
      [PRD_DEFAULTS.venueSlug, PRD_DEFAULTS.venueName, PRD_DEFAULTS.timezone],
    );
    const venueId = venueRes.rows[0]!.id;

    const courtIds: string[] = [];
    for (let c = 1; c <= 10; c++) {
      const name = `Court ${String(c).padStart(2, "0")}`;
      const courtRes = await client.query<{ id: string }>(
        `INSERT INTO courts (venue_id, name, surface_label, image_url, hourly_rate_php, is_active, sort_order)
         VALUES ($1, $2, 'Indoor court', $3, $4, true, $5)
         RETURNING id`,
        [
          venueId,
          name,
          `/brand/court-0${((c - 1) % 3) + 1}.jpg`,
          PRD_DEFAULTS.defaultHourlyRatePhp,
          c,
        ],
      );
      const courtId = courtRes.rows[0]!.id;
      courtIds.push(courtId);
      for (let dow = 0; dow <= 6; dow++) {
        await client.query(
          `INSERT INTO court_weekly_hours (court_id, day_of_week, is_open, open_time, close_time)
           VALUES ($1, $2, true, '06:00:00', '22:00:00')`,
          [courtId, dow],
        );
      }
    }

    // 10 courts * 90 days * 12 slots/day = 10,800 bookings (historical + active upcoming)
    const startDay = DateTime.now()
      .setZone(PRD_DEFAULTS.timezone)
      .startOf("day")
      .minus({ days: 85 });

    const values: unknown[] = [];
    const placeholders: string[] = [];
    const activeAllocRows: Array<{
      courtId: string;
      startsAt: Date;
      endsAt: Date;
      refIdx: number;
    }> = [];

    let seq = 1001;
    let paramIdx = 1;

    const flushBatch = async () => {
      if (placeholders.length === 0) return;
      const inserted = await client.query<{ id: string; court_id: string; starts_at: Date; ends_at: Date; status: string }>(
        `INSERT INTO bookings (
           venue_id, court_id, reference, customer_name, customer_email, customer_phone,
           starts_at, ends_at, slot_starts, currency, hourly_rate_php, total_amount_php,
           status, source, expires_at, decided_by_admin_id, decided_at, policy_version
         ) VALUES ${placeholders.join(", ")}
         RETURNING id, court_id, starts_at, ends_at, status`,
        values,
      );

      const allocPlaceholders: string[] = [];
      const allocValues: unknown[] = [];
      let ap = 1;
      for (const row of inserted.rows) {
        if (row.status === "CONFIRMED" || row.status === "PENDING") {
          allocPlaceholders.push(`($${ap++}, $${ap++}, $${ap++}, 'BOOKING', $${ap++}, true)`);
          allocValues.push(row.court_id, row.starts_at, row.ends_at, row.id);
        }
      }
      if (allocPlaceholders.length > 0) {
        await client.query(
          `INSERT INTO allocations (court_id, starts_at, ends_at, kind, booking_id, is_active)
           VALUES ${allocPlaceholders.join(", ")}`,
          allocValues,
        );
      }

      values.length = 0;
      placeholders.length = 0;
      activeAllocRows.length = 0;
      paramIdx = 1;
    };

    const now = new Date();
    for (let dayOffset = 0; dayOffset < 90; dayOffset++) {
      const day = startDay.plus({ days: dayOffset });
      for (let c = 0; c < courtIds.length; c++) {
        // Leave hours 18:00-21:59 open on future days so load test writes have clean available slots
        for (let hour = 6; hour < 18; hour++) {
          const startsAt = day.set({ hour, minute: 0, second: 0, millisecond: 0 }).toUTC().toJSDate();
          const endsAt = day.set({ hour: hour + 1, minute: 0, second: 0, millisecond: 0 }).toUTC().toJSDate();
          const isPast = endsAt.getTime() < now.getTime();
          const status = isPast
            ? seq % 15 === 0
              ? "NO_SHOW"
              : seq % 11 === 0
                ? "CANCELLED"
                : seq % 13 === 0
                  ? "EXPIRED"
                  : "COMPLETED"
            : seq % 4 === 0
              ? "PENDING"
              : "CONFIRMED";
          const expiresAt =
            status === "PENDING"
              ? new Date(Math.min(now.getTime() + 25 * 60_000, startsAt.getTime()))
              : status === "EXPIRED"
                ? new Date(startsAt.getTime() - 60_000)
                : null;
          const ref = `DV-${String(seq++).padStart(5, "0")}`;

          placeholders.push(
            `($${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, 'PHP', $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, 'GUEST_WEB', $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, 1)`,
          );
          values.push(
            venueId,
            courtIds[c]!,
            ref,
            `Player ${seq}`,
            `player${seq}@load.test`,
            `+63917${String(1000000 + (seq % 8999999))}`,
            startsAt,
            endsAt,
            [startsAt],
            PRD_DEFAULTS.defaultHourlyRatePhp,
            PRD_DEFAULTS.defaultHourlyRatePhp,
            status,
            expiresAt,
            status === "CONFIRMED" ? adminId : null,
            status === "CONFIRMED" ? now : null,
          );

          if (placeholders.length >= 500) {
            await flushBatch();
          }
        }
      }
    }
    await flushBatch();

    await client.query(`SELECT setval('booking_reference_seq', $1, true)`, [seq + 10]);
    await client.query("COMMIT");
    console.log(`[seed:load] Seeded 10 courts, 90 days, ${seq - 1001} bookings.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seedLoadFixture().catch((err) => {
  console.error("[seed:load] Failed:", err);
  process.exit(1);
});
