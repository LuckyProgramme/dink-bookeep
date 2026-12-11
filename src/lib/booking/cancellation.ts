import type { BookingStatus } from "./types";

export type GuestCancellationMode = "IMMEDIATE" | "REQUEST_ADMIN" | "NONE";

/**
 * Determines whether a guest can cancel immediately (unpaid hold with zero receipts),
 * request admin cancellation (confirmed booking with zero receipts), or neither.
 */
export function evaluateGuestCancellationMode(input: {
  status: BookingStatus;
  receiptCount: number;
  startsAt: Date;
  now: Date;
}): GuestCancellationMode {
  if (input.receiptCount > 0 || input.now.getTime() >= input.startsAt.getTime()) {
    return "NONE";
  }

  if (input.status === "AWAITING_PAYMENT_PROOF" || input.status === "PENDING") {
    return "IMMEDIATE";
  }

  if (input.status === "CONFIRMED") {
    return "REQUEST_ADMIN";
  }

  return "NONE";
}

export function buildGuestSelfCancelReason(note?: string | null): string {
  const clean = note?.trim() ? note.trim().slice(0, 300) : null;
  return clean ? `Cancelled by guest: ${clean}` : "Cancelled by guest before payment";
}
