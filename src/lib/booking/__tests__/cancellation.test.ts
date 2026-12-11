import { describe, expect, it } from "vitest";
import { buildGuestSelfCancelReason, evaluateGuestCancellationMode } from "../cancellation";
import type { BookingStatus } from "../types";

describe("evaluateGuestCancellationMode", () => {
  const now = new Date("2026-12-11T08:00:00.000Z");
  const futureStart = new Date("2026-12-11T10:00:00.000Z");
  const pastStart = new Date("2026-12-11T07:00:00.000Z");

  it("returns IMMEDIATE for unpaid AWAITING_PAYMENT_PROOF or PENDING holds with zero receipts before start", () => {
    expect(
      evaluateGuestCancellationMode({
        status: "AWAITING_PAYMENT_PROOF",
        receiptCount: 0,
        startsAt: futureStart,
        now,
      }),
    ).toBe("IMMEDIATE");

    expect(
      evaluateGuestCancellationMode({
        status: "PENDING",
        receiptCount: 0,
        startsAt: futureStart,
        now,
      }),
    ).toBe("IMMEDIATE");
  });

  it("returns REQUEST_ADMIN for CONFIRMED bookings with zero receipts before start", () => {
    expect(
      evaluateGuestCancellationMode({
        status: "CONFIRMED",
        receiptCount: 0,
        startsAt: futureStart,
        now,
      }),
    ).toBe("REQUEST_ADMIN");
  });

  it("returns NONE when any payment receipt has been uploaded (including re-upload requests)", () => {
    const statuses: BookingStatus[] = ["AWAITING_PAYMENT_PROOF", "PENDING", "CONFIRMED"];
    for (const status of statuses) {
      expect(
        evaluateGuestCancellationMode({
          status,
          receiptCount: 1,
          startsAt: futureStart,
          now,
        }),
      ).toBe("NONE");
    }
  });

  it("returns NONE at or after the scheduled start time", () => {
    expect(
      evaluateGuestCancellationMode({
        status: "AWAITING_PAYMENT_PROOF",
        receiptCount: 0,
        startsAt: now,
        now,
      }),
    ).toBe("NONE");

    expect(
      evaluateGuestCancellationMode({
        status: "CONFIRMED",
        receiptCount: 0,
        startsAt: pastStart,
        now,
      }),
    ).toBe("NONE");
  });

  it("returns NONE for terminal booking statuses", () => {
    const terminalStatuses: BookingStatus[] = [
      "CANCELLED",
      "EXPIRED",
      "DECLINED",
      "COMPLETED",
      "NO_SHOW",
    ];
    for (const status of terminalStatuses) {
      expect(
        evaluateGuestCancellationMode({
          status,
          receiptCount: 0,
          startsAt: futureStart,
          now,
        }),
      ).toBe("NONE");
    }
  });
});

describe("buildGuestSelfCancelReason", () => {
  it("uses default message when note is absent or blank", () => {
    expect(buildGuestSelfCancelReason()).toBe("Cancelled by guest before payment");
    expect(buildGuestSelfCancelReason(null)).toBe("Cancelled by guest before payment");
    expect(buildGuestSelfCancelReason("   ")).toBe("Cancelled by guest before payment");
  });

  it("prefixes trimmed guest reason when provided", () => {
    expect(buildGuestSelfCancelReason("  Changed plans  ")).toBe(
      "Cancelled by guest: Changed plans",
    );
  });
});
