import { describe, expect, it } from "vitest";
import {
  BOOKING_CURRENCY,
  MAX_HOURLY_RATE_PHP,
  MIN_HOURLY_RATE_PHP,
  calculateBookingPricing,
  formatPhpAmount,
  formatPhpHourlyRate,
  formatPricingLineSummary,
} from "../pricing";
import { renderNotificationEmail } from "../../email/templates";
import { buildAcceptedPrivacyConsent } from "../privacy";
import {
  createCourtSchema,
  createGuestBookingSchema,
  hourlyRatePhpSchema,
  updateCourtSchema,
} from "../../validation";

describe("court pricing calculations and formatting", () => {
  it("computes all-in checkout totals in whole PHP", () => {
    expect(calculateBookingPricing(500, 0)).toEqual({
      currency: BOOKING_CURRENCY,
      hourlyRatePhp: 500,
      hours: 0,
      subtotalPhp: 0,
      totalAmountPhp: 0,
    });

    expect(calculateBookingPricing(500, 1)).toEqual({
      currency: "PHP",
      hourlyRatePhp: 500,
      hours: 1,
      subtotalPhp: 500,
      totalAmountPhp: 500,
    });

    expect(calculateBookingPricing(650, 3)).toEqual({
      currency: "PHP",
      hourlyRatePhp: 650,
      hours: 3,
      subtotalPhp: 1950,
      totalAmountPhp: 1950,
    });
  });

  it("rejects zero, negative, fractional, or out-of-range rates and invalid slot counts", () => {
    expect(() => calculateBookingPricing(0, 1)).toThrow();
    expect(() => calculateBookingPricing(-500, 1)).toThrow();
    expect(() => calculateBookingPricing(499.5, 2)).toThrow();
    expect(() => calculateBookingPricing(MAX_HOURLY_RATE_PHP + 1, 1)).toThrow();
    expect(() => calculateBookingPricing(500, -1)).toThrow();
    expect(() => calculateBookingPricing(500, 1.5)).toThrow();
  });

  it("formats PHP currency amounts, hourly rates, and line summaries cleanly", () => {
    expect(formatPhpAmount(500)).toBe("₱500");
    expect(formatPhpAmount(1500)).toBe("₱1,500");
    expect(formatPhpHourlyRate(650)).toBe("₱650/hr");
    expect(formatPricingLineSummary(500, 1)).toBe("₱500/hr × 1 hr = ₱500");
    expect(formatPricingLineSummary(650, 2, 1300)).toBe("₱650/hr × 2 hrs = ₱1,300");
  });
});

describe("pricing Zod validation schemas", () => {
  it("accepts positive whole-peso rates within bounds", () => {
    expect(hourlyRatePhpSchema.parse(MIN_HOURLY_RATE_PHP)).toBe(1);
    expect(hourlyRatePhpSchema.parse(500)).toBe(500);
    expect(hourlyRatePhpSchema.parse(MAX_HOURLY_RATE_PHP)).toBe(100_000);
  });

  it("rejects zero, negative, and decimal rates", () => {
    expect(hourlyRatePhpSchema.safeParse(0).success).toBe(false);
    expect(hourlyRatePhpSchema.safeParse(-1).success).toBe(false);
    expect(hourlyRatePhpSchema.safeParse(500.5).success).toBe(false);
    expect(hourlyRatePhpSchema.safeParse(100_001).success).toBe(false);
  });

  it("requires hourlyRatePhp on createCourtSchema and allows optional updateCourtSchema", () => {
    expect(
      createCourtSchema.safeParse({
        name: "Court 04",
        surfaceLabel: "Indoor court",
      }).success,
    ).toBe(false);

    expect(
      createCourtSchema.parse({
        name: "Court 04",
        surfaceLabel: "Indoor court",
        hourlyRatePhp: 750,
      }).hourlyRatePhp,
    ).toBe(750);

    expect(
      updateCourtSchema.parse({
        rowVersion: 1,
        hourlyRatePhp: 800,
      }).hourlyRatePhp,
    ).toBe(800);

    expect(
      updateCourtSchema.safeParse({
        rowVersion: 1,
        hourlyRatePhp: 0,
      }).success,
    ).toBe(false);
  });

  it("accepts optional expectedHourlyRatePhp on createGuestBookingSchema", () => {
    const base = {
      courtId: "11111111-1111-4111-8111-111111111111",
      slots: ["2026-12-15T08:00"],
      customerName: "Alex Reyes",
      customerEmail: "alex@example.com",
      customerPhone: "+639171234567",
      privacyConsent: buildAcceptedPrivacyConsent(),
    };

    expect(createGuestBookingSchema.safeParse(base).success).toBe(true);
    expect(
      createGuestBookingSchema.safeParse({ ...base, expectedHourlyRatePhp: 600 }).success,
    ).toBe(true);
    expect(
      createGuestBookingSchema.safeParse({ ...base, expectedHourlyRatePhp: 0 }).success,
    ).toBe(false);
  });
});

describe("notification email pricing rendering", () => {
  const basePayload = {
    reference: "DV-00042",
    courtName: "Court 01",
    venueName: "DinkVision Court Club",
    timezone: "Asia/Manila",
    startsAtIso: "2026-12-15T00:00:00.000Z",
    endsAtIso: "2026-12-15T02:00:00.000Z",
    slotStartsIso: ["2026-12-15T00:00:00.000Z", "2026-12-15T01:00:00.000Z"],
    customerName: "Alex Reyes",
    paymentInstructions: "Send GCash payment and upload screenshot.",
  };

  it("renders total and rate breakdown in text and html when pricing is present", () => {
    const rendered = renderNotificationEmail("BOOKING_SUBMITTED", {
      ...basePayload,
      currency: "PHP",
      hourlyRatePhp: 650,
      totalAmountPhp: 1300,
    });

    expect(rendered.text).toContain("Amount due: ₱650/hr × 2 hrs = ₱1,300");
    expect(rendered.html).toContain("₱1,300");
    expect(rendered.html).toContain("₱650/hr × 2 hrs = ₱1,300");
  });

  it("remains backward compatible when legacy payloads omit pricing fields", () => {
    const rendered = renderNotificationEmail("BOOKING_CONFIRMED", basePayload);

    expect(rendered.text).not.toContain("Amount due:");
    expect(rendered.text).not.toContain("₱");
    expect(rendered.html).not.toContain(">Total<");
  });
});
