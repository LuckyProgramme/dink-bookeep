import { DateTime } from "luxon";
export {
  calculateBookingPricing,
  formatPhpAmount,
  formatPhpHourlyRate,
  formatPricingLineSummary,
} from "@/lib/booking/pricing";
export {
  formatBookingRangesList,
  formatTotalHoursLabel,
  mergeSlotStartsIntoRanges,
  type BookingTimeRange,
} from "@/lib/booking/slots";

export function formatClientVenueDate(iso: string, timezone: string): string {
  return DateTime.fromISO(iso, { zone: "utc" }).setZone(timezone).toFormat("cccc, LLLL d, yyyy");
}

export function formatClientVenueShortDate(localDate: string, timezone: string): {
  weekday: string;
  dayNum: string;
  monthYear: string;
  full: string;
} {
  const dt = DateTime.fromISO(localDate, { zone: timezone });
  return {
    weekday: dt.toFormat("ccc"),
    dayNum: dt.toFormat("d"),
    monthYear: dt.toFormat("LLLL yyyy"),
    full: dt.toFormat("cccc, LLLL d, yyyy"),
  };
}

export function formatClientVenueTime(iso: string, timezone: string): string {
  return DateTime.fromISO(iso, { zone: "utc" }).setZone(timezone).toFormat("h:mm a");
}

export function formatClientVenueDateTime(iso: string, timezone: string): string {
  return DateTime.fromISO(iso, { zone: "utc" }).setZone(timezone).toFormat("LLL d, yyyy 'at' h:mm a");
}

export function formatClientTimeRange(startIso: string, endIso: string, timezone: string): string {
  return `${formatClientVenueTime(startIso, timezone)} - ${formatClientVenueTime(endIso, timezone)}`;
}

export function addDaysLocal(localDate: string, days: number, timezone: string): string {
  return DateTime.fromISO(localDate, { zone: timezone }).plus({ days }).toISODate()!;
}

export function listDateRange(minDate: string, maxDate: string, timezone: string): string[] {
  const out: string[] = [];
  let cursor = DateTime.fromISO(minDate, { zone: timezone }).startOf("day");
  const end = DateTime.fromISO(maxDate, { zone: timezone }).startOf("day");
  while (cursor.toMillis() <= end.toMillis() && out.length < 370) {
    out.push(cursor.toISODate()!);
    cursor = cursor.plus({ days: 1 });
  }
  return out;
}

export function formatCountdownMs(remainingMs: number): string {
  if (remainingMs <= 0) return "0m 00s";
  const totalSec = Math.floor(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}
