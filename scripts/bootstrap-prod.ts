import dotenv from "dotenv";
import { PRD_DEFAULTS } from "../src/lib/config";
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

function parseCourtCount(raw: string | undefined): number {
  if (!raw) return 3;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
    throw new Error("--courts must be an integer between 1 and 20.");
  }
  return parsed;
}

function parseHourlyRate(raw: string | undefined): number {
  if (!raw) return PRD_DEFAULTS.defaultHourlyRatePhp;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100_000) {
    throw new Error("--hourly-rate must be a whole integer between 1 and 100000.");
  }
  return parsed;
}

const DEFAULT_COURT_IMAGES = [
  "/brand/court-01.jpg",
  "/brand/court-02.jpg",
  "/brand/court-03.jpg",
];

async function main() {
  const args = process.argv.slice(2);
  const databaseUrl = (process.env.DIRECT_URL || process.env.DATABASE_URL || "").trim();
  if (!databaseUrl) {
    throw new Error(
      "DIRECT_URL or DATABASE_URL must be set in your environment or .env.local before running db:bootstrap-prod.",
    );
  }

  const rawAdminEmail =
    parseArg(args, "--admin-email") ?? process.env.ADMIN_NOTIFICATION_EMAIL;
  const venueName = (parseArg(args, "--venue-name") ?? PRD_DEFAULTS.venueName).trim();
  const timezone = (parseArg(args, "--timezone") ?? PRD_DEFAULTS.timezone).trim();
  const courtCount = parseCourtCount(parseArg(args, "--courts"));
  const defaultHourlyRatePhp = parseHourlyRate(parseArg(args, "--hourly-rate"));

  if (!venueName) {
    throw new Error("--venue-name cannot be empty.");
  }

  const pool = createPool(databaseUrl, 2);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existingVenue = await client.query<{
      id: string;
      name: string;
      admin_notification_email: string;
    }>(
      `SELECT id, name, admin_notification_email
       FROM venues
       WHERE slug = $1`,
      [PRD_DEFAULTS.venueSlug],
    );

    let venueId: string;
    let adminEmailForHint = rawAdminEmail?.trim() ?? "";

    if (existingVenue.rows[0]) {
      venueId = existingVenue.rows[0].id;
      adminEmailForHint =
        adminEmailForHint || existingVenue.rows[0].admin_notification_email;
      console.log(
        `[bootstrap-prod] Venue "${existingVenue.rows[0].name}" already initialized (id=${venueId}).`,
      );
    } else {
      if (!rawAdminEmail) {
        throw new Error(
          "--admin-email (or ADMIN_NOTIFICATION_EMAIL) is required when initializing a new production venue.\n" +
            'Example: npm run db:bootstrap-prod -- --admin-email "desk@yourvenue.com"',
        );
      }

      const adminNotificationEmail = normalizeEmail(rawAdminEmail);
      if (adminNotificationEmail.endsWith(".local")) {
        throw new Error(
          `Refusing non-routable local admin notification email "${adminNotificationEmail}" in production bootstrap.`,
        );
      }
      adminEmailForHint = adminNotificationEmail;

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO venues (
           slug, name, timezone, slot_interval_minutes, min_duration_minutes,
           max_duration_minutes, max_slots_per_booking, booking_window_days, min_notice_minutes,
           hold_duration_minutes, approval_service_hours_note, admin_notification_email,
           retention_days, policy_version
         ) VALUES ($1, $2, $3, $4, 60, 120, NULL, $5, $6, $7, $8, $9, $10, 1)
         RETURNING id`,
        [
          PRD_DEFAULTS.venueSlug,
          venueName,
          timezone,
          PRD_DEFAULTS.slotIntervalMinutes,
          PRD_DEFAULTS.bookingWindowDays,
          PRD_DEFAULTS.minNoticeMinutes,
          PRD_DEFAULTS.holdDurationMinutes,
          `Requests are reviewed daily from 6:00 AM to 10:00 PM ${timezone}.`,
          adminNotificationEmail,
          PRD_DEFAULTS.defaultRetentionDays,
        ],
      );
      venueId = inserted.rows[0]!.id;

      await client.query(
        `INSERT INTO venue_policy_snapshots (venue_id, policy_version, snapshot)
         VALUES ($1, 1, $2::jsonb)
         ON CONFLICT (venue_id, policy_version) DO NOTHING`,
        [
          venueId,
          JSON.stringify({
            timezone,
            slotIntervalMinutes: PRD_DEFAULTS.slotIntervalMinutes,
            maxSlotsPerBooking: PRD_DEFAULTS.maxSlotsPerBooking,
            bookingWindowDays: PRD_DEFAULTS.bookingWindowDays,
            minNoticeMinutes: PRD_DEFAULTS.minNoticeMinutes,
            holdDurationMinutes: PRD_DEFAULTS.holdDurationMinutes,
            retentionDays: PRD_DEFAULTS.defaultRetentionDays,
          }),
        ],
      );

      await writeAuditEvent(client, {
        actorType: "SYSTEM",
        actorLabel: "bootstrap-prod",
        entityType: "venue",
        entityId: venueId,
        action: "PROD_VENUE_BOOTSTRAPPED",
        newValue: {
          slug: PRD_DEFAULTS.venueSlug,
          name: venueName,
          timezone,
          adminNotificationEmail,
        },
      });

      console.log(`[bootstrap-prod] Initialized venue "${venueName}" (id=${venueId}).`);
    }

    const existingCourtCountRes = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM courts WHERE venue_id = $1`,
      [venueId],
    );
    const existingCourtCount = Number(existingCourtCountRes.rows[0]?.count ?? "0");

    if (existingCourtCount === 0) {
      for (let i = 1; i <= courtCount; i++) {
        const courtName = `Court ${String(i).padStart(2, "0")}`;
        const imageUrl = DEFAULT_COURT_IMAGES[(i - 1) % DEFAULT_COURT_IMAGES.length]!;
        const insertedCourt = await client.query<{ id: string }>(
          `INSERT INTO courts (venue_id, name, surface_label, image_url, hourly_rate_php, is_active, sort_order)
           VALUES ($1, $2, $3, $4, $5, true, $6)
           RETURNING id`,
          [venueId, courtName, "Indoor court", imageUrl, defaultHourlyRatePhp, i],
        );
        const courtId = insertedCourt.rows[0]!.id;

        for (let dow = 0; dow <= 6; dow++) {
          await client.query(
            `INSERT INTO court_weekly_hours (court_id, day_of_week, is_open, open_time, close_time)
             VALUES ($1, $2, true, '06:00:00', '22:00:00')
             ON CONFLICT (court_id, day_of_week) DO NOTHING`,
            [courtId, dow],
          );
        }
      }
      console.log(
        `[bootstrap-prod] Created ${courtCount} default active courts with 06:00–22:00 daily hours.`,
      );
    } else {
      console.log(
        `[bootstrap-prod] Venue already has ${existingCourtCount} court(s); skipping default court creation.`,
      );
    }

    await client.query("COMMIT");

    console.log("\nProduction bootstrap complete (0 dev admins, 0 sample bookings created).");
    console.log("Next step — provision your staff admin account:");
    console.log(
      `  npm run admin:provision -- --email "${adminEmailForHint || "staff@yourvenue.com"}" --name "Venue Admin" --password "YourStrongPassword123!"`,
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Production bootstrap failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
