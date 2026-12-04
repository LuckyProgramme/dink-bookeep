import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DateTime } from "luxon";
import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Point app pool to isolated test database before importing app modules
const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_test";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.PG_SSL = "auto";
process.env.APP_BASE_URL = "http://localhost:3000";

import { runMigrations } from "../../scripts/migrate";
import { createEncryptedBackup } from "../../scripts/backup-db";
import { restoreAndVerifyEncryptedBackup } from "../../scripts/restore-db";
import { PRD_DEFAULTS } from "../../src/lib/config";
import { hashPassword } from "../../src/lib/crypto";
import { closeAllPools, getPool } from "../../src/lib/db";
import { ConflictError, NotFoundError, ValidationError } from "../../src/lib/errors";
import { MAX_IMAGE_UPLOAD_BYTES } from "../../src/lib/image-validation";
import type { AdminSessionContext } from "../../src/lib/auth/admin";
import { loginAdmin } from "../../src/lib/auth/admin";
import { getPublicAvailability } from "../../src/lib/booking/availability";
import {
  createGuestBookingRequest,
  getPrivateBookingReceiptBinary,
  getPrivateBookingStatus,
  requestBookingCancellation,
  uploadBookingReceipt,
} from "../../src/lib/booking/service";
import {
  cancelBooking,
  checkInBooking,
  completeBooking,
  confirmPendingBooking,
  createManualBooking,
  declinePendingBooking,
  getAdminBookingDetail,
  getAdminBookingReceiptBinary,
  getAdminBookingsView,
  markNoShowBooking,
  requestReceiptReupload,
  rescheduleBooking,
  retryNotification,
  undoCheckInBooking,
} from "../../src/lib/booking/admin-service";
import {
  createCourtBlockAdmin,
  createSpecialClosureAdmin,
  resetVenuePaymentQrAdmin,
  updateCourtAdmin,
  updateVenueSettingsAdmin,
  uploadVenuePaymentQrAdmin,
} from "../../src/lib/booking/config-service";
import {
  ANONYMIZED_CUSTOMER_EMAIL,
  ANONYMIZED_CUSTOMER_NAME,
  ANONYMIZED_CUSTOMER_PHONE,
  getRetentionStatusSummary,
  runCustomerDataRetention,
} from "../../src/lib/booking/retention";
import type { EmailProvider } from "../../src/lib/email/provider";
import { runExpiryCycle, runOutboxCycle } from "../../src/worker/processor";

// Route handlers for T06 & T13 security matrix
import * as PublicReceiptRoute from "../../src/app/api/public/bookings/receipt/route";
import * as PublicPaymentQrRoute from "../../src/app/api/public/venue/payment-qr/route";
import * as AdminOverviewRoute from "../../src/app/api/admin/overview/route";
import * as AdminRetentionRoute from "../../src/app/api/admin/retention/route";
import * as AdminBookingsRoute from "../../src/app/api/admin/bookings/route";
import * as AdminBookingDetailRoute from "../../src/app/api/admin/bookings/[id]/route";
import * as AdminReceiptRoute from "../../src/app/api/admin/bookings/[id]/receipt/route";
import * as AdminRequestReceiptRoute from "../../src/app/api/admin/bookings/[id]/request-receipt/route";
import * as AdminConfirmRoute from "../../src/app/api/admin/bookings/[id]/confirm/route";
import * as AdminDeclineRoute from "../../src/app/api/admin/bookings/[id]/decline/route";
import * as AdminCancelRoute from "../../src/app/api/admin/bookings/[id]/cancel/route";
import * as AdminRescheduleRoute from "../../src/app/api/admin/bookings/[id]/reschedule/route";
import * as AdminCheckInRoute from "../../src/app/api/admin/bookings/[id]/check-in/route";
import * as AdminUndoCheckInRoute from "../../src/app/api/admin/bookings/[id]/undo-check-in/route";
import * as AdminCompleteRoute from "../../src/app/api/admin/bookings/[id]/complete/route";
import * as AdminNoShowRoute from "../../src/app/api/admin/bookings/[id]/no-show/route";
import * as AdminCourtsRoute from "../../src/app/api/admin/courts/route";
import * as AdminCourtPatchRoute from "../../src/app/api/admin/courts/[id]/route";
import * as AdminBlocksRoute from "../../src/app/api/admin/blocks/route";
import * as AdminClosuresRoute from "../../src/app/api/admin/closures/route";
import * as AdminSettingsRoute from "../../src/app/api/admin/settings/route";
import * as AdminPaymentQrRoute from "../../src/app/api/admin/settings/payment-qr/route";
import * as AdminNotificationsRoute from "../../src/app/api/admin/notifications/route";
import * as AdminNotifRetryRoute from "../../src/app/api/admin/notifications/[id]/retry/route";
import * as AdminAuditRoute from "../../src/app/api/admin/audit/route";

// Fixed server reference instant: 2026-12-01 08:00:00 Asia/Manila (00:00:00Z)
const BASE_NOW = new Date("2026-12-01T00:00:00.000Z");

const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function manilaIso(dateStr: string, hour: number, minute = 0): string {
  return DateTime.fromISO(`${dateStr}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`, {
    zone: "Asia/Manila",
  })
    .toUTC()
    .toISO()!;
}

interface FixtureState {
  venueId: string;
  courtIds: [string, string, string];
  admin: AdminSessionContext;
}

let pool: Pool;
let fixture: FixtureState;

