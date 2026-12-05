import { DateTime } from "luxon";
import type { BookingSummaryAdmin } from "./types";

const HIDDEN_DAY_GRID_STATUSES = new Set(["DECLINED", "CANCELLED", "EXPIRED"]);

/**
 * Checks whether an admin booking matches a multi-token search query across
 * booking reference, customer contact info, court name, and receipt reference.
 */
export function matchesBookingSearch(booking: BookingSummaryAdmin, rawQuery: string): boolean {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) {
    return true;
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return true;
  }

  const haystack = [
    booking.reference,
    booking.customerName,
    booking.customerEmail,
    booking.customerPhone,
    booking.courtName,
    booking.currentReceipt?.paymentReference ?? "",
  ]
    .join(" ")
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

/**
 * Determines whether a booking should be rendered inside the Day Grid.
 * Inactive/terminated bookings (`DECLINED`, `CANCELLED`, `EXPIRED`) are hidden
 * by default when `statusFilter === "ALL"` and no search query is active, but
 * surface when explicitly filtered or matched by a search query.
 */
export function shouldShowBookingInDayGrid(
  booking: BookingSummaryAdmin,
  opts: { statusFilter: string; searchQuery: string },
): boolean {
  if (!matchesBookingSearch(booking, opts.searchQuery)) {
    return false;
  }

  if (opts.statusFilter === "ALL" && opts.searchQuery.trim().length === 0) {
    return !HIDDEN_DAY_GRID_STATUSES.has(booking.status);
  }

  return true;
}

/**
 * Groups cross-date search matches that fall outside the currently visible day
 * or 7-day week window so the admin can jump straight to the matching date.
 */
export function groupOtherDateSearchMatches(
  searchResults: BookingSummaryAdmin[] | null,
  opts: { currentDate: string; view: "day" | "week"; timezone: string },
): Array<{ date: string; count: number; references: string[] }> {
  if (!searchResults || searchResults.length === 0) {
    return [];
  }

  const baseDt = DateTime.fromISO(opts.currentDate, { zone: opts.timezone });
  const visibleDates = new Set<string>();
  const daySpan = opts.view === "week" ? 7 : 1;
  for (let i = 0; i < daySpan; i++) {
    const iso = baseDt.plus({ days: i }).toISODate();
    if (iso) {
      visibleDates.add(iso);
    }
  }

  const grouped = new Map<string, { count: number; references: string[] }>();

  for (const booking of searchResults) {
    const localDate = DateTime.fromISO(booking.startsAtIso, { zone: "utc" })
      .setZone(opts.timezone)
      .toISODate();
    if (!localDate || visibleDates.has(localDate)) {
      continue;
    }

    const entry = grouped.get(localDate) ?? { count: 0, references: [] };
    entry.count += 1;
    if (entry.references.length < 3) {
      entry.references.push(booking.reference);
    }
    grouped.set(localDate, entry);
  }

  return Array.from(grouped.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, info]) => ({
      date,
      count: info.count,
      references: info.references,
    }));
}
