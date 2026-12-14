import { describe, expect, it } from "vitest";
import {
  getLegacyBookingRedirectHref,
  hasBookingQueryParams,
  isValidVenueCalendarDate,
  resolveBookingPreselection,
} from "../landing";

const VENUE_TZ = "Asia/Manila";
const ACTIVE_COURTS = [
  { id: "court-1-uuid", name: "Court 1" },
  { id: "court-2-uuid", name: "Court 2" },
];

describe("isValidVenueCalendarDate", () => {
  it("accepts valid YYYY-MM-DD calendar dates in Asia/Manila", () => {
    expect(isValidVenueCalendarDate("2026-12-11", VENUE_TZ)).toBe(true);
    expect(isValidVenueCalendarDate("2028-02-29", VENUE_TZ)).toBe(true);
  });

  it("rejects malformed strings and impossible calendar dates", () => {
    expect(isValidVenueCalendarDate("2026-02-30", VENUE_TZ)).toBe(false);
    expect(isValidVenueCalendarDate("2026-13-01", VENUE_TZ)).toBe(false);
    expect(isValidVenueCalendarDate("12/11/2026", VENUE_TZ)).toBe(false);
    expect(isValidVenueCalendarDate("abc", VENUE_TZ)).toBe(false);
    expect(isValidVenueCalendarDate("", VENUE_TZ)).toBe(false);
  });
});

describe("resolveBookingPreselection", () => {
  const minDate = "2026-12-11";
  const maxDate = "2027-01-10";

  it("preserves valid Asia/Manila date and active court with zero notices", () => {
    const result = resolveBookingPreselection({
      rawDate: "2026-12-15",
      rawCourtId: "court-2-uuid",
      minDate,
      maxDate,
      timezone: VENUE_TZ,
      activeCourts: ACTIVE_COURTS,
    });

    expect(result).toEqual({
      date: "2026-12-15",
      courtId: "court-2-uuid",
      notices: [],
    });
  });

  it("defaults omitted params to minDate and first active court with zero notices", () => {
    const result = resolveBookingPreselection({
      minDate,
      maxDate,
      timezone: VENUE_TZ,
      activeCourts: ACTIVE_COURTS,
    });

    expect(result).toEqual({
      date: minDate,
      courtId: "court-1-uuid",
      notices: [],
    });
  });

  it("recovers from invalid strings and impossible dates with a visible notice", () => {
    for (const badDate of ["2026-02-30", "abc", "2026-99-01"]) {
      const result = resolveBookingPreselection({
        rawDate: badDate,
        minDate,
        maxDate,
        timezone: VENUE_TZ,
        activeCourts: ACTIVE_COURTS,
      });
      expect(result.date).toBe(minDate);
      expect(result.notices).toEqual([
        "The requested date wasn't valid, so we've shown the earliest available date.",
      ]);
    }
  });

  it("switches past dates to minDate with a visible notice", () => {
    const result = resolveBookingPreselection({
      rawDate: "2026-12-10",
      minDate,
      maxDate,
      timezone: VENUE_TZ,
      activeCourts: ACTIVE_COURTS,
    });

    expect(result.date).toBe(minDate);
    expect(result.notices).toEqual([
      "Past dates can't be booked, so we've switched to today's live availability.",
    ]);
  });

  it("clamps out-of-window future dates to maxDate with a visible notice", () => {
    const result = resolveBookingPreselection({
      rawDate: "2027-02-01",
      minDate,
      maxDate,
      timezone: VENUE_TZ,
      activeCourts: ACTIVE_COURTS,
    });

    expect(result.date).toBe(maxDate);
    expect(result.notices).toEqual([
      "That date is outside our advance booking window, so we've shown the furthest bookable date.",
    ]);
  });

  it("falls back to first active court when courtId is unknown or inactive", () => {
    const result = resolveBookingPreselection({
      rawDate: "2026-12-15",
      rawCourtId: "inactive-court-id",
      minDate,
      maxDate,
      timezone: VENUE_TZ,
      activeCourts: ACTIVE_COURTS,
    });

    expect(result.date).toBe("2026-12-15");
    expect(result.courtId).toBe("court-1-uuid");
    expect(result.notices).toEqual([
      "The selected court is currently unavailable, so we've selected another open court instead.",
    ]);
  });

  it("returns both notices cleanly when both date and courtId are invalid", () => {
    const result = resolveBookingPreselection({
      rawDate: "2026-02-30",
      rawCourtId: "missing-court",
      minDate,
      maxDate,
      timezone: VENUE_TZ,
      activeCourts: ACTIVE_COURTS,
    });

    expect(result.date).toBe(minDate);
    expect(result.courtId).toBe("court-1-uuid");
    expect(result.notices).toHaveLength(2);
  });

  it("handles an empty activeCourts list without throwing", () => {
    const result = resolveBookingPreselection({
      rawDate: "2026-12-15",
      rawCourtId: "court-1-uuid",
      minDate,
      maxDate,
      timezone: VENUE_TZ,
      activeCourts: [],
    });

    expect(result.date).toBe("2026-12-15");
    expect(result.courtId).toBe("");
    expect(result.notices).toHaveLength(1);
  });
});

describe("hasBookingQueryParams and getLegacyBookingRedirectHref", () => {
  it("detects ?date= and ?courtId= query parameters", () => {
    expect(hasBookingQueryParams({})).toBe(false);
    expect(hasBookingQueryParams({ utm_source: "fb" })).toBe(false);
    expect(hasBookingQueryParams({ date: "2026-12-15" })).toBe(true);
    expect(hasBookingQueryParams({ courtId: "court-2" })).toBe(true);
    expect(
      hasBookingQueryParams({
        date: ["2026-12-15", "2026-12-16"],
        courtId: "court-2",
      }),
    ).toBe(true);
  });

  it("redirects legacy /?date= and /?courtId= queries to clean /book while leaving bare / alone", () => {
    expect(getLegacyBookingRedirectHref({})).toBeNull();
    expect(getLegacyBookingRedirectHref({ utm_source: "fb" })).toBeNull();
    expect(getLegacyBookingRedirectHref({ date: "2026-12-15" })).toBe("/book");
    expect(getLegacyBookingRedirectHref({ courtId: "court-2" })).toBe("/book");
    expect(
      getLegacyBookingRedirectHref({
        date: ["2026-12-15", "2026-12-16"],
        courtId: "court-2",
      }),
    ).toBe("/book");
  });
});
