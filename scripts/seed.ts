import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DateTime } from "luxon";
import dotenv from "dotenv";
import { PRD_DEFAULTS } from "../src/lib/config";
import { generateOpaqueToken, hashPassword, sha256Hex } from "../src/lib/crypto";
import { createPool } from "../src/lib/db";
import { writeAuditEvent } from "../src/lib/audit";

// Minimal valid 1x1 PNG fallback in case public/gcash-reference.jpeg is absent
const FALLBACK_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

dotenv.config({ path: ".env.local" });
dotenv.config();

async function seed() {
  const databaseUrl =
    process.env.DIRECT_URL ||
    process.env.DATABASE_URL ||
    "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_dev";
  const pool = createPool(databaseUrl, 2);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1. Seed default local-dev-only admin account if no admin exists
    const existingAdmin = await client.query<{ id: string }>(
      `SELECT id FROM admin_users WHERE email = $1`,
      ["admin@dinkvision.local"],
    );
    let adminId: string;
    if (existingAdmin.rows[0]) {
      adminId = existingAdmin.rows[0].id;
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO admin_users (email, full_name, password_hash, is_active)
         VALUES ($1, $2, $3, true)
         RETURNING id`,
        [
          "admin@dinkvision.local",
          "Marco Rivera (Local Dev Admin)",
          hashPassword("DinkAdmin!2026"),
        ],
      );
      adminId = inserted.rows[0]!.id;
      await writeAuditEvent(client, {
        actorType: "SYSTEM",
        actorLabel: "db-seed",
        entityType: "admin_user",
        entityId: adminId,
        action: "LOCAL_DEV_ADMIN_SEEDED",
      });
    }

    // 2. Seed single primary venue
    const existingVenue = await client.query<{ id: string }>(
      `SELECT id FROM venues WHERE slug = $1`,
      [PRD_DEFAULTS.venueSlug],
    );

    let venueId: string;
    if (existingVenue.rows[0]) {
      venueId = existingVenue.rows[0].id;
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO venues (
           slug, name, timezone, slot_interval_minutes, min_duration_minutes,
           max_duration_minutes, max_slots_per_booking, booking_window_days, min_notice_minutes,
           hold_duration_minutes, approval_service_hours_note, admin_notification_email,
           retention_days, policy_version
         ) VALUES ($1, $2, $3, $4, 60, 120, NULL, $5, $6, $7, $8, $9, 30, 1)
         RETURNING id`,
        [
          PRD_DEFAULTS.venueSlug,
          PRD_DEFAULTS.venueName,
          PRD_DEFAULTS.timezone,
          PRD_DEFAULTS.slotIntervalMinutes,
          PRD_DEFAULTS.bookingWindowDays,
          PRD_DEFAULTS.minNoticeMinutes,
          PRD_DEFAULTS.holdDurationMinutes,
          "Requests are reviewed daily from 6:00 AM to 10:00 PM Asia/Manila.",
          "desk@dinkvision.local",
        ],
      );
      venueId = inserted.rows[0]!.id;

      await client.query(
        `INSERT INTO venue_policy_snapshots (venue_id, policy_version, snapshot)
         VALUES ($1, 1, $2::jsonb)`,
        [
          venueId,
          JSON.stringify({
            timezone: PRD_DEFAULTS.timezone,
            slotIntervalMinutes: PRD_DEFAULTS.slotIntervalMinutes,
            maxSlotsPerBooking: PRD_DEFAULTS.maxSlotsPerBooking,
            bookingWindowDays: PRD_DEFAULTS.bookingWindowDays,
            minNoticeMinutes: PRD_DEFAULTS.minNoticeMinutes,
            holdDurationMinutes: PRD_DEFAULTS.holdDurationMinutes,
            retentionDays: 30,
          }),
        ],
      );
    }

    // 3. Seed 3 indoor courts + daily 06:00-22:00 hours
    const courtSpecs = [
      {
        name: "Court 01",
        surface: "Indoor court",
        image: "/brand/court-01.jpg",
        hourlyRatePhp: PRD_DEFAULTS.defaultHourlyRatePhp,
        order: 1,
      },
      {
        name: "Court 02",
        surface: "Indoor court",
        image: "/brand/court-02.jpg",
        hourlyRatePhp: PRD_DEFAULTS.defaultHourlyRatePhp,
        order: 2,
      },
      {
        name: "Court 03",
        surface: "Indoor court",
        image: "/brand/court-03.jpg",
        hourlyRatePhp: PRD_DEFAULTS.defaultHourlyRatePhp,
        order: 3,
      },
    ];

    const courtIds: string[] = [];
    const courtRates: number[] = [];
    for (const spec of courtSpecs) {
      const existingCourt = await client.query<{ id: string; hourly_rate_php: number }>(
        `SELECT id, hourly_rate_php FROM courts WHERE venue_id = $1 AND name = $2`,
        [venueId, spec.name],
      );
      let courtId: string;
      let courtRate: number = spec.hourlyRatePhp;
      if (existingCourt.rows[0]) {
        courtId = existingCourt.rows[0].id;
        courtRate = existingCourt.rows[0].hourly_rate_php ?? spec.hourlyRatePhp;
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO courts (venue_id, name, surface_label, image_url, hourly_rate_php, is_active, sort_order)
           VALUES ($1, $2, $3, $4, $5, true, $6)
           RETURNING id`,
          [venueId, spec.name, spec.surface, spec.image, spec.hourlyRatePhp, spec.order],
        );
        courtId = inserted.rows[0]!.id;

        for (let dow = 0; dow <= 6; dow++) {
          await client.query(
            `INSERT INTO court_weekly_hours (court_id, day_of_week, is_open, open_time, close_time)
             VALUES ($1, $2, true, '06:00:00', '22:00:00')
             ON CONFLICT (court_id, day_of_week) DO NOTHING`,
            [courtId, dow],
          );
        }
      }
      courtIds.push(courtId);
      courtRates.push(courtRate);
    }

    // 4. Seed realistic sample bookings & a maintenance block only if bookings table is empty
    const bookingCountRes = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM bookings`,
    );
    const existingCount = Number(bookingCountRes.rows[0]?.count ?? "0");

    if (existingCount === 0 && courtIds.length >= 3) {
      const nowManila = DateTime.now().setZone(PRD_DEFAULTS.timezone);
      const tomorrow = nowManila.plus({ days: 1 }).startOf("day");
      const yesterday = nowManila.minus({ days: 1 }).startOf("day");
      const thirtyFiveDaysAgo = nowManila.minus({ days: 35 }).startOf("day");

      const toUtc = (base: DateTime, hour: number) =>
        base.set({ hour, minute: 0, second: 0, millisecond: 0 }).toUTC().toJSDate();

      const insertBooking = async (spec: {
        courtIdx: number;
        day: DateTime;
        startHour: number;
        durationHours: number;
        name: string;
        email: string;
        phone: string;
        status:
          | "AWAITING_PAYMENT_PROOF"
          | "PENDING"
          | "CONFIRMED"
          | "DECLINED"
          | "EXPIRED"
          | "CANCELLED"
          | "COMPLETED"
          | "NO_SHOW";
        source: "GUEST_WEB" | "ADMIN_MANUAL";
        allocate: boolean;
        checkedIn?: boolean;
        cancelRequested?: boolean;
        reason?: string;
        receiptRef?: string;
      }) => {
        const refRes = await client.query<{ seq: string }>(
          `SELECT nextval('booking_reference_seq')::text AS seq`,
        );
        const ref = `DV-${refRes.rows[0]!.seq.padStart(5, "0")}`;
        const startsAt = toUtc(spec.day, spec.startHour);
        const endsAt = toUtc(spec.day, spec.startHour + spec.durationHours);
        const slotStarts = Array.from({ length: spec.durationHours }, (_, idx) =>
          toUtc(spec.day, spec.startHour + idx),
        );
        const now = new Date();
        const expiresAt =
          spec.status === "AWAITING_PAYMENT_PROOF"
            ? new Date(Math.min(now.getTime() + 28 * 60_000, startsAt.getTime()))
            : spec.status === "EXPIRED"
              ? new Date(now.getTime() - 3600_000)
              : null;

        const checkedInAt = spec.checkedIn ? new Date(startsAt.getTime() + 5 * 60_000) : null;
        const cancelReqAt = spec.cancelRequested ? new Date(now.getTime() - 10 * 60_000) : null;
        const decidedAt = ["CONFIRMED", "DECLINED", "CANCELLED"].includes(spec.status) ? now : null;
        const decidedBy = decidedAt ? adminId : null;
        const hourlyRatePhp = courtRates[spec.courtIdx] ?? PRD_DEFAULTS.defaultHourlyRatePhp;
        const totalAmountPhp = hourlyRatePhp * slotStarts.length;

        const bookingRes = await client.query<{ id: string }>(
          `INSERT INTO bookings (
             venue_id, court_id, reference, customer_name, customer_email, customer_phone,
             starts_at, ends_at, slot_starts, currency, hourly_rate_php, total_amount_php,
             status, source, expires_at, checked_in_at,
             cancellation_requested_at, cancellation_request_note, decision_reason,
             decided_by_admin_id, decided_at, policy_version
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, 'PHP', $10, $11,
             $12, $13, $14, $15,
             $16, $17, $18,
             $19, $20, 1
           ) RETURNING id`,
          [
            venueId,
            courtIds[spec.courtIdx]!,
            ref,
            spec.name,
            spec.email,
            spec.phone,
            startsAt,
            endsAt,
            slotStarts,
            hourlyRatePhp,
            totalAmountPhp,
            spec.status,
            spec.source,
            expiresAt,
            checkedInAt,
            cancelReqAt,
            spec.cancelRequested ? "Schedule conflict for our doubles group" : null,
            spec.reason ?? null,
            decidedBy,
            decidedAt,
          ],
        );
        const bookingId = bookingRes.rows[0]!.id;

        if (spec.allocate) {
          for (const slotStart of slotStarts) {
            const slotEnd = new Date(slotStart.getTime() + 3_600_000);
            await client.query(
              `INSERT INTO allocations (court_id, starts_at, ends_at, kind, booking_id, is_active)
               VALUES ($1, $2, $3, 'BOOKING', $4, true)`,
              [courtIds[spec.courtIdx]!, slotStart, slotEnd, bookingId],
            );
          }
        }

        const rawToken = generateOpaqueToken(32);
        await client.query(
          `INSERT INTO booking_private_tokens (booking_id, token_hash, expires_at)
           VALUES ($1, $2, $3)`,
          [bookingId, sha256Hex(rawToken), new Date(endsAt.getTime() + 30 * 86_400_000)],
        );

        if (spec.receiptRef) {
          const samplePath = path.join(process.cwd(), "public", "gcash-reference.jpeg");
          const hasSampleJpeg = fs.existsSync(samplePath);
          const fileData = hasSampleJpeg ? fs.readFileSync(samplePath) : FALLBACK_PNG;
          const mimeType = hasSampleJpeg ? "image/jpeg" : "image/png";
          const filename = hasSampleJpeg ? "gcash-receipt-sample.jpeg" : "gcash-receipt-sample.png";
          const shaHex = crypto.createHash("sha256").update(fileData).digest("hex");

          await client.query(
            `INSERT INTO booking_receipts (
               booking_id, original_filename, mime_type, size_bytes,
               sha256_hex, file_data, payment_reference, is_current
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
            [
              bookingId,
              filename,
              mimeType,
              fileData.byteLength,
              shaHex,
              fileData,
              spec.receiptRef,
            ],
          );
        }

        await writeAuditEvent(client, {
          actorType: spec.source === "ADMIN_MANUAL" ? "ADMIN" : "GUEST",
          actorId: spec.source === "ADMIN_MANUAL" ? adminId : null,
          actorLabel: spec.source === "ADMIN_MANUAL" ? "admin@dinkvision.local" : "guest",
          entityType: "booking",
          entityId: bookingId,
          bookingId,
          action: "SEED_BOOKING_CREATED",
          newValue: { reference: ref, status: spec.status },
        });
      };

      // Historical booking > 30 days old (demonstrates 30-day customer data retention sweep)
      await insertBooking({
        courtIdx: 0,
        day: thirtyFiveDaysAgo,
        startHour: 9,
        durationHours: 1,
        name: "Elena Navarro",
        email: "elena.navarro@example.test",
        phone: "+639171112200",
        status: "COMPLETED",
        source: "GUEST_WEB",
        allocate: false,
        checkedIn: true,
        receiptRef: "GCash Ref # 5500 1122 3344",
      });

      // Yesterday historical bookings
      await insertBooking({
        courtIdx: 0,
        day: yesterday,
        startHour: 8,
        durationHours: 1,
        name: "Camille Tan",
        email: "camille.tan@example.test",
        phone: "+639171112201",
        status: "COMPLETED",
        source: "GUEST_WEB",
        allocate: false,
        checkedIn: true,
      });
      await insertBooking({
        courtIdx: 1,
        day: yesterday,
        startHour: 9,
        durationHours: 1,
        name: "Rafael Mendoza",
        email: "rafael.mendoza@example.test",
        phone: "+639171112202",
        status: "NO_SHOW",
        source: "GUEST_WEB",
        allocate: false,
      });
      await insertBooking({
        courtIdx: 2,
        day: yesterday,
        startHour: 11,
        durationHours: 1,
        name: "Nina Bautista",
        email: "nina.bautista@example.test",
        phone: "+639171112203",
        status: "DECLINED",
        source: "GUEST_WEB",
        allocate: false,
        reason: "League tournament prep on Court 03",
      });

      // Tomorrow active schedule (matches PRD Figure 2 feel)
      await insertBooking({
        courtIdx: 0,
        day: tomorrow,
        startHour: 8,
        durationHours: 1,
        name: "Jamie Park",
        email: "jamie.park@example.test",
        phone: "+639171234501",
        status: "CONFIRMED",
        source: "GUEST_WEB",
        allocate: true,
      });
      await insertBooking({
        courtIdx: 2,
        day: tomorrow,
        startHour: 8,
        durationHours: 1,
        name: "Taylor Wong",
        email: "taylor.wong@example.test",
        phone: "+639171234502",
        status: "CONFIRMED",
        source: "ADMIN_MANUAL",
        allocate: true,
      });
      await insertBooking({
        courtIdx: 1,
        day: tomorrow,
        startHour: 9,
        durationHours: 1,
        name: "Sam Cruz",
        email: "sam.cruz@example.test",
        phone: "+639171234503",
        status: "CONFIRMED",
        source: "GUEST_WEB",
        allocate: true,
      });
      await insertBooking({
        courtIdx: 0,
        day: tomorrow,
        startHour: 10,
        durationHours: 1,
        name: "Alex Reyes",
        email: "alex.reyes@example.test",
        phone: "+639171234504",
        status: "PENDING",
        source: "GUEST_WEB",
        allocate: true,
        receiptRef: "GCash Ref # 8842 1039 4412",
      });
      await insertBooking({
        courtIdx: 1,
        day: tomorrow,
        startHour: 10,
        durationHours: 1,
        name: "Morgan Lee",
        email: "morgan.lee@example.test",
        phone: "+639171234505",
        status: "CONFIRMED",
        source: "GUEST_WEB",
        allocate: true,
        cancelRequested: true,
      });
      await insertBooking({
        courtIdx: 2,
        day: tomorrow,
        startHour: 11,
        durationHours: 1,
        name: "Riley Santos",
        email: "riley.santos@example.test",
        phone: "+639171234506",
        status: "PENDING",
        source: "GUEST_WEB",
        allocate: true,
        receiptRef: "GCash Ref # 7731 5502 1198",
      });
      await insertBooking({
        courtIdx: 0,
        day: tomorrow,
        startHour: 12,
        durationHours: 1,
        name: "Casey Lim",
        email: "casey.lim@example.test",
        phone: "+639171234507",
        status: "CONFIRMED",
        source: "GUEST_WEB",
        allocate: true,
      });
      await insertBooking({
        courtIdx: 2,
        day: tomorrow,
        startHour: 12,
        durationHours: 1,
        name: "Jordan Kim",
        email: "jordan.kim@example.test",
        phone: "+639171234508",
        status: "CONFIRMED",
        source: "GUEST_WEB",
        allocate: true,
      });
      await insertBooking({
        courtIdx: 1,
        day: tomorrow,
        startHour: 14,
        durationHours: 1,
        name: "Quinn De Leon",
        email: "quinn.deleon@example.test",
        phone: "+639171234509",
        status: "AWAITING_PAYMENT_PROOF",
        source: "GUEST_WEB",
        allocate: true,
      });

      // Maintenance block tomorrow 12:00-13:00 on Court 02
      const blockStart = toUtc(tomorrow, 12);
      const blockEnd = toUtc(tomorrow, 13);
      const blockRes = await client.query<{ id: string }>(
        `INSERT INTO court_blocks (court_id, starts_at, ends_at, reason, is_active, created_by_admin_id)
         VALUES ($1, $2, $3, $4, true, $5)
         RETURNING id`,
        [courtIds[1]!, blockStart, blockEnd, "Net tension & floor inspection", adminId],
      );
      await client.query(
        `INSERT INTO allocations (court_id, starts_at, ends_at, kind, block_id, is_active)
         VALUES ($1, $2, $3, 'BLOCK', $4, true)`,
        [courtIds[1]!, blockStart, blockEnd, blockRes.rows[0]!.id],
      );
    }

    await client.query("COMMIT");
    console.log("Seed completed successfully.");
    console.log("Local dev admin (dev only): admin@dinkvision.local / DinkAdmin!2026");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
