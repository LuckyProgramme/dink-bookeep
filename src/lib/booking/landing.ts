import { DateTime } from "luxon";

export const BOOKING_DATE_SESSION_KEY = "bnp_selected_booking_date";

const ISO_CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates that a string is a real YYYY-MM-DD calendar date in the venue's timezone.
 * Rejects impossible calendar dates such as "2026-02-30".
 */
export function isValidVenueCalendarDate(value: string, timezone: string): boolean {
  if (!ISO_CALENDAR_DATE_RE.test(value)) {
    return false;
  }
  const dt = DateTime.fromISO(value, { zone: timezone });
  return dt.isValid && dt.toISODate() === value;
}

export interface BookingPreselectionInput {
  rawDate?: string | null;
  rawCourtId?: string | null;
  minDate: string;
  maxDate: string;
  timezone: string;
  activeCourts: Array<{ id: string; name: string }>;
}

export interface BookingPreselectionResult {
  date: string;
  courtId: string;
  notices: string[];
}

/**
 * Resolves `?date=` and `?courtId=` preselection parameters against live venue window bounds
 * and active courts, clamping or falling back cleanly with user-facing recovery notices.
 */
export function resolveBookingPreselection(
  opts: BookingPreselectionInput,
): BookingPreselectionResult {
  const notices: string[] = [];

  const trimmedDate = typeof opts.rawDate === "string" ? opts.rawDate.trim() : "";
  let resolvedDate = opts.minDate;

  if (trimmedDate.length > 0) {
    if (!isValidVenueCalendarDate(trimmedDate, opts.timezone)) {
      resolvedDate = opts.minDate;
      notices.push(
        "The requested date wasn't valid, so we've shown the earliest available date.",
      );
    } else if (trimmedDate < opts.minDate) {
      resolvedDate = opts.minDate;
      notices.push(
        "Past dates can't be booked, so we've switched to today's live availability.",
      );
    } else if (trimmedDate > opts.maxDate) {
      resolvedDate = opts.maxDate;
      notices.push(
        "That date is outside our advance booking window, so we've shown the furthest bookable date.",
      );
    } else {
      resolvedDate = trimmedDate;
    }
  }

  const trimmedCourtId = typeof opts.rawCourtId === "string" ? opts.rawCourtId.trim() : "";
  const firstCourtId = opts.activeCourts[0]?.id ?? "";
  let resolvedCourtId = firstCourtId;

  if (trimmedCourtId.length > 0) {
    const matched = opts.activeCourts.find((court) => court.id === trimmedCourtId);
    if (matched) {
      resolvedCourtId = matched.id;
    } else {
      resolvedCourtId = firstCourtId;
      notices.push(
        "The selected court is currently unavailable, so we've selected another open court instead.",
      );
    }
  }

  return {
    date: resolvedDate,
    courtId: resolvedCourtId,
    notices,
  };
}

/**
 * Builds a clean public `/book` href containing only `date` and `courtId` query parameters.
 */
export function buildBookHref(params?: {
  date?: string | null;
  courtId?: string | null;
}): string {
  const search = new URLSearchParams();
  const date = typeof params?.date === "string" ? params.date.trim() : "";
  const courtId = typeof params?.courtId === "string" ? params.courtId.trim() : "";

  if (date) {
    search.set("date", date);
  }
  if (courtId) {
    search.set("courtId", courtId);
  }

  const query = search.toString();
  return query ? `/book?${query}` : "/book";
}

function pickFirstQueryValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

/**
 * Detects legacy `/?date=...` or `/?courtId=...` query parameters on `/` and returns
 * the canonical `/book` redirect target, or null when rendering the landing page.
 */
export function getLegacyBookingRedirectHref(
  searchParams: Record<string, string | string[] | undefined>,
): string | null {
  const rawDate = pickFirstQueryValue(searchParams.date);
  const rawCourtId = pickFirstQueryValue(searchParams.courtId);
  if (rawDate === undefined && rawCourtId === undefined) {
    return null;
  }
  return buildBookHref({ date: rawDate, courtId: rawCourtId });
}