async function resetTestDatabase(): Promise<FixtureState> {
  await pool.query(`
    TRUNCATE TABLE
      notification_attempts,
      notification_outbox,
      idempotency_keys,
      booking_private_tokens,
      booking_receipts,
      retention_runs,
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

  const adminRes = await pool.query<{ id: string }>(
    `INSERT INTO admin_users (email, full_name, password_hash, is_active)
     VALUES ($1, $2, $3, true)
     RETURNING id`,
    ["test-admin@dinkvision.local", "Test Admin", hashPassword("TestAdmin!2026")],
  );
  const adminId = adminRes.rows[0]!.id;

  const venueRes = await pool.query<{ id: string }>(
    `INSERT INTO venues (
       slug, name, timezone, slot_interval_minutes, min_duration_minutes,
       max_duration_minutes, booking_window_days, min_notice_minutes,
       hold_duration_minutes, admin_notification_email, policy_version
     ) VALUES ($1, $2, 'Asia/Manila', 60, 60, 120, 30, 60, 30, 'desk@dinkvision.local', 1)
     RETURNING id`,
    [PRD_DEFAULTS.venueSlug, PRD_DEFAULTS.venueName],
  );
  const venueId = venueRes.rows[0]!.id;

  const courtIds: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const cRes = await pool.query<{ id: string }>(
      `INSERT INTO courts (venue_id, name, surface_label, is_active, sort_order)
       VALUES ($1, $2, 'Indoor court', true, $3)
       RETURNING id`,
      [venueId, `Court 0${i}`, i],
    );
    const courtId = cRes.rows[0]!.id;
    courtIds.push(courtId);
    for (let dow = 0; dow <= 6; dow++) {
      await pool.query(
        `INSERT INTO court_weekly_hours (court_id, day_of_week, is_open, open_time, close_time)
         VALUES ($1, $2, true, '06:00:00', '22:00:00')`,
        [courtId, dow],
      );
    }
  }

  return {
    venueId,
    courtIds: [courtIds[0]!, courtIds[1]!, courtIds[2]!],
    admin: {
      sessionId: crypto.randomUUID(),
      adminUserId: adminId,
      email: "test-admin@dinkvision.local",
      fullName: "Test Admin",
      csrfToken: "test-csrf",
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  };
}

describe("DinkVision PRD Regression Suite (T01-T14)", () => {
  beforeAll(async () => {
    await runMigrations(TEST_DB_URL);
    pool = getPool(TEST_DB_URL);
  });

  beforeEach(async () => {
    fixture = await resetTestDatabase();
  });

  afterAll(async () => {
    await closeAllPools();
  });

  it("T01 • FR01: Availability filters hours, closures, inactive courts, blocks, 2h contiguous intervals, keeps adjacent boundaries bookable, and leaks zero PII", async () => {
    const [court1, court2, court3] = fixture.courtIds;

    // Deactivate Court 03
    await updateCourtAdmin(pool, fixture.admin, court3, { rowVersion: 1, isActive: false }, BASE_NOW);

    // Add dated block on Court 01 for Dec 2 12:00-13:00 Manila
    await createCourtBlockAdmin(
      pool,
      fixture.admin,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-02", 12),
        endsAt: manilaIso("2026-12-02", 13),
        reason: "Maintenance",
      },
      BASE_NOW,
    );

    // Book Court 01 on Dec 2 10:00-11:00 Manila
    await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-02", 10),
        durationMinutes: 60,
        customerName: "Secret Player Name",
        customerEmail: "secret.player@example.test",
        customerPhone: "+639179998888",
      },
      "t01-secret-book",
      BASE_NOW,
    );

    // Close Court 02 all day on Dec 2
    await createSpecialClosureAdmin(
      pool,
      fixture.admin,
      {
        courtId: court2,
        closureDate: "2026-12-02",
        isClosed: true,
        reason: "Resurfacing",
      },
      BASE_NOW,
    );

    // Check 1-hour availability
    const avail1h = await getPublicAvailability(pool, {
      date: "2026-12-02",
      durationMinutes: 60,
      nowOverride: BASE_NOW,
    });

    // Inactive court omitted
    expect(avail1h.courts.map((c) => c.court.id)).toEqual([court1, court2]);
    // Court 02 closed all day
    expect(avail1h.courts[1]!.isClosedAllDay).toBe(true);
    expect(avail1h.courts[1]!.slots.every((s) => !s.available)).toBe(true);

    // Court 01 adjacent boundaries 09:00-10:00 and 11:00-12:00 remain bookable while 10:00 and 12:00 are unavailable
    const c1Slots1h = avail1h.courts[0]!.slots;
    const findSlot = (slots: typeof c1Slots1h, hour: number) =>
      slots.find((s) => s.startIso === new Date(manilaIso("2026-12-02", hour)).toISOString())!;

    expect(findSlot(c1Slots1h, 9).available).toBe(true);
    expect(findSlot(c1Slots1h, 10).available).toBe(false);
    expect(findSlot(c1Slots1h, 11).available).toBe(true);
    expect(findSlot(c1Slots1h, 12).available).toBe(false);
    expect(findSlot(c1Slots1h, 13).available).toBe(true);

    // Check 2-hour contiguous interval requirement
    const avail2h = await getPublicAvailability(pool, {
      date: "2026-12-02",
      durationMinutes: 120,
      nowOverride: BASE_NOW,
    });
    const c1Slots2h = avail2h.courts[0]!.slots;
    expect(findSlot(c1Slots2h, 8).available).toBe(true); // 08:00-10:00 adjacent to 10:00-11:00
    expect(findSlot(c1Slots2h, 9).available).toBe(false); // 09:00-11:00 overlaps 10:00-11:00
    expect(findSlot(c1Slots2h, 10).available).toBe(false);
    expect(findSlot(c1Slots2h, 11).available).toBe(false); // 11:00-13:00 overlaps 12:00 block
    expect(findSlot(c1Slots2h, 13).available).toBe(true); // 13:00-15:00 free
    expect(findSlot(c1Slots2h, 21).available).toBe(false); // 21:00-23:00 exceeds 22:00 close

    // Public response contains zero customer PII or references
    const serialized = JSON.stringify(avail1h);
    expect(serialized).not.toContain("Secret Player Name");
    expect(serialized).not.toContain("secret.player@example.test");
    expect(serialized).not.toContain("9998888");
    expect(serialized).not.toContain("DV-");
  });

  it("T02 • FR02-03: 20 simultaneous requests produce 1 booking & 19 conflicts; idempotency replays same result and rejects changed payload", async () => {
    const [court1] = fixture.courtIds;
    const startIso = manilaIso("2026-12-03", 14);

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        createGuestBookingRequest(
          pool,
          {
            courtId: court1,
            startsAt: startIso,
            durationMinutes: 60,
            customerName: `Racer ${i}`,
            customerEmail: `racer${i}@example.test`,
            customerPhone: ` +63 917-555-${String(1000 + i)} `,
          },
          `race-key-${i}-${crypto.randomUUID()}`,
          BASE_NOW,
        ),
      ),
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(19);
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
      expect(((r as PromiseRejectedResult).reason as ConflictError).code).toBe("SLOT_UNAVAILABLE");
    }

    const dbAllocCount = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM allocations WHERE is_active = true`,
    );
    expect(Number(dbAllocCount.rows[0]!.c)).toBe(1);

    // Idempotent replay with same key & payload
    const replayKey = "idem-replay-key-001";
    const payload = {
      courtId: court1,
      startsAt: manilaIso("2026-12-03", 16),
      durationMinutes: 60,
      customerName: "Juan Dela Cruz",
      customerEmail: "juan@example.test",
      customerPhone: "+63 917 123 4567",
    };

    const first = await createGuestBookingRequest(pool, payload, replayKey, BASE_NOW);
    const second = await createGuestBookingRequest(pool, payload, replayKey, BASE_NOW);

    expect(first.idempotentReplay).toBe(false);
    expect(second.idempotentReplay).toBe(true);
    expect(second.bookingId).toBe(first.bookingId);
    expect(second.reference).toBe(first.reference);

    const outboxCount = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM notification_outbox WHERE booking_id = $1`,
      [first.bookingId],
    );
    expect(Number(outboxCount.rows[0]!.c)).toBe(1);

    // Verify phone normalization preserved international "+"
    const savedPhone = await pool.query<{ customer_phone: string }>(
      `SELECT customer_phone FROM bookings WHERE id = $1`,
      [first.bookingId],
    );
    expect(savedPhone.rows[0]!.customer_phone).toBe("+639171234567");

    // Reusing same key with changed payload must reject
    await expect(
      createGuestBookingRequest(
        pool,
        { ...payload, durationMinutes: 120 },
        replayKey,
        BASE_NOW,
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_PAYLOAD_MISMATCH" });
  });

  it("T03 • FR08: Confirm succeeds before expiry, fails at exact expiry, and races safely against expiry worker", async () => {
    const [court1] = fixture.courtIds;

    const b1 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-04", 10),
        durationMinutes: 60,
        customerName: "Before Expiry",
        customerEmail: "b1@example.test",
        customerPhone: "+639171110001",
      },
      "t03-before",
      BASE_NOW,
    );
    const beforeExpiry = new Date(new Date(b1.expiresAtIso).getTime() - 1000);
    const b1Uploaded = await uploadBookingReceipt(
      pool,
      b1.rawToken,
      { buffer: TEST_PNG, originalFilename: "t03-b1.png", paymentReference: "GCASH-T03" },
      beforeExpiry,
    );
    expect(b1Uploaded.status).toBe("PENDING");
    expect(b1Uploaded.expiresAtIso).toBeNull();
    const confirmed = await confirmPendingBooking(pool, fixture.admin, b1.bookingId, 2, beforeExpiry);
    expect(confirmed.status).toBe("CONFIRMED");

    // Booking 2: attempt confirmation at EXACT expiresAt instant
    const b2 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-04", 12),
        durationMinutes: 60,
        customerName: "Exact Expiry",
        customerEmail: "b2@example.test",
        customerPhone: "+639171110002",
      },
      "t03-exact",
      BASE_NOW,
    );
    const exactExpiry = new Date(b2.expiresAtIso);
    await expect(
      confirmPendingBooking(pool, fixture.admin, b2.bookingId, 1, exactExpiry, {
        overrideReason: "Test expiry guard",
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Booking 3: race confirmPendingBooking against runExpiryCycle at exact expiry
    const b3 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-04", 14),
        durationMinutes: 60,
        customerName: "Race Expiry",
        customerEmail: "b3@example.test",
        customerPhone: "+639171110003",
      },
      "t03-race",
      BASE_NOW,
    );
    const afterExpiry = new Date(new Date(b3.expiresAtIso).getTime() + 5000);

    const [confirmRace, expiryRace] = await Promise.allSettled([
      confirmPendingBooking(pool, fixture.admin, b3.bookingId, 1, afterExpiry, {
        overrideReason: "Test expiry race",
      }),
      runExpiryCycle(pool, afterExpiry),
    ]);

    // After expiry, confirmation must fail and exactly one valid terminal/expired state exists
    expect(confirmRace.status).toBe("rejected");
    expect(expiryRace.status).toBe("fulfilled");
    const statusView = await getPrivateBookingStatus(pool, b3.rawToken, afterExpiry);
    expect(statusView.status).toBe("EXPIRED");

    const activeAlloc = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM allocations WHERE booking_id = $1 AND is_active = true`,
      [b3.bookingId],
    );
    expect(Number(activeAlloc.rows[0]!.c)).toBe(0);
  });

  it("T04 • FR09: Reschedule rejects occupied targets preserving old allocation, moves atomically, caps pending expiry, and avoids cross-court deadlocks", async () => {
    const [court1, court2] = fixture.courtIds;

    const a = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-05", 10),
        durationMinutes: 60,
        customerName: "Mover A",
        customerEmail: "movera@example.test",
        customerPhone: "+639171110010",
      },
      "t04-idem-key-a",
      BASE_NOW,
    );
    const b = await createGuestBookingRequest(
      pool,
      {
        courtId: court2,
        startsAt: manilaIso("2026-12-05", 10),
        durationMinutes: 60,
        customerName: "Blocker B",
        customerEmail: "blockerb@example.test",
        customerPhone: "+639171110011",
      },
      "t04-idem-key-b",
      BASE_NOW,
    );

    // Move A onto B's occupied slot -> fails and preserves A's original interval
    await expect(
      rescheduleBooking(
        pool,
        fixture.admin,
        a.bookingId,
        {
          rowVersion: 1,
          courtId: court2,
          startsAt: manilaIso("2026-12-05", 10),
          durationMinutes: 60,
          reason: "Occupied test",
        },
        BASE_NOW,
      ),
    ).rejects.toMatchObject({ code: "SLOT_UNAVAILABLE" });

    const aAfterFail = await getPrivateBookingStatus(pool, a.rawToken, BASE_NOW);
    expect(aAfterFail.courtId).toBe(court1);
    expect(aAfterFail.startsAtIso).toBe(new Date(manilaIso("2026-12-05", 10)).toISOString());

    // Valid reschedule of PENDING booking retains original expiry (since new start is later)
    const moved = await rescheduleBooking(
      pool,
      fixture.admin,
      a.bookingId,
      {
        rowVersion: 1,
        courtId: court2,
        startsAt: manilaIso("2026-12-05", 15),
        durationMinutes: 60,
        reason: "Player requested afternoon slot",
      },
      BASE_NOW,
    );
    expect(moved.courtId).toBe(court2);
    expect(moved.expiresAtIso).toBe(a.expiresAtIso);

    // Confirm B and test simultaneous opposite cross-court moves (zero deadlocks!)
    await confirmPendingBooking(pool, fixture.admin, b.bookingId, 1, BASE_NOW, {
      overrideReason: "Cross-court test",
    });
    const c = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-05", 16),
        durationMinutes: 60,
        customerName: "Cross C",
        customerEmail: "crossc@example.test",
        customerPhone: "+639171110012",
      },
      "t04-idem-key-c",
      BASE_NOW,
    );

    const crossResults = await Promise.allSettled([
      rescheduleBooking(
        pool,
        fixture.admin,
        b.bookingId,
        {
          rowVersion: 2,
          courtId: court1,
          startsAt: manilaIso("2026-12-05", 18),
          durationMinutes: 60,
          reason: "Cross move 1",
        },
        BASE_NOW,
      ),
      rescheduleBooking(
        pool,
        fixture.admin,
        c.bookingId,
        {
          rowVersion: 1,
          courtId: court2,
          startsAt: manilaIso("2026-12-05", 18),
          durationMinutes: 60,
          reason: "Cross move 2",
        },
        BASE_NOW,
      ),
      // Contend simultaneously on identical target court/time too
      rescheduleBooking(
        pool,
        fixture.admin,
        moved.id,
        {
          rowVersion: 2,
          courtId: court1,
          startsAt: manilaIso("2026-12-05", 18),
          durationMinutes: 60,
          reason: "Contend 3",
        },
        BASE_NOW,
      ),
    ]);

    expect(crossResults.some((r) => r.status === "fulfilled")).toBe(true);
    const overlaps = await pool.query<{ c: string }>(`
      SELECT COUNT(*)::text AS c FROM allocations a1
      JOIN allocations a2 ON a1.court_id = a2.court_id AND a1.id < a2.id
       AND a1.is_active = true AND a2.is_active = true AND a1.interval_range && a2.interval_range
    `);
    expect(Number(overlaps.rows[0]!.c)).toBe(0);
  });

  it("T05 • FR05, 08-09: Cancellation request retains allocation; decline, cancel, and expiry release it idempotently", async () => {
    const [court1] = fixture.courtIds;

    // 1. Cancellation request retains allocation and is idempotent
    const b1 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-06", 9),
        durationMinutes: 60,
        customerName: "Cancel Req Player",
        customerEmail: "cancelreq@example.test",
        customerPhone: "+639171110020",
      },
      "t05-idem-key-1",
      BASE_NOW,
    );
    await confirmPendingBooking(pool, fixture.admin, b1.bookingId, 1, BASE_NOW, {
      overrideReason: "Test cancel req",
    });
    const req1 = await requestBookingCancellation(pool, b1.rawToken, "Rain check", BASE_NOW);
    const req2 = await requestBookingCancellation(pool, b1.rawToken, "Duplicate click", BASE_NOW);
    expect(req1.alreadyRequested).toBe(false);
    expect(req2.alreadyRequested).toBe(true);
    expect(req2.statusView.status).toBe("CONFIRMED");

    // Slot is still held in DB
    const active1 = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM allocations WHERE booking_id = $1 AND is_active = true`,
      [b1.bookingId],
    );
    expect(Number(active1.rows[0]!.c)).toBe(1);

    // Admin cancel releases allocation; duplicate cancel rejects with no extra outbox
    await cancelBooking(pool, fixture.admin, b1.bookingId, 3, "Honoring player request", BASE_NOW);
    await expect(
      cancelBooking(pool, fixture.admin, b1.bookingId, 3, "Duplicate cancel", BASE_NOW),
    ).rejects.toBeInstanceOf(ConflictError);

    const activeAfterCancel = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM allocations WHERE booking_id = $1 AND is_active = true`,
      [b1.bookingId],
    );
    expect(Number(activeAfterCancel.rows[0]!.c)).toBe(0);

    // 2. Decline releases allocation
    const b2 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-06", 11),
        durationMinutes: 60,
        customerName: "Decline Player",
        customerEmail: "decline@example.test",
        customerPhone: "+639171110021",
      },
      "t05-idem-key-2",
      BASE_NOW,
    );
    await declinePendingBooking(pool, fixture.admin, b2.bookingId, 1, "Private clinic", BASE_NOW);
    const activeAfterDecline = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM allocations WHERE booking_id = $1 AND is_active = true`,
      [b2.bookingId],
    );
    expect(Number(activeAfterDecline.rows[0]!.c)).toBe(0);

    // 3. Expiry releases allocation and duplicate expiry sweep is a no-op
    const b3 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-06", 13),
        durationMinutes: 60,
        customerName: "Expire Player",
        customerEmail: "expire@example.test",
        customerPhone: "+639171110022",
      },
      "t05-idem-key-3",
      BASE_NOW,
    );
    const afterExp = new Date(new Date(b3.expiresAtIso).getTime() + 60_000);
    expect(await runExpiryCycle(pool, afterExp)).toBe(1);
    expect(await runExpiryCycle(pool, afterExp)).toBe(0);
  });

  it("T06 • FR07, 04: Every admin route denies anonymous, invalid session, missing CSRF, and player tokens; player tokens are strictly scoped", async () => {
    const [court1] = fixture.courtIds;

    const bookingA = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-07", 9),
        durationMinutes: 60,
        customerName: "Player A",
        customerEmail: "playera@example.test",
        customerPhone: "+639171110030",
      },
      "t06-idem-key-a",
      BASE_NOW,
    );
    const bookingB = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-07", 11),
        durationMinutes: 60,
        customerName: "Player B",
        customerEmail: "playerb@example.test",
        customerPhone: "+639171110031",
      },
      "t06-idem-key-b",
      BASE_NOW,
    );

    // Player token A cannot see B, and reference alone grants nothing
    const viewA = await getPrivateBookingStatus(pool, bookingA.rawToken, BASE_NOW);
    expect(viewA.id).toBe(bookingA.bookingId);
    expect(viewA.id).not.toBe(bookingB.bookingId);
    await expect(getPrivateBookingStatus(pool, bookingA.reference, BASE_NOW)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(getPrivateBookingStatus(pool, "invalid-token-value", BASE_NOW)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // Login valid admin to test CSRF protection on mutations
    const login = await loginAdmin(pool, "test-admin@dinkvision.local", "TestAdmin!2026", {});
    const dummyId = bookingA.bookingId;
    const ctx = { params: Promise.resolve({ id: dummyId }) };

    const adminChecks: Array<{
      name: string;
      call: (headers?: Record<string, string>) => Promise<Response>;
      isMutation: boolean;
    }> = [
      {
        name: "GET overview",
        isMutation: false,
        call: (h) => AdminOverviewRoute.GET(new NextRequest("http://localhost:3000/api/admin/overview", { headers: h })),
      },
      {
        name: "GET bookings",
        isMutation: false,
        call: (h) => AdminBookingsRoute.GET(new NextRequest("http://localhost:3000/api/admin/bookings", { headers: h })),
      },
      {
        name: "POST manual booking",
        isMutation: true,
        call: (h) => AdminBookingsRoute.POST(new NextRequest("http://localhost:3000/api/admin/bookings", { method: "POST", headers: h, body: "{}" })),
      },
      {
        name: "GET booking detail",
        isMutation: false,
        call: (h) => AdminBookingDetailRoute.GET(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}`, { headers: h }), ctx),
      },
      {
        name: "POST confirm",
        isMutation: true,
        call: (h) => AdminConfirmRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/confirm`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST decline",
        isMutation: true,
        call: (h) => AdminDeclineRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/decline`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST cancel",
        isMutation: true,
        call: (h) => AdminCancelRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/cancel`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST reschedule",
        isMutation: true,
        call: (h) => AdminRescheduleRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/reschedule`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST check-in",
        isMutation: true,
        call: (h) => AdminCheckInRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/check-in`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST undo-check-in",
        isMutation: true,
        call: (h) => AdminUndoCheckInRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/undo-check-in`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST complete",
        isMutation: true,
        call: (h) => AdminCompleteRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/complete`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST no-show",
        isMutation: true,
        call: (h) => AdminNoShowRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/no-show`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "GET courts",
        isMutation: false,
        call: (h) => AdminCourtsRoute.GET(new NextRequest("http://localhost:3000/api/admin/courts", { headers: h })),
      },
      {
        name: "PATCH court",
        isMutation: true,
        call: (h) => AdminCourtPatchRoute.PATCH(new NextRequest(`http://localhost:3000/api/admin/courts/${court1}`, { method: "PATCH", headers: h, body: "{}" }), { params: Promise.resolve({ id: court1 }) }),
      },
      {
        name: "GET blocks",
        isMutation: false,
        call: (h) => AdminBlocksRoute.GET(new NextRequest("http://localhost:3000/api/admin/blocks", { headers: h })),
      },
      {
        name: "GET closures",
        isMutation: false,
        call: (h) => AdminClosuresRoute.GET(new NextRequest("http://localhost:3000/api/admin/closures", { headers: h })),
      },
      {
        name: "GET settings",
        isMutation: false,
        call: (h) => AdminSettingsRoute.GET(new NextRequest("http://localhost:3000/api/admin/settings", { headers: h })),
      },
      {
        name: "GET notifications",
        isMutation: false,
        call: (h) => AdminNotificationsRoute.GET(new NextRequest("http://localhost:3000/api/admin/notifications", { headers: h })),
      },
      {
        name: "POST notif retry",
        isMutation: true,
        call: (h) => AdminNotifRetryRoute.POST(new NextRequest(`http://localhost:3000/api/admin/notifications/${dummyId}/retry`, { method: "POST", headers: h }), ctx),
      },
      {
        name: "GET audit",
        isMutation: false,
        call: (h) => AdminAuditRoute.GET(new NextRequest("http://localhost:3000/api/admin/audit", { headers: h })),
      },
      {
        name: "GET receipt",
        isMutation: false,
        call: (h) => AdminReceiptRoute.GET(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/receipt`, { headers: h }), ctx),
      },
      {
        name: "POST request-receipt",
        isMutation: true,
        call: (h) => AdminRequestReceiptRoute.POST(new NextRequest(`http://localhost:3000/api/admin/bookings/${dummyId}/request-receipt`, { method: "POST", headers: h, body: "{}" }), ctx),
      },
      {
        name: "POST payment-qr",
        isMutation: true,
        call: (h) => AdminPaymentQrRoute.POST(new NextRequest("http://localhost:3000/api/admin/settings/payment-qr", { method: "POST", headers: h })),
      },
      {
        name: "DELETE payment-qr",
        isMutation: true,
        call: (h) => AdminPaymentQrRoute.DELETE(new NextRequest("http://localhost:3000/api/admin/settings/payment-qr", { method: "DELETE", headers: h })),
      },
      {
        name: "GET retention",
        isMutation: false,
        call: (h) => AdminRetentionRoute.GET(new NextRequest("http://localhost:3000/api/admin/retention", { headers: h })),
      },
      {
        name: "POST retention",
        isMutation: true,
        call: (h) => AdminRetentionRoute.POST(new NextRequest("http://localhost:3000/api/admin/retention", { method: "POST", headers: h, body: "{}" })),
      },
    ];

    for (const check of adminChecks) {
      // 1. Anonymous
      expect((await check.call()).status, `${check.name} anon`).toBe(401);
      // 2. Invalid session cookie
      expect(
        (await check.call({ cookie: "dv_admin_session=forged_session_token" })).status,
        `${check.name} invalid session`,
      ).toBe(401);
      // 3. Player token used on admin route
      expect(
        (
          await check.call({
            cookie: `dv_booking_token=${bookingA.rawToken}; dv_admin_session=${bookingA.rawToken}`,
            authorization: `Bearer ${bookingA.rawToken}`,
          })
        ).status,
        `${check.name} player token`,
      ).toBe(401);
      // 4. Valid admin session without CSRF on mutations -> 403
      if (check.isMutation) {
        expect(
          (await check.call({ cookie: `dv_admin_session=${login.sessionToken}` })).status,
          `${check.name} missing csrf`,
        ).toBe(403);
      }
    }
  });

  it("T07 • FR02, 10: Manual vs online race, block vs booking race, and configuration changes reject active conflicts without silent invalidation", async () => {
    const [court1, court2] = fixture.courtIds;

    // 1. Manual vs online race on same slot
    const slotIso = manilaIso("2026-12-08", 10);
    const [onlineRes, manualRes] = await Promise.allSettled([
      createGuestBookingRequest(
        pool,
        {
          courtId: court1,
          startsAt: slotIso,
          durationMinutes: 60,
          customerName: "Online Racer",
          customerEmail: "online@example.test",
          customerPhone: "+639171110040",
        },
        "t07-online",
        BASE_NOW,
      ),
      createManualBooking(
        pool,
        fixture.admin,
        {
          courtId: court1,
          startsAt: slotIso,
          durationMinutes: 60,
          customerName: "Walk-in Racer",
          customerEmail: "walkin@example.test",
          customerPhone: "+639171110041",
        },
        BASE_NOW,
      ),
    ]);

    const winners = [onlineRes, manualRes].filter((r) => r.status === "fulfilled");
    const losers = [onlineRes, manualRes].filter((r) => r.status === "rejected");
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    // 2. Block creation vs booking race on Court 02
    const blockStart = manilaIso("2026-12-08", 14);
    const blockEnd = manilaIso("2026-12-08", 15);
    const [bookRace, blockRace] = await Promise.allSettled([
      createGuestBookingRequest(
        pool,
        {
          courtId: court2,
          startsAt: blockStart,
          durationMinutes: 60,
          customerName: "Court2 Racer",
          customerEmail: "c2@example.test",
          customerPhone: "+639171110042",
        },
        "t07-block-race",
        BASE_NOW,
      ),
      createCourtBlockAdmin(
        pool,
        fixture.admin,
        {
          courtId: court2,
          startsAt: blockStart,
          endsAt: blockEnd,
          reason: "Maintenance race",
        },
        BASE_NOW,
      ),
    ]);
    expect([bookRace, blockRace].filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect([bookRace, blockRace].filter((r) => r.status === "rejected")).toHaveLength(1);

    // 3. Disabling Court 01 with active future booking rejects with conflicts list
    await expect(
      updateCourtAdmin(pool, fixture.admin, court1, { rowVersion: 1, isActive: false }, BASE_NOW),
    ).rejects.toMatchObject({ code: "CONFIGURATION_CONFLICT" });

    // 4. Adding special closure over active booking rejects with conflicts list
    await expect(
      createSpecialClosureAdmin(
        pool,
        fixture.admin,
        {
          courtId: court1,
          closureDate: "2026-12-08",
          isClosed: true,
          reason: "Holiday test",
        },
        BASE_NOW,
      ),
    ).rejects.toMatchObject({ code: "CONFIGURATION_CONFLICT" });

    // 5. Updating venue hold duration bumps policy_version without altering existing pending bookings
    const pendingBefore = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-09", 10),
        durationMinutes: 60,
        customerName: "Policy Pin Player",
        customerEmail: "pin@example.test",
        customerPhone: "+639171110043",
      },
      "t07-idem-key-pin",
      BASE_NOW,
    );

    await updateVenueSettingsAdmin(
      pool,
      fixture.admin,
      {
        rowVersion: 1,
        name: PRD_DEFAULTS.venueName,
        timezone: "Asia/Manila",
        slotIntervalMinutes: 60,
        minDurationMinutes: 60,
        maxDurationMinutes: 120,
        bookingWindowDays: 30,
        minNoticeMinutes: 60,
        holdDurationMinutes: 10,
        approvalServiceHoursNote: "Daily 6 AM - 10 PM",
        adminNotificationEmail: "desk@dinkvision.local",
        paymentInstructions: "Scan GCash QR and upload your payment screenshot.",
        retentionDays: 90,
      },
      BASE_NOW,
    );

    const savedBooking = await pool.query<{ expires_at: Date; policy_version: number }>(
      `SELECT expires_at, policy_version FROM bookings WHERE id = $1`,
      [pendingBefore.bookingId],
    );
    expect(savedBooking.rows[0]!.policy_version).toBe(1);
    expect(savedBooking.rows[0]!.expires_at.toISOString()).toBe(pendingBefore.expiresAtIso);
  });

  it("T08 • FR06: Email failures/timeouts persist booking, expose failure for admin retry, recover cleanly, and suppress stale confirmations after cancellation", async () => {
    const [court1] = fixture.courtIds;

    const b1 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-10", 9),
        durationMinutes: 60,
        customerName: "Outage Player",
        customerEmail: "outage@example.test",
        customerPhone: "+639171110050",
      },
      "t08-idem-key-1",
      BASE_NOW,
    );

    // Force max_attempts = 2 for quick test and simulate failing/timeout provider
    await pool.query(`UPDATE notification_outbox SET max_attempts = 2 WHERE booking_id = $1`, [
      b1.bookingId,
    ]);

    let mode: "fail" | "timeout" | "ok" = "fail";
    const deliveredSubjects: string[] = [];
    const mockProvider: EmailProvider = {
      name: "mock-smtp",
      async send(input) {
        if (mode === "fail") throw new Error("SMTP 421 service unavailable");
        if (mode === "timeout") throw new Error("Socket timeout after 15000ms");
        deliveredSubjects.push(input.subject);
        return { provider: "mock-smtp", providerMessageId: `msg-${deliveredSubjects.length}` };
      },
    };

    // Attempt 1: fail -> RETRYING
    const r1 = await runOutboxCycle(pool, mockProvider, { retryBaseMs: 1 });
    expect(r1.retried).toBe(1);

    // Wait 10ms so next_attempt_at passes, Attempt 2: timeout -> FAILED
    await new Promise((r) => setTimeout(r, 15));
    await pool.query(`UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second'`);
    mode = "timeout";
    const r2 = await runOutboxCycle(pool, mockProvider, { retryBaseMs: 1 });
    expect(r2.failed).toBe(1);

    // Booking itself remains completely intact
    const b1Status = await getPrivateBookingStatus(pool, b1.rawToken, BASE_NOW);
    expect(b1Status.status).toBe("AWAITING_PAYMENT_PROOF");

    // Admin sees FAILED notification and triggers Retry after provider recovers
    const outboxRow = await pool.query<{ id: string; status: string; last_error: string }>(
      `SELECT id, status, last_error FROM notification_outbox WHERE booking_id = $1`,
      [b1.bookingId],
    );
    expect(outboxRow.rows[0]!.status).toBe("FAILED");
    expect(outboxRow.rows[0]!.last_error).toContain("timeout");

    await retryNotification(pool, fixture.admin, outboxRow.rows[0]!.id);
    mode = "ok";
    const r3 = await runOutboxCycle(pool, mockProvider, { retryBaseMs: 1 });
    expect(r3.sent).toBe(1);

    // Stale confirmation suppression: confirm b2 then immediately cancel b2 before worker runs
    const b2 = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-10", 11),
        durationMinutes: 60,
        customerName: "Cancel Fast Player",
        customerEmail: "fast@example.test",
        customerPhone: "+639171110051",
      },
      "t08-idem-key-2",
      BASE_NOW,
    );
    await confirmPendingBooking(pool, fixture.admin, b2.bookingId, 1, BASE_NOW, {
      overrideReason: "Immediate cancel test",
    });
    await cancelBooking(pool, fixture.admin, b2.bookingId, 2, "Cancelled immediately", BASE_NOW);

    deliveredSubjects.length = 0;
    const r4 = await runOutboxCycle(pool, mockProvider, { retryBaseMs: 1 });
    // BOOKING_SUBMITTED and BOOKING_CONFIRMED must be suppressed; only BOOKING_CANCELLED sent
    expect(r4.suppressed).toBe(2);
    expect(r4.sent).toBe(1);
    expect(deliveredSubjects).toHaveLength(1);
    expect(deliveredSubjects[0]).toContain("cancelled");
  });

  it("T09 • FR01-04: Manila day boundaries, 30-day window, 60m notice, and cross-midnight rejection work independently of process TZ", async () => {
    const prevTz = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      const [court1] = fixture.courtIds;

      // 2026-12-01T16:30:00Z = Dec 2 00:30 Asia/Manila (and Dec 1 08:30 America/Los_Angeles)
      const manilaMidnightPlus = new Date("2026-12-01T16:30:00.000Z");

      // Notice boundary: 59 min ahead fails, 60 min ahead succeeds (at 08:00 Dec 2 Manila)
      const dec2_08am = manilaIso("2026-12-02", 8);
      const nowAt0701 = new Date(new Date(dec2_08am).getTime() - 59 * 60_000);
      await expect(
        createGuestBookingRequest(
          pool,
          {
            courtId: court1,
            startsAt: dec2_08am,
            durationMinutes: 60,
            customerName: "Notice Short",
            customerEmail: "ns@example.test",
            customerPhone: "+639171110060",
          },
          "t09-idem-short",
          nowAt0701,
        ),
      ).rejects.toBeInstanceOf(ValidationError);

      const nowAt0700 = new Date(new Date(dec2_08am).getTime() - 60 * 60_000);
      const okNotice = await createGuestBookingRequest(
        pool,
        {
          courtId: court1,
          startsAt: dec2_08am,
          durationMinutes: 60,
          customerName: "Notice Exact",
          customerEmail: "ne@example.test",
          customerPhone: "+639171110069",
        },
        "t09-idem-exact60",
        nowAt0700,
      );
      expect(okNotice.status).toBe("AWAITING_PAYMENT_PROOF");

      // 30-day window from Dec 2 Manila -> Jan 1 2027 allowed, Jan 2 2027 rejected
      const day30 = DateTime.fromISO("2026-12-02", { zone: "Asia/Manila" }).plus({ days: 30 }).toISODate()!;
      const day31 = DateTime.fromISO("2026-12-02", { zone: "Asia/Manila" }).plus({ days: 31 }).toISODate()!;

      const okDay30 = await createGuestBookingRequest(
        pool,
        {
          courtId: court1,
          startsAt: manilaIso(day30, 10),
          durationMinutes: 60,
          customerName: "Day 30",
          customerEmail: "d30@example.test",
          customerPhone: "+639171110061",
        },
        "t09-idem-day30",
        manilaMidnightPlus,
      );
      expect(okDay30.status).toBe("AWAITING_PAYMENT_PROOF");

      await expect(
        createGuestBookingRequest(
          pool,
          {
            courtId: court1,
            startsAt: manilaIso(day31, 10),
            durationMinutes: 60,
            customerName: "Day 31",
            customerEmail: "d31@example.test",
            customerPhone: "+639171110062",
          },
          "t09-idem-day31",
          manilaMidnightPlus,
        ),
      ).rejects.toBeInstanceOf(ValidationError);

      // Cross-midnight rejection even when hours open up to 24:00 (23:00 for 2h = 01:00 next day)
      await pool.query(
        `UPDATE court_weekly_hours SET close_time = '23:59:00' WHERE court_id = $1`,
        [court1],
      );
      await expect(
        createGuestBookingRequest(
          pool,
          {
            courtId: court1,
            startsAt: manilaIso("2026-12-02", 23),
            durationMinutes: 120,
            customerName: "Cross Midnight",
            customerEmail: "mid@example.test",
            customerPhone: "+639171110063",
          },
          "t09-idem-midnight",
          manilaMidnightPlus,
        ),
      ).rejects.toMatchObject({ message: expect.stringContaining("midnight") });
    } finally {
      process.env.TZ = prevTz;
    }
  });

  it("T10 • FR11-12: Attendance guards, no-show allocation retention until end, calendar KPI counts, and immutable audit_events", async () => {
    const [court1] = fixture.courtIds;

    const b = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-01", 10),
        durationMinutes: 60,
        customerName: "Attendance Player",
        customerEmail: "att@example.test",
        customerPhone: "+639171110070",
      },
      "t10-idem-key-1",
      BASE_NOW, // 08:00 Manila
    );
    await confirmPendingBooking(pool, fixture.admin, b.bookingId, 1, BASE_NOW, {
      overrideReason: "Attendance desk test",
    });

    // Cannot mark no-show or completed before start
    await expect(
      markNoShowBooking(pool, fixture.admin, b.bookingId, 2, BASE_NOW),
    ).rejects.toMatchObject({ code: "BOOKING_NOT_STARTED" });
    await expect(
      completeBooking(pool, fixture.admin, b.bookingId, 2, BASE_NOW),
    ).rejects.toMatchObject({ code: "BOOKING_NOT_ENDED" });

    // Check in -> blocks no-show until audited correction
    await checkInBooking(pool, fixture.admin, b.bookingId, 2, new Date(manilaIso("2026-12-01", 10, 5)));
    await expect(
      markNoShowBooking(pool, fixture.admin, b.bookingId, 3, new Date(manilaIso("2026-12-01", 10, 10))),
    ).rejects.toMatchObject({ code: "ALREADY_CHECKED_IN" });

    // Audited undo check-in -> now allow no-show, retaining allocation until scheduled end (11:00)
    await undoCheckInBooking(
      pool,
      fixture.admin,
      b.bookingId,
      3,
      "Wrong player checked in",
      new Date(manilaIso("2026-12-01", 10, 12)),
    );
    const noShow = await markNoShowBooking(
      pool,
      fixture.admin,
      b.bookingId,
      4,
      new Date(manilaIso("2026-12-01", 10, 15)),
    );
    expect(noShow.status).toBe("NO_SHOW");

    // Verify no-show retains active allocation until 11:00
    const activeAlloc = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM allocations WHERE booking_id = $1 AND is_active = true`,
      [b.bookingId],
    );
    expect(Number(activeAlloc.rows[0]!.c)).toBe(1);

    // Calendar counts & audit events match DB
    const view = await getAdminBookingsView(pool, {
      date: "2026-12-01",
      view: "day",
      nowOverride: new Date(manilaIso("2026-12-01", 10, 20)),
    });
    expect(view.kpis.confirmedSelectedDayCount).toBe(0); // now NO_SHOW
    expect(view.kpis.courtsAvailableNow).toBe(2); // Court 01 held by NO_SHOW until end; Court 02 & 03 free

    // Append-only audit trigger check
    await expect(
      pool.query(`UPDATE audit_events SET reason = 'tampered' WHERE booking_id = $1`, [b.bookingId]),
    ).rejects.toThrow(/append-only/i);
    await expect(
      pool.query(`DELETE FROM audit_events WHERE booking_id = $1`, [b.bookingId]),
    ).rejects.toThrow(/append-only/i);
  });

  it("T12 • Recovery: Crash/rollback recovery, worker restart recovery, and encrypted backup -> isolated restore verification", async () => {
    const [court1] = fixture.courtIds;

    // 1. Simulate in-flight crash (transaction rolls back mid-write) -> zero partial rows left
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO bookings (
           venue_id, court_id, reference, customer_name, customer_email, customer_phone,
           starts_at, ends_at, status, source, expires_at, policy_version
         ) VALUES ($1, $2, 'DV-CRASH', 'Crash User', 'crash@example.test', '+639171110080',
           $3, $4, 'PENDING', 'GUEST_WEB', $5, 1)`,
        [
          fixture.venueId,
          court1,
          manilaIso("2026-12-12", 10),
          manilaIso("2026-12-12", 11),
          new Date(BASE_NOW.getTime() + 1800_000),
        ],
      );
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    const crashCheck = await pool.query(`SELECT id FROM bookings WHERE reference = 'DV-CRASH'`);
    expect(crashCheck.rows).toHaveLength(0);

    // 2. Retry booking cleanly with idempotency key, then simulate worker restart draining expired hold & outbox
    const booked = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-12", 10),
        durationMinutes: 60,
        customerName: "Recovered Player",
        customerEmail: "recovered@example.test",
        customerPhone: "+639171110081",
      },
      "t12-recover-key",
      BASE_NOW,
    );
    const replay = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-12", 10),
        durationMinutes: 60,
        customerName: "Recovered Player",
        customerEmail: "recovered@example.test",
        customerPhone: "+639171110081",
      },
      "t12-recover-key",
      BASE_NOW,
    );
    expect(replay.bookingId).toBe(booked.bookingId);

    await uploadBookingReceipt(
      pool,
      booked.rawToken,
      { buffer: TEST_PNG, originalFilename: "t12-receipt.png", paymentReference: "GCASH-T12" },
      BASE_NOW,
    );

    // 3. Encrypted backup + isolated restore into dinkvision_restore_test
    const backup = createEncryptedBackup({
      databaseName: "dinkvision_test",
      fileName: "t12_regression_backup.sql.enc",
    });
    expect(fs.existsSync(backup.filePath)).toBe(true);

    const restored = await restoreAndVerifyEncryptedBackup({
      filePath: backup.filePath,
      targetDbName: "dinkvision_restore_test",
      verifyAdminEmail: "test-admin@dinkvision.local",
      verifyAdminPassword: "TestAdmin!2026",
    });
    expect(restored.counts.venues).toBe(1);
    expect(restored.counts.courts).toBe(3);
    expect(restored.counts.bookings).toBe(1);
    expect(restored.counts.bookingReceipts).toBe(1);
    expect(restored.exclusionConstraintPresent).toBe(true);
    expect(restored.auditTriggerPresent).toBe(true);
    expect(restored.adminAuthVerified).toBe(true);

    // Cleanup test backup artifact
    fs.rmSync(backup.filePath, { force: true });
    fs.rmSync(backup.checksumPath, { force: true });
  });

  it("T13 • Payment receipt upload, magic-byte validation, hold expiry stop, re-upload bounce-back, override audit, binary isolation, and custom QR", async () => {
    const [court1] = fixture.courtIds;

    const reqA = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-13", 10),
        durationMinutes: 60,
        customerName: "Receipt Player A",
        customerEmail: "receipta@example.test",
        customerPhone: "+639171110090",
      },
      "t13-idem-key-a",
      BASE_NOW,
    );
    const reqB = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-13", 12),
        durationMinutes: 60,
        customerName: "Receipt Player B",
        customerEmail: "receiptb@example.test",
        customerPhone: "+639171110091",
      },
      "t13-idem-key-b",
      BASE_NOW,
    );

    expect(reqA.status).toBe("AWAITING_PAYMENT_PROOF");
    const beforeReceiptStatus = await getPrivateBookingStatus(pool, reqA.rawToken, BASE_NOW);
    expect(beforeReceiptStatus.canRequestCancellation).toBe(true);

    // 1. Disguised non-image (.png extension, plain text bytes), empty file, and >5 MB file reject cleanly
    await expect(
      uploadBookingReceipt(
        pool,
        reqA.rawToken,
        { buffer: Buffer.from("not a real png image"), originalFilename: "fake.png" },
        BASE_NOW,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      uploadBookingReceipt(
        pool,
        reqA.rawToken,
        { buffer: Buffer.alloc(0), originalFilename: "empty.png" },
        BASE_NOW,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      uploadBookingReceipt(
        pool,
        reqA.rawToken,
        {
          buffer: Buffer.concat([TEST_PNG, Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES + 1 - TEST_PNG.byteLength)]),
          originalFilename: "oversize.png",
        },
        BASE_NOW,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    // 2. Accept WEBP header, JPEG (/gcash-reference.jpeg), and PNG; verify transition -> PENDING & expiry stopped
    const sampleWebp = Buffer.concat([
      Buffer.from("RIFF"),
      Buffer.from([0x10, 0x00, 0x00, 0x00]),
      Buffer.from("WEBP"),
      Buffer.from("VP8 "),
      Buffer.alloc(12),
    ]);
    const uploaded1 = await uploadBookingReceipt(
      pool,
      reqA.rawToken,
      {
        buffer: sampleWebp,
        originalFilename: "first-receipt.webp",
        paymentReference: "GCASH-1111",
      },
      BASE_NOW,
    );
    expect(uploaded1.status).toBe("PENDING");
    expect(uploaded1.expiresAtIso).toBeNull();
    expect(uploaded1.currentReceipt?.mimeType).toBe("image/webp");
    expect(uploaded1.currentReceipt?.paymentReference).toBe("GCASH-1111");
    expect(uploaded1.receiptHistoryCount).toBe(1);
    expect(uploaded1.canRequestCancellation).toBe(false);
    await expect(
      requestBookingCancellation(pool, reqA.rawToken, "Changed mind after paying", BASE_NOW),
    ).rejects.toMatchObject({ code: "RECEIPT_ALREADY_SUBMITTED" });

    // Verify both RECEIPT_UPLOADED (player) and RECEIPT_UPLOADED_ADMIN (admin email) were queued
    const notifRes = await pool.query<{ event_type: string; recipient_email: string }>(
      `SELECT event_type, recipient_email
       FROM notification_outbox
       WHERE booking_id = $1
       ORDER BY created_at ASC`,
      [reqA.bookingId],
    );
    expect(notifRes.rows.map((r) => r.event_type)).toEqual(
      expect.arrayContaining(["BOOKING_SUBMITTED", "RECEIPT_UPLOADED", "RECEIPT_UPLOADED_ADMIN"]),
    );

    // Advancing +120 minutes and running expiry worker must NOT expire paid PENDING booking
    const plus120m = new Date(BASE_NOW.getTime() + 120 * 60_000);
    await runExpiryCycle(pool, plus120m);
    const stillPending = await getPrivateBookingStatus(pool, reqA.rawToken, plus120m);
    expect(stillPending.status).toBe("PENDING");

    // 3. Replace receipt while still PENDING -> marks previous superseded and stores new current JPEG
    const gcashPath = path.join(process.cwd(), "public", "gcash-reference.jpeg");
    const jpegBytes = fs.existsSync(gcashPath) ? fs.readFileSync(gcashPath) : TEST_PNG;
    const uploaded2 = await uploadBookingReceipt(
      pool,
      reqA.rawToken,
      {
        buffer: jpegBytes,
        originalFilename: "clear-gcash.jpeg",
        paymentReference: "GCASH-2222",
      },
      new Date(BASE_NOW.getTime() + 60_000),
    );
    expect(uploaded2.status).toBe("PENDING");
    expect(uploaded2.currentReceipt?.id).not.toBe(uploaded1.currentReceipt?.id);
    expect(uploaded2.receiptHistoryCount).toBe(2);

    const adminDetail = await getAdminBookingDetail(pool, reqA.bookingId);
    expect(adminDetail.receipts).toHaveLength(2);
    expect(adminDetail.receipts[0]!.isCurrent).toBe(true);
    expect(adminDetail.receipts[1]!.isCurrent).toBe(false);
    expect(adminDetail.receipts[1]!.supersededAtIso).not.toBeNull();

    // 4. Route-level binary isolation & cache headers
    const currentReceiptId = uploaded2.currentReceipt!.id;
    const anonPublicRes = await PublicReceiptRoute.GET(
      new NextRequest(
        `http://localhost:3000/api/public/bookings/receipt?receiptId=${currentReceiptId}`,
        { headers: { "x-forwarded-for": "10.77.0.1" } },
      ),
    );
    expect(anonPublicRes.status).toBe(404);

    const crossBookingRes = await PublicReceiptRoute.GET(
      new NextRequest(
        `http://localhost:3000/api/public/bookings/receipt?receiptId=${currentReceiptId}`,
        {
          headers: {
            cookie: `${PRD_DEFAULTS.bookingSessionCookieName}=${reqB.rawToken}`,
            "x-forwarded-for": "10.77.0.2",
          },
        },
      ),
    );
    expect(crossBookingRes.status).toBe(404);

    const validPublicRes = await PublicReceiptRoute.GET(
      new NextRequest(
        `http://localhost:3000/api/public/bookings/receipt?receiptId=${currentReceiptId}`,
        {
          headers: {
            cookie: `${PRD_DEFAULTS.bookingSessionCookieName}=${reqA.rawToken}`,
            "x-forwarded-for": "10.77.0.3",
          },
        },
      ),
    );
    expect(validPublicRes.status).toBe(200);
    expect(validPublicRes.headers.get("cache-control")).toContain("no-store");
    expect(validPublicRes.headers.get("cache-control")).toContain("private");
    expect(validPublicRes.headers.get("x-content-type-options")).toBe("nosniff");
    const returnedPublicBytes = Buffer.from(await validPublicRes.arrayBuffer());
    expect(returnedPublicBytes.equals(jpegBytes)).toBe(true);

    const login = await loginAdmin(pool, "test-admin@dinkvision.local", "TestAdmin!2026", {});
    const validAdminRes = await AdminReceiptRoute.GET(
      new NextRequest(
        `http://localhost:3000/api/admin/bookings/${reqA.bookingId}/receipt?receiptId=${currentReceiptId}`,
        { headers: { cookie: `${PRD_DEFAULTS.adminSessionCookieName}=${login.sessionToken}` } },
      ),
      { params: Promise.resolve({ id: reqA.bookingId }) },
    );
    expect(validAdminRes.status).toBe(200);
    expect(validAdminRes.headers.get("cache-control")).toContain("no-store");
    expect(validAdminRes.headers.get("x-content-type-options")).toBe("nosniff");
    const servicePriv = await getPrivateBookingReceiptBinary(pool, reqA.rawToken, currentReceiptId, BASE_NOW);
    const serviceAdmin = await getAdminBookingReceiptBinary(pool, reqA.bookingId, currentReceiptId);
    expect(servicePriv.fileData.equals(serviceAdmin.fileData)).toBe(true);

    // 5. Admin bounce-back ("Request new receipt") -> restores AWAITING_PAYMENT_PROOF + fresh expiry, retains allocation
    const bounced = await requestReceiptReupload(
      pool,
      fixture.admin,
      reqA.bookingId,
      3,
      "Receipt is blurry, please upload clear screenshot.",
      new Date(BASE_NOW.getTime() + 120_000),
    );
    expect(bounced.status).toBe("AWAITING_PAYMENT_PROOF");
    expect(bounced.expiresAtIso).not.toBeNull();
    expect(bounced.decisionReason).toContain("blurry");
    const bouncedPrivateStatus = await getPrivateBookingStatus(
      pool,
      reqA.rawToken,
      new Date(BASE_NOW.getTime() + 125_000),
    );
    expect(bouncedPrivateStatus.canRequestCancellation).toBe(false);
    await expect(
      requestBookingCancellation(
        pool,
        reqA.rawToken,
        "Cancel during re-upload bounce-back",
        new Date(BASE_NOW.getTime() + 125_000),
      ),
    ).rejects.toMatchObject({ code: "RECEIPT_ALREADY_SUBMITTED" });

    // Confirmed booking with an uploaded receipt also keeps cancellation requests disabled
    const reqPaidConfirmed = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-13", 16),
        durationMinutes: 60,
        customerName: "Paid Confirm Player",
        customerEmail: "paidconfirm@example.test",
        customerPhone: "+639171110099",
      },
      "t13-idem-key-paid-confirm",
      BASE_NOW,
    );
    await uploadBookingReceipt(
      pool,
      reqPaidConfirmed.rawToken,
      { buffer: TEST_PNG, originalFilename: "paid-confirm.png", paymentReference: "GCASH-PC" },
      BASE_NOW,
    );
    const confirmedPaid = await confirmPendingBooking(
      pool,
      fixture.admin,
      reqPaidConfirmed.bookingId,
      2,
      BASE_NOW,
    );
    expect(confirmedPaid.status).toBe("CONFIRMED");
    const confirmedPaidStatus = await getPrivateBookingStatus(
      pool,
      reqPaidConfirmed.rawToken,
      BASE_NOW,
    );
    expect(confirmedPaidStatus.canRequestCancellation).toBe(false);
    await expect(
      requestBookingCancellation(pool, reqPaidConfirmed.rawToken, "Cancel after confirm", BASE_NOW),
    ).rejects.toMatchObject({ code: "RECEIPT_ALREADY_SUBMITTED" });

    // Expiring past fresh hold releases allocation
    const pastBounceExpiry = new Date(new Date(bounced.expiresAtIso!).getTime() + 5000);
    expect(await runExpiryCycle(pool, pastBounceExpiry)).toBe(1);
    const bouncedAfterExpiry = await getPrivateBookingStatus(pool, reqA.rawToken, pastBounceExpiry);
    expect(bouncedAfterExpiry.status).toBe("EXPIRED");

    // 6. Admin confirm without receipt requires overrideReason and audits BOOKING_CONFIRMED_WITHOUT_RECEIPT
    const reqC = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-12-13", 14),
        durationMinutes: 60,
        customerName: "Override Player C",
        customerEmail: "overridec@example.test",
        customerPhone: "+639171110092",
      },
      "t13-idem-key-c",
      BASE_NOW,
    );

    await expect(
      confirmPendingBooking(pool, fixture.admin, reqC.bookingId, 1, BASE_NOW),
    ).rejects.toBeInstanceOf(ValidationError);

    const overridden = await confirmPendingBooking(pool, fixture.admin, reqC.bookingId, 1, BASE_NOW, {
      overrideReason: "Verified cash at reception desk",
    });
    expect(overridden.status).toBe("CONFIRMED");
    const overrideDetail = await getAdminBookingDetail(pool, reqC.bookingId);
    expect(overrideDetail.history.some((h) => h.action === "BOOKING_CONFIRMED_WITHOUT_RECEIPT")).toBe(true);

    // 7. Custom venue QR upload & reset fallback
    const defaultQrRes = await PublicPaymentQrRoute.GET();
    expect(defaultQrRes.status).toBe(200);
    expect(defaultQrRes.headers.get("content-type")).toBe("image/jpeg");

    const updatedPolicy = await uploadVenuePaymentQrAdmin(
      pool,
      fixture.admin,
      { buffer: TEST_PNG, originalFilename: "custom-qr.png" },
    );
    expect(updatedPolicy.hasCustomPaymentQr).toBe(true);
    expect(updatedPolicy.paymentQrUrl).toContain("/api/public/venue/payment-qr");

    const customQrRes = await PublicPaymentQrRoute.GET();
    expect(customQrRes.status).toBe(200);
    expect(customQrRes.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await customQrRes.arrayBuffer()).equals(TEST_PNG)).toBe(true);

    const resetPolicy = await resetVenuePaymentQrAdmin(pool, fixture.admin);
    expect(resetPolicy.hasCustomPaymentQr).toBe(false);
    expect(resetPolicy.paymentQrUrl).toBe("/gcash-reference.jpeg");
  });

  it("T14 • Customer data retention: 30-day default, dry-run preview, in-place PII/receipt/token/outbox scrubbing, unmarked past handling, window boundaries, and clean audit_events", async () => {
    const [court1, court2, court3] = fixture.courtIds;

    // 1. Verify default 30-day retention policy on newly provisioned venue
    const initialStatus = await getRetentionStatusSummary(pool, BASE_NOW);
    expect(initialStatus.retentionDays).toBe(30);
    expect(initialStatus.eligibleBookingsCount).toBe(0);

    // Past reference point: Oct 30, 2026 08:00 Manila (32 days before BASE_NOW Dec 01, 2026 08:00 Manila)
    const oct30Now = new Date("2026-10-30T00:00:00.000Z");

    // Past Booking 1 (>30d ended): COMPLETED with receipt + cancellation note + failed outbox
    const oldCompleted = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-10-31", 9),
        durationMinutes: 60,
        customerName: "Pii Target Alpha",
        customerEmail: "alpha.secret@example.test",
        customerPhone: "+639179990001",
      },
      "t14-old-completed",
      oct30Now,
    );
    await requestBookingCancellation(
      pool,
      oldCompleted.rawToken,
      "Secret medical note Alpha",
      oct30Now,
    );
    await uploadBookingReceipt(
      pool,
      oldCompleted.rawToken,
      {
        buffer: TEST_PNG,
        originalFilename: "alpha-gcash.png",
        paymentReference: "SECRET-GCASH-REF-ALPHA",
      },
      oct30Now,
    );
    await confirmPendingBooking(pool, fixture.admin, oldCompleted.bookingId, 3, oct30Now);
    await completeBooking(
      pool,
      fixture.admin,
      oldCompleted.bookingId,
      4,
      new Date(manilaIso("2026-10-31", 11)),
    );
    const failedNotifRes = await pool.query<{ id: string }>(
      `UPDATE notification_outbox
       SET status = 'FAILED', last_error = 'Simulated past SMTP outage'
       WHERE booking_id = $1 AND event_type = 'BOOKING_CONFIRMED'
       RETURNING id`,
      [oldCompleted.bookingId],
    );
    const failedNotifId = failedNotifRes.rows[0]!.id;

    // Past Booking 2 (>30d ended): Unmarked CONFIRMED (staff never marked Completed/No-show)
    const oldUnmarkedConfirmed = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-10-31", 11),
        durationMinutes: 60,
        customerName: "Pii Target Beta",
        customerEmail: "beta.secret@example.test",
        customerPhone: "+639179990002",
      },
      "t14-old-unmarked",
      oct30Now,
    );
    await uploadBookingReceipt(
      pool,
      oldUnmarkedConfirmed.rawToken,
      {
        buffer: TEST_PNG,
        originalFilename: "beta-gcash.png",
        paymentReference: "SECRET-GCASH-REF-BETA",
      },
      oct30Now,
    );
    await confirmPendingBooking(pool, fixture.admin, oldUnmarkedConfirmed.bookingId, 2, oct30Now);

    // Past Booking 3 (>30d ended): Stuck AWAITING_PAYMENT_PROOF on Court 03 (untouched by inline expiry)
    const oldStuckAwaiting = await createGuestBookingRequest(
      pool,
      {
        courtId: court3,
        startsAt: manilaIso("2026-10-31", 14),
        durationMinutes: 60,
        customerName: "Pii Target Gamma",
        customerEmail: "gamma.secret@example.test",
        customerPhone: "+639179990003",
      },
      "t14-old-awaiting",
      oct30Now,
    );

    // Protected Booking 4 (29 days ago — inside 30-day retention window, must NOT be scrubbed)
    const nov01Now = new Date("2026-11-01T00:00:00.000Z");
    const recent29d = await createGuestBookingRequest(
      pool,
      {
        courtId: court1,
        startsAt: manilaIso("2026-11-02", 9),
        durationMinutes: 60,
        customerName: "Recent Protected Player",
        customerEmail: "recent.keep@example.test",
        customerPhone: "+639178880004",
      },
      "t14-recent-29d",
      nov01Now,
    );
    await uploadBookingReceipt(
      pool,
      recent29d.rawToken,
      {
        buffer: TEST_PNG,
        originalFilename: "recent-keep.png",
        paymentReference: "KEEP-GCASH-29D",
      },
      nov01Now,
    );
    await confirmPendingBooking(pool, fixture.admin, recent29d.bookingId, 2, nov01Now);
    await completeBooking(
      pool,
      fixture.admin,
      recent29d.bookingId,
      3,
      new Date(manilaIso("2026-11-02", 11)),
    );

    // Protected Booking 5 (Future reservation tomorrow — must NOT be scrubbed)
    const upcomingTomorrow = await createGuestBookingRequest(
      pool,
      {
        courtId: court2,
        startsAt: manilaIso("2026-12-02", 10),
        durationMinutes: 60,
        customerName: "Future Protected Player",
        customerEmail: "future.keep@example.test",
        customerPhone: "+639178880005",
      },
      "t14-future-keep",
      BASE_NOW,
    );
    await uploadBookingReceipt(
      pool,
      upcomingTomorrow.rawToken,
      {
        buffer: TEST_PNG,
        originalFilename: "future-keep.png",
        paymentReference: "KEEP-GCASH-FUTURE",
      },
      BASE_NOW,
    );

    // 2. Dry-run preview calculates exact counts without mutating database
    const preview = await getRetentionStatusSummary(pool, BASE_NOW);
    expect(preview.eligibleBookingsCount).toBe(3);
    expect(preview.eligibleReceiptsCount).toBe(2);
    expect(preview.eligibleTokensCount).toBe(3);

    const dryRunRes = await runCustomerDataRetention(pool, {
      dryRun: true,
      triggerSource: "CLI",
      nowOverride: BASE_NOW,
    });
    expect(dryRunRes.dryRun).toBe(true);
    expect(dryRunRes.bookingsAnonymized).toBe(3);
    expect(dryRunRes.receiptsDeleted).toBe(2);

    const alphaBeforeSweep = await getAdminBookingDetail(pool, oldCompleted.bookingId);
    expect(alphaBeforeSweep.booking.customerName).toBe("Pii Target Alpha");
    expect(alphaBeforeSweep.receipts).toHaveLength(1);

    // 3. Execute retention sweep -> scrubs the 3 expired bookings atomically
    const sweepRes = await runCustomerDataRetention(pool, {
      triggerSource: "ADMIN",
      actorId: fixture.admin.adminUserId,
      triggeredByLabel: fixture.admin.email,
      nowOverride: BASE_NOW,
    });
    expect(sweepRes.dryRun).toBe(false);
    expect(sweepRes.bookingsAnonymized).toBe(3);
    expect(sweepRes.receiptsDeleted).toBe(2);
    expect(sweepRes.tokensDeleted).toBe(3);
    expect(sweepRes.allocationsReleased).toBe(2);

    // 4. Verify in-place anonymization, status preservation, receipt & token deletion, and outbox scrubbing
    const alphaAfter = await getAdminBookingDetail(pool, oldCompleted.bookingId);
    expect(alphaAfter.booking.status).toBe("COMPLETED");
    expect(alphaAfter.booking.reference).toBe(oldCompleted.reference);
    expect(alphaAfter.booking.customerName).toBe(ANONYMIZED_CUSTOMER_NAME);
    expect(alphaAfter.booking.customerEmail).toBe(ANONYMIZED_CUSTOMER_EMAIL);
    expect(alphaAfter.booking.customerPhone).toBe(ANONYMIZED_CUSTOMER_PHONE);
    expect(alphaAfter.booking.cancellationRequestNote).toBeNull();
    expect(alphaAfter.booking.anonymizedAtIso).not.toBeNull();
    expect(alphaAfter.receipts).toHaveLength(0);

    const betaAfter = await getAdminBookingDetail(pool, oldUnmarkedConfirmed.bookingId);
    expect(betaAfter.booking.status).toBe("CONFIRMED");
    expect(betaAfter.booking.anonymizedAtIso).not.toBeNull();
    const betaActiveAlloc = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM allocations WHERE booking_id = $1 AND is_active = true`,
      [oldUnmarkedConfirmed.bookingId],
    );
    expect(Number(betaActiveAlloc.rows[0]!.c)).toBe(0);

    const gammaAfter = await getAdminBookingDetail(pool, oldStuckAwaiting.bookingId);
    expect(gammaAfter.booking.status).toBe("EXPIRED");
    expect(gammaAfter.booking.anonymizedAtIso).not.toBeNull();

    // Old private links and receipt binaries return 404
    await expect(
      getPrivateBookingStatus(pool, oldCompleted.rawToken, BASE_NOW),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getAdminBookingReceiptBinary(pool, oldCompleted.bookingId),
    ).rejects.toBeInstanceOf(NotFoundError);

    // Scrubbed failed notification is SUPPRESSED and rejects admin retry
    await expect(
      retryNotification(pool, fixture.admin, failedNotifId),
    ).rejects.toMatchObject({ code: "BOOKING_ANONYMIZED" });

    const outboxDump = await pool.query(
      `SELECT recipient_email, payload, encrypted_private_url, status
       FROM notification_outbox
       WHERE booking_id = ANY($1::uuid[])`,
      [[oldCompleted.bookingId, oldUnmarkedConfirmed.bookingId, oldStuckAwaiting.bookingId]],
    );
    const outboxJson = JSON.stringify(outboxDump.rows);
    expect(outboxJson).not.toContain("Pii Target");
    expect(outboxJson).not.toContain("alpha.secret");
    expect(outboxJson).not.toContain("beta.secret");
    expect(outboxJson).not.toContain("gamma.secret");
    expect(outboxJson).not.toContain("SECRET-GCASH-REF");
    expect(outboxJson).not.toContain("Secret medical note");

    // Admin search for old PII returns zero results
    const searchByOldName = await getAdminBookingsView(pool, {
      date: "2026-10-31",
      view: "day",
      search: "Pii Target",
      nowOverride: BASE_NOW,
    });
    expect(searchByOldName.searchResults).toEqual([]);

    // 5. Verify 29-day-old and upcoming bookings remain completely intact
    const recentAfter = await getAdminBookingDetail(pool, recent29d.bookingId);
    expect(recentAfter.booking.customerName).toBe("Recent Protected Player");
    expect(recentAfter.booking.customerEmail).toBe("recent.keep@example.test");
    expect(recentAfter.booking.anonymizedAtIso).toBeNull();
    expect(recentAfter.receipts).toHaveLength(1);

    const futurePriv = await getPrivateBookingStatus(pool, upcomingTomorrow.rawToken, BASE_NOW);
    expect(futurePriv.status).toBe("PENDING");
    expect(futurePriv.currentReceipt?.paymentReference).toBe("KEEP-GCASH-FUTURE");

    // 6. Immediate repeat sweep is an idempotent no-op
    const repeatRes = await runCustomerDataRetention(pool, {
      triggerSource: "WORKER",
      nowOverride: BASE_NOW,
    });
    expect(repeatRes.bookingsAnonymized).toBe(0);

    // 7. Immutable audit_events contains batch summary and zero player PII / guest notes
    const auditDump = await pool.query(`SELECT * FROM audit_events`);
    const auditSerialized = JSON.stringify(auditDump.rows);
    expect(auditSerialized).toContain("CUSTOMER_DATA_RETENTION_SWEEP");
    expect(auditSerialized).not.toContain("Pii Target");
    expect(auditSerialized).not.toContain("alpha.secret");
    expect(auditSerialized).not.toContain("9990001");
    expect(auditSerialized).not.toContain("SECRET-GCASH-REF");
    expect(auditSerialized).not.toContain("Secret medical note");
  });
});
