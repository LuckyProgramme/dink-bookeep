import { describe, expect, it } from "vitest";
import {
  PRIVACY_CONSENT_VERSION,
  buildAcceptedPrivacyConsent,
  getPrivacyNoticeSummary,
  getTermsOfServiceSummary,
} from "../privacy";
import { createGuestBookingSchema, privacyConsentSchema } from "../../validation";

describe("Terms of Service & Philippine Data Privacy (RA 10173) summaries", () => {
  it("builds accepted consent payload with version TOS-RA10173-v1", () => {
    expect(PRIVACY_CONSENT_VERSION).toBe("TOS-RA10173-v1");
    expect(buildAcceptedPrivacyConsent()).toEqual({
      accepted: true,
      version: "TOS-RA10173-v1",
    });
  });

  it("generates concise booking & payment Terms of Service bullets", () => {
    const terms = getTermsOfServiceSummary({
      venueName: "DinkVision Court Club",
      holdDurationMinutes: 15,
      approvalServiceHoursNote: "Reviewed daily 6 AM - 10 PM.",
    });

    expect(terms).toHaveLength(4);
    expect(terms[0]!.detail).toContain("15-minute");
    expect(terms[1]!.detail).toContain("GCash");
    expect(terms[2]!.detail).toContain("DinkVision Court Club");
    expect(terms[2]!.detail).toContain("Reviewed daily 6 AM - 10 PM.");
    expect(terms[3]!.label).toContain("Cancellations");
    expect(terms[3]!.detail).toContain("cancelled immediately");
  });

  it("generates RA 10173 Privacy Notice bullets with live retention days", () => {
    const summary = getPrivacyNoticeSummary("DinkVision Court Club", 30);
    expect(summary.length).toBeGreaterThanOrEqual(4);
    expect(summary.some((b) => b.detail.includes("DinkVision Court Club"))).toBe(true);
    expect(summary.some((b) => b.detail.includes("RA 10173"))).toBe(true);
    expect(summary.some((b) => b.detail.includes("30 days"))).toBe(true);
    expect(summary.some((b) => b.detail.includes("privacy.gov.ph"))).toBe(true);

    const singular = getPrivacyNoticeSummary("DinkVision Court Club", 1);
    expect(singular.some((b) => b.detail.includes("1 day"))).toBe(true);
  });
});

describe("Terms & Privacy consent Zod validation", () => {
  const baseBooking = {
    courtId: "11111111-1111-4111-8111-111111111111",
    slots: ["2026-12-15T08:00"],
    customerName: "Alex Reyes",
    customerEmail: "alex@example.com",
    customerPhone: "+639171234567",
  };

  it("accepts explicit consent with matching version", () => {
    const consent = buildAcceptedPrivacyConsent();
    expect(privacyConsentSchema.parse(consent)).toEqual({
      accepted: true,
      version: PRIVACY_CONSENT_VERSION,
    });
    expect(
      createGuestBookingSchema.safeParse({
        ...baseBooking,
        privacyConsent: consent,
      }).success,
    ).toBe(true);
  });

  it("rejects missing consent, accepted=false, or mismatched version", () => {
    expect(createGuestBookingSchema.safeParse(baseBooking).success).toBe(false);

    expect(
      privacyConsentSchema.safeParse({
        accepted: false,
        version: PRIVACY_CONSENT_VERSION,
      }).success,
    ).toBe(false);

    expect(
      privacyConsentSchema.safeParse({
        accepted: true,
        version: "RA10173-v1",
      }).success,
    ).toBe(false);
  });
});
