import { DateTime } from "luxon";

export const BOOKING_DATE_SESSION_KEY = "bnp_selected_booking_date";
export const BOOKING_COURT_SESSION_KEY = "bnp_selected_booking_court_id";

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
 * Resolves session or preselection date and courtId parameters against live venue window bounds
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

function pickFirstQueryValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

/**
 * Returns true when `date` or `courtId` query parameters are present in the URL search params.
 */
export function hasBookingQueryParams(
  searchParams: Record<string, string | string[] | undefined>,
): boolean {
  return (
    pickFirstQueryValue(searchParams.date) !== undefined ||
    pickFirstQueryValue(searchParams.courtId) !== undefined
  );
}

/**
 * Detects legacy `/?date=...` or `/?courtId=...` query parameters on `/` and returns
 * the clean `/book` redirect target, or null when rendering the landing page.
 */
export function getLegacyBookingRedirectHref(
  searchParams: Record<string, string | string[] | undefined>,
): string | null {
  return hasBookingQueryParams(searchParams) ? "/book" : null;
}
