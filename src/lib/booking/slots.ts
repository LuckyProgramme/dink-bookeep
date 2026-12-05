import { DateTime } from "luxon";
import { ValidationError } from "@/lib/errors";

export const SLOT_DURATION_MINUTES = 60;
const SLOT_DURATION_MS = SLOT_DURATION_MINUTES * 60_000;

export interface BookingTimeRange {
  startIso: string;
  endIso: string;
}

export function formatSlotStartLocal(utcDateOrIso: Date | string, timezone: string): string {
  const dt =
    typeof utcDateOrIso === "string"
      ? DateTime.fromISO(utcDateOrIso, { zone: "utc" }).setZone(timezone)
      : DateTime.fromJSDate(utcDateOrIso, { zone: "utc" }).setZone(timezone);
  if (!dt.isValid) {
    throw new ValidationError("Invalid slot timestamp.");
  }
  return dt.toFormat("yyyy-MM-dd'T'HH:mm");
}

export function parseSlotInputToUtc(
  rawSlot: string,
  timezone: string,
): { utcDate: Date; slotLocal: string; localDate: string } {
  const trimmed = rawSlot.trim();
  if (!trimmed) {
    throw new ValidationError("Slot timestamp cannot be empty.");
  }

  let dt: DateTime;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
    dt = DateTime.fromISO(trimmed, { zone: timezone });
  } else {
    dt = DateTime.fromISO(trimmed, { setZone: true }).setZone(timezone);
  }

  if (!dt.isValid) {
    throw new ValidationError(`Invalid slot timestamp: "${rawSlot}".`);
  }

  if (dt.minute !== 0 || dt.second !== 0 || dt.millisecond !== 0) {
    throw new ValidationError(
      `Slot timestamp "${rawSlot}" must align with 60-minute venue slot intervals.`,
    );
  }

  return {
    utcDate: dt.toUTC().toJSDate(),
    slotLocal: dt.toFormat("yyyy-MM-dd'T'HH:mm"),
    localDate: dt.toISODate()!,
  };
}

export function mergeSlotStartsIntoRanges(
  slotStartsIso: string[],
  slotDurationMinutes = SLOT_DURATION_MINUTES,
): BookingTimeRange[] {
  if (slotStartsIso.length === 0) {
    return [];
  }

  const durationMs = slotDurationMinutes * 60_000;
  const uniqueSortedMs = Array.from(
    new Set(
      slotStartsIso
        .map((iso) => new Date(iso).getTime())
        .filter((ms) => Number.isFinite(ms)),
    ),
  ).sort((a, b) => a - b);

  if (uniqueSortedMs.length === 0) {
    return [];
  }

  const ranges: Array<{ startMs: number; endMs: number }> = [];
  for (const startMs of uniqueSortedMs) {
    const endMs = startMs + durationMs;
    const prev = ranges[ranges.length - 1];
    if (prev && prev.endMs === startMs) {
      prev.endMs = endMs;
    } else {
      ranges.push({ startMs, endMs });
    }
  }

  return ranges.map((r) => ({
    startIso: new Date(r.startMs).toISOString(),
    endIso: new Date(r.endMs).toISOString(),
  }));
}

export function formatTimeRangeHyphen(
  startIso: string,
  endIso: string,
  timezone: string,
): string {
  const startStr = DateTime.fromISO(startIso, { zone: "utc" })
    .setZone(timezone)
    .toFormat("h:mm a");
  const endStr = DateTime.fromISO(endIso, { zone: "utc" })
    .setZone(timezone)
    .toFormat("h:mm a");
  return `${startStr} - ${endStr}`;
}

export function formatBookingRangesList(
  ranges: BookingTimeRange[],
  timezone: string,
): string[] {
  return ranges.map((r) => formatTimeRangeHyphen(r.startIso, r.endIso, timezone));
}

export function formatTotalHoursLabel(slotCount: number): string {
  return `Total: ${slotCount} ${slotCount === 1 ? "hour" : "hours"}`;
}

export function slotEndIso(startIso: string): string {
  return new Date(new Date(startIso).getTime() + SLOT_DURATION_MS).toISOString();
}
