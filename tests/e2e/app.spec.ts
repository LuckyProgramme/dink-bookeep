import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { DateTime } from "luxon";

const SCREENSHOT_DIR = path.resolve(process.cwd(), "docs/screenshots");
const MAILPIT_API = "http://127.0.0.1:8025/api/v1/messages";

async function assertNoHorizontalOverflow(page: import("@playwright/test").Page, label: string) {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth - window.innerWidth;
  });
  expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
}

async function assertNoSeriousA11yViolations(page: import("@playwright/test").Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  expect(
    severe,
    `${label} axe violations: ${JSON.stringify(severe.map((s) => ({ id: s.id, help: s.help })))}`,
  ).toEqual([]);
}

test.describe("DinkVision E2E & T11 UI/Accessibility Matrix", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test("Desktop, Tablet & Mobile player booking, Mailpit delivery, conflict recovery, offline, keyboard, and admin operations", async ({
    page,
    context,
    request,
  }) => {
    const tomorrowStr = DateTime.now()
      .setZone("Asia/Manila")
      .plus({ days: 1 })
      .toISODate()!;
    const tomorrowDayNum = DateTime.fromISO(tomorrowStr, { zone: "Asia/Manila" }).toFormat("d");

    // 1. Desktop 1440px Player Flow
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("link", { name: /Admin Login/i })).toHaveCount(0);

    // Select tomorrow date pill
    await page.getByRole("group", { name: "Select date" }).getByRole("button", { name: new RegExp(`${tomorrowDayNum}$`) }).first().click();
    await expect(page.getByRole("group", { name: "Available time slots" })).toBeVisible();

    // Select Court 01 and first available time slot
    await page.getByRole("button", { name: /Court 01/i }).click();
    await page.getByRole("group", { name: "Available time slots" }).locator("button:not([disabled])").first().click();

    await assertNoHorizontalOverflow(page, "Player Desktop 1440px");
    await assertNoSeriousA11yViolations(page, "Player Desktop 1440px");

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "01-player-desktop-1440.png"),
      fullPage: true,
    });

    // Keyboard tab sanity check
    await page.getByLabel("Full name").focus();
    await page.keyboard.type("Elena Bautista");
    await page.keyboard.press("Tab");
    await page.keyboard.type("elena.e2e@example.test");
    await page.keyboard.press("Tab");
    await page.keyboard.type("+639178889900");

    // Submit booking request
    await page.getByRole("button", { name: "Request booking" }).click();
    await page.waitForURL("**/booking/status");

    await expect(page.getByText("Awaiting payment receipt")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Complete payment & upload receipt" }),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Booking progress" }).getByText("Upload payment receipt"),
    ).toBeVisible();
    await expect(page.getByText(/Asia\/Manila/).first()).toBeVisible();
    await expect(page.getByText(/Temporary hold expires:/)).toBeVisible();
    await expect(page.getByText("Payment instructions", { exact: true })).toBeVisible();

    const desktopQrImg = page.locator('img[alt="DinkVision GCash payment QR code"]');
    await expect(desktopQrImg).toBeVisible();
    await expect
      .poll(() =>
        desktopQrImg.evaluate(
          (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
        ),
      )
      .toBe(true);

    await assertNoHorizontalOverflow(page, "Player Awaiting Receipt Desktop 1440px");
    await assertNoSeriousA11yViolations(page, "Player Awaiting Receipt Desktop 1440px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "09-player-awaiting-receipt-status.png"),
      fullPage: true,
    });

    const refText = await page.locator("text=/DV-\\d+/").first().innerText();
    const reference = refText.match(/DV-\d+/)?.[0] ?? "";
    expect(reference).toMatch(/^DV-\d+$/);

    // Before receipt upload, cancellation request option is visible
    await expect(page.getByRole("button", { name: "Request cancellation" })).toBeVisible();

    // Upload GCash payment receipt screenshot -> transitions to Pending approval
    const sampleReceiptPath = path.resolve(process.cwd(), "public/gcash-reference.jpeg");
    await page.locator("#dv-receipt-file").setInputFiles(sampleReceiptPath);
    await expect(page.locator('img[alt="Selected payment receipt preview"]')).toBeVisible();
    await page.locator("#dv-payment-ref").fill("GCash Ref # 2026-8899-1122");
    await page.getByRole("button", { name: "Submit payment receipt" }).click();

    await expect(
      page.getByRole("heading", { name: "Receipt received — pending approval" }),
    ).toBeVisible();
    await expect(page.getByText("Pending approval", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("GCash Ref # 2026-8899-1122")).toBeVisible();

    // Once payment receipt is submitted, Request cancellation is removed completely
    await expect(page.getByRole("button", { name: "Request cancellation" })).toHaveCount(0);

    const desktopReceiptImg = page.locator('img[alt*="Payment receipt screenshot for"]');
    await expect(desktopReceiptImg).toBeVisible();
    await expect
      .poll(() =>
        desktopReceiptImg.evaluate(
          (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
        ),
      )
      .toBe(true);

    // Open receipt in pop-up lightbox modal instead of navigating to a new page
    await page.getByRole("button", { name: /Open full receipt/i }).click();
    const playerLightbox = page.getByRole("dialog", { name: "Payment receipt viewer" });
    await expect(playerLightbox).toBeVisible();
    await playerLightbox.getByRole("button", { name: "Close receipt viewer" }).click();
    await expect(playerLightbox).toHaveCount(0);

    await assertNoSeriousA11yViolations(page, "Player Pending Receipt Uploaded Desktop 1440px");

    // Verify captured emails in Mailpit within 15s (player + admin receipt alert)
    let playerMailFound = false;
    let adminReceiptMailFound = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      const mpRes = await request.get(MAILPIT_API);
      if (mpRes.ok()) {
        const mpJson = (await mpRes.json()) as {
          messages?: Array<{ Subject?: string; To?: Array<{ Address?: string }> }>;
        };
        if (
          mpJson.messages?.some(
            (m) =>
              m.Subject?.includes(reference) &&
              m.To?.some((t) => t.Address === "elena.e2e@example.test"),
          )
        ) {
          playerMailFound = true;
        }
        if (
          mpJson.messages?.some(
            (m) =>
              m.Subject?.includes(reference) &&
              m.Subject?.toLowerCase().includes("receipt") &&
              m.To?.some((t) => t.Address === "desk@dinkvision.local"),
          )
        ) {
          adminReceiptMailFound = true;
        }
        if (playerMailFound && adminReceiptMailFound) break;
      }
      await page.waitForTimeout(750);
    }
    expect(playerMailFound, `Mailpit player email for ${reference}`).toBe(true);
    expect(adminReceiptMailFound, `Mailpit admin receipt alert for ${reference}`).toBe(true);

    // 2. Tablet 768px Check
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/", { waitUntil: "networkidle" });
    await assertNoHorizontalOverflow(page, "Player Tablet 768px");

    // 3. Mobile 360px Player Flow + Status Screenshot
    await context.clearCookies();
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("group", { name: "Select date" }).getByRole("button", { name: new RegExp(`${tomorrowDayNum}$`) }).first().click();
    await page.getByRole("button", { name: /Court 01/i }).click();
    await page.getByRole("group", { name: "Available time slots" }).locator("button:not([disabled])").first().click();

    await assertNoHorizontalOverflow(page, "Player Mobile 360px");
    await assertNoSeriousA11yViolations(page, "Player Mobile 360px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "02-player-mobile-360.png"),
      fullPage: true,
    });

    await page.getByLabel("Full name").fill("Mobile Player");
    await page.getByLabel("Email address").fill("mobile.e2e@example.test");
    await page.getByLabel("Mobile number").fill("+639178889901");
    await page.getByRole("button", { name: "Request booking" }).click();
    await page.waitForURL("**/booking/status");

    await expect(
      page.getByRole("heading", { name: "Complete payment & upload receipt" }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "Player Awaiting Status Mobile 360px");

    await page.locator("#dv-receipt-file").setInputFiles(sampleReceiptPath);
    await page.locator("#dv-payment-ref").fill("GCash Mobile Ref # 3601");
    await page.getByRole("button", { name: "Submit payment receipt" }).click();
    await expect(
      page.getByRole("heading", { name: "Receipt received — pending approval" }),
    ).toBeVisible();

    await assertNoHorizontalOverflow(page, "Player Status Mobile 360px");
    await assertNoSeriousA11yViolations(page, "Player Status Mobile 360px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "03-player-pending-status-mobile.png"),
      fullPage: true,
    });

    // 4. Conflict State (preserves typed contact details) + Offline Banner
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("group", { name: "Select date" }).getByRole("button", { name: new RegExp(`${tomorrowDayNum}$`) }).first().click();
    await page.getByRole("button", { name: /Court 02/i }).click();
    const firstAvailC2 = page.getByRole("group", { name: "Start time slots" }).locator("button:not([disabled])").first();
    const conflictSlotLabel = (await firstAvailC2.innerText()).trim();
    await firstAvailC2.click();

    await page.getByLabel("Full name").fill("Conflict Keeper");
    await page.getByLabel("Email address").fill("keep.contact@example.test");
    await page.getByLabel("Mobile number").fill("+639170001122");

    // Race-snatch that exact Court 02 slot behind the scenes via public API
    const availRes = await request.get(`/api/public/availability?date=${tomorrowStr}&durationMinutes=60`);
    const availJson = (await availRes.json()) as {
      courts: Array<{ court: { id: string; name: string }; slots: Array<{ startIso: string; label: string }> }>;
    };
    const court2Obj = availJson.courts.find((c) => c.court.name === "Court 02")!;
    const targetSlot = court2Obj.slots.find((s) => s.label === conflictSlotLabel)!;
    const snatchRes = await request.post("/api/public/bookings", {
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `e2e-snatch-${crypto.randomUUID()}`,
        "X-Forwarded-For": "10.88.0.5",
      },
      data: {
        courtId: court2Obj.court.id,
        startsAt: targetSlot.startIso,
        durationMinutes: 60,
        customerName: "Fast Racer",
        customerEmail: "racer@example.test",
        customerPhone: "+639170009999",
      },
    });
    expect(snatchRes.status()).toBe(201);

    await page.getByRole("button", { name: "Request booking" }).click();
    await expect(
      page.locator('[role="alert"]:not(#__next-route-announcer__)'),
    ).toContainText(/just reserved or blocked/i);
    // Verify typed contact inputs are preserved!
    await expect(page.getByLabel("Full name")).toHaveValue("Conflict Keeper");
    await expect(page.getByLabel("Email address")).toHaveValue("keep.contact@example.test");
    await expect(page.getByLabel("Mobile number")).toHaveValue("+639170001122");

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "04-player-conflict-state.png"),
      fullPage: true,
    });

    // Offline warning check
    await context.setOffline(true);
    await expect(page.getByText(/You appear to be offline/i)).toBeVisible();
    await context.setOffline(false);

    // 5. Admin Login & Operations
    await page.goto("/admin/login", { waitUntil: "networkidle" });
    await page.getByLabel("Admin email").fill("admin@dinkvision.local");
    await page.getByLabel("Password").fill("DinkAdmin!2026");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL("**/admin/bookings");

    // Advance calendar to tomorrow where seeded & E2E bookings live
    await page.getByRole("button", { name: "Next day" }).click();
    await expect(page.getByText(reference).first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "Admin Bookings Desktop 1440px");
    await assertNoSeriousA11yViolations(page, "Admin Bookings Desktop 1440px");

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "05-admin-bookings-desktop-1440.png"),
      fullPage: true,
    });

    // Open Elena's uploaded receipt inside BookingDetailModal and verify preview + controls
    const queue = page.getByRole("complementary", { name: "Pending requests queue" });
    await expect(queue.getByText("Receipt attached").first()).toBeVisible();
    await queue.getByRole("button", { name: `View receipt for ${reference}` }).click();

    const detailModal = page.getByRole("dialog", { name: "Booking details" });
    const receiptSection = detailModal.getByRole("region", { name: "Payment receipt proof" });
    await expect(receiptSection).toBeVisible();
    await expect(receiptSection.getByText("GCash Ref # 2026-8899-1122")).toBeVisible();
    await expect(detailModal.getByRole("button", { name: /Open full resolution/i })).toBeVisible();
    await expect(detailModal.getByRole("button", { name: /Request new receipt/i })).toBeVisible();
    await expect(detailModal.getByText("Email notifications")).toHaveCount(0);

    const modalReceiptImg = detailModal.locator(`img[alt="Payment receipt screenshot for ${reference}"]`);
    await expect(modalReceiptImg).toBeVisible();
    await expect
      .poll(() =>
        modalReceiptImg.evaluate(
          (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
        ),
      )
      .toBe(true);

    await detailModal.getByRole("button", { name: /Open full resolution/i }).click();
    const adminLightbox = page.getByRole("dialog", { name: "Payment receipt viewer" });
    await expect(adminLightbox).toBeVisible();
    await adminLightbox.getByRole("button", { name: "Close receipt viewer" }).click();
    await expect(adminLightbox).toHaveCount(0);

    await assertNoSeriousA11yViolations(page, "Admin Receipt Review Modal 1440px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "10-admin-receipt-review-modal.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Close booking details" }).click();

    // Confirm top pending request in queue & add a manual walk-in booking
    await queue.getByRole("button", { name: "Confirm" }).first().click();

    await page.getByRole("button", { name: "Add booking" }).click();
    const dialog = page.getByRole("dialog", { name: "Add manual confirmed booking" });
    await dialog.getByLabel("Court").selectOption({ label: "Court 03" });
    await dialog.getByLabel("Start time").selectOption("20:00");
    await dialog.getByLabel("Player full name").fill("Walk-in Carlos");
    await dialog.getByLabel("Email address").fill("carlos.walkin@example.test");
    await dialog.getByLabel("Mobile number").fill("+639175550199");
    await dialog.getByRole("button", { name: /Confirm & add booking/i }).click();
    await expect(page.getByText("Walk-in Carlos").first()).toBeVisible();

    // Mobile Admin Agenda View (360px)
    await page.setViewportSize({ width: 360, height: 800 });
    await assertNoHorizontalOverflow(page, "Admin Bookings Mobile 360px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "06-admin-bookings-mobile-360.png"),
      fullPage: true,
    });

    // 6. Courts & Configuration Conflict View (1440px)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/admin/courts", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Disable court" }).first().click();
    await expect(
      page.locator('[role="alert"]:not(#__next-route-announcer__)'),
    ).toContainText(/Cannot disable Court 01/i);
    await expect(page.getByText(/Conflicting reservations/i)).toBeVisible();
    await assertNoHorizontalOverflow(page, "Admin Courts 1440px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "07-admin-courts-blocks-conflict.png"),
      fullPage: true,
    });

    // 7. Operations Overview (Outbox & Audit)
    await page.goto("/admin/overview", { waitUntil: "networkidle" });
    await expect(page.getByText("Notification Outbox")).toBeVisible();
    await expect(page.getByText("Append-only Audit History")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Admin Overview 1440px");
    await assertNoSeriousA11yViolations(page, "Admin Overview 1440px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "08-admin-overview-notifications-audit.png"),
      fullPage: true,
    });

    // 8. Admin Settings Customer Data Retention, Payment Instructions & QR Verification
    await page.goto("/admin/settings", { waitUntil: "networkidle" });
    await expect(page.getByLabel(/Customer-data retention period/i)).toHaveValue("30");
    const retentionSection = page.getByRole("region", { name: "Customer Data Retention Job" });
    await expect(retentionSection).toBeVisible();
    await expect(retentionSection.getByText(/Active policy: 30 days/i)).toBeVisible();
    await retentionSection.getByRole("button", { name: "Preview eligible records" }).click();
    await expect(retentionSection.getByText(/Dry-run preview:/i)).toBeVisible();

    await expect(page.getByLabel(/Payment instructions/i)).toBeVisible();
    const settingsQrImg = page.locator('img[alt="Venue payment QR code preview"]');
    await expect(settingsQrImg).toBeVisible();
    await expect
      .poll(() =>
        settingsQrImg.evaluate(
          (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
        ),
      )
      .toBe(true);
    await assertNoHorizontalOverflow(page, "Admin Settings 1440px");
    await assertNoSeriousA11yViolations(page, "Admin Settings 1440px");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "11-admin-settings-retention-qr.png"),
      fullPage: true,
    });
  });
});
