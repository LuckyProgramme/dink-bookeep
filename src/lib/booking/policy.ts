import type { PoolClient } from "pg";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import {
  formatMinutesTo12h,
  getVenueDateWindowBounds,
  getVenueLocalDateStr,
  isSameVenueLocalDate,
  localDateAndTimeToUtc,
  localDateToUtcRange,
  parseTimeToMinutes,
  startOfCurrentHour,
  toVenueDateTime,
} from "@/lib/time";
import type { DbQueryable } from "@/lib/db";
import type { VenuePolicy } from "./types";

export interface EffectiveOperatingHours {
  isOpen: boolean;
  openTimeHm: string;
  closeTimeHm: string;
  openUtc: Date;
  closeUtc: Date;
  closureReason: string | null;
  hoursLabel: string;
}

export async function getPrimaryVenue(db: DbQueryable): Promise<VenuePolicy> {
  const res = await db.query<{
    id: string;
    slug: string;
    name: string;
    timezone: string;
    slot_interval_minutes: number;
    min_duration_minutes: number;
    max_duration_minutes: number;
    booking_window_days: number;
    min_notice_minutes: number;
    hold_duration_minutes: number;
    approval_service_hours_note: string;
    admin_notification_email: string;
    payment_instructions: string;
    payment_qr_url: string | null;
    has_custom_qr: boolean;
    payment_qr_updated_at: Date | null;
    retention_days: number;
    policy_version: number;
    row_version: number;
  }>(
    `SELECT
       id, slug, name, timezone, slot_interval_minutes, min_duration_minutes,
       max_duration_minutes, booking_window_days, min_notice_minutes,
       hold_duration_minutes, approval_service_hours_note, admin_notification_email,
       payment_instructions, payment_qr_url,
       (payment_qr_data IS NOT NULL) AS has_custom_qr,
       payment_qr_updated_at,
       retention_days, policy_version, row_version
     FROM venues
     ORDER BY created_at ASC
     LIMIT 1`,
  );

  const row = res.rows[0];
  if (!row) {
    throw new NotFoundError("Venue configuration has not been initialized.", "VENUE_NOT_CONFIGURED");
  }

  const paymentQrUrl = row.has_custom_qr
    ? `/api/public/venue/payment-qr?v=${row.payment_qr_updated_at?.getTime() ?? row.row_version}`
    : (row.payment_qr_url ?? "/gcash-reference.jpeg");

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    timezone: row.timezone,
    slotIntervalMinutes: row.slot_interval_minutes,
    minDurationMinutes: row.min_duration_minutes,
    maxDurationMinutes: row.max_duration_minutes,
    bookingWindowDays: row.booking_window_days,
    minNoticeMinutes: row.min_notice_minutes,
    holdDurationMinutes: row.hold_duration_minutes,
    approvalServiceHoursNote: row.approval_service_hours_note,
    adminNotificationEmail: row.admin_notification_email,
    paymentInstructions: row.payment_instructions,
    paymentQrUrl,
    hasCustomPaymentQr: row.has_custom_qr,
    retentionDays: row.retention_days ?? 30,
    policyVersion: row.policy_version,
    rowVersion: row.row_version,
  };
}

export async function resolveCourtsEffectiveHoursForDate(
  db: DbQueryable,
  venue: VenuePolicy,
  courtIds: string[],
  localDate: string,
): Promise<Map<string, EffectiveOperatingHours>> {
  const uniqueCourtIds = Array.from(new Set(courtIds.filter(Boolean)));
  const result = new Map<string, EffectiveOperatingHours>();
  if (uniqueCourtIds.length === 0) {
    return result;
  }

  const { dayOfWeek } = localDateToUtcRange(localDate, venue.timezone);

  const [closureRes, weeklyRes] = await Promise.all([
    db.query<{
      court_id: string | null;
      is_closed: boolean;
      open_time: string | null;
      close_time: string | null;
      reason: string;
    }>(
      `SELECT court_id, is_closed, open_time::text, close_time::text, reason
       FROM special_closures
       WHERE venue_id = $1
         AND closure_date = $2::date
         AND (court_id = ANY($3::uuid[]) OR court_id IS NULL)`,
      [venue.id, localDate, uniqueCourtIds],
    ),
    db.query<{
      court_id: string;
      is_open: boolean;
      open_time: string;
      close_time: string;
    }>(
      `SELECT court_id, is_open, open_time::text, close_time::text
       FROM court_weekly_hours
       WHERE court_id = ANY($1::uuid[]) AND day_of_week = $2`,
      [uniqueCourtIds, dayOfWeek],
    ),
  ]);

  let venueClosure: (typeof closureRes.rows)[number] | undefined;
  const courtClosureMap = new Map<string, (typeof closureRes.rows)[number]>();
  for (const row of closureRes.rows) {
    if (row.court_id === null) {
      venueClosure = row;
    } else {
      courtClosureMap.set(row.court_id, row);
    }
  }

  const weeklyMap = new Map<string, (typeof weeklyRes.rows)[number]>();
  for (const row of weeklyRes.rows) {
    weeklyMap.set(row.court_id, row);
  }

  const dummy = localDateAndTimeToUtc(localDate, "00:00", venue.timezone);

  for (const courtId of uniqueCourtIds) {
    const closure = courtClosureMap.get(courtId) ?? venueClosure;
    if (closure) {
      if (closure.is_closed) {
        result.set(courtId, {
          isOpen: false,
          openTimeHm: "00:00",
          closeTimeHm: "00:00",
          openUtc: dummy,
          closeUtc: dummy,
          closureReason: closure.reason,
          hoursLabel: `Closed (${closure.reason})`,
        });
        continue;
      }

      const openHm = closure.open_time!.slice(0, 5);
      const closeHm = closure.close_time!.slice(0, 5);
      result.set(courtId, {
        isOpen: true,
        openTimeHm: openHm,
        closeTimeHm: closeHm,
        openUtc: localDateAndTimeToUtc(localDate, openHm, venue.timezone),
        closeUtc: localDateAndTimeToUtc(localDate, closeHm, venue.timezone),
        closureReason: closure.reason,
        hoursLabel: `${formatMinutesTo12h(parseTimeToMinutes(openHm))} – ${formatMinutesTo12h(parseTimeToMinutes(closeHm))} (${closure.reason})`,
      });
      continue;
    }

    const weekly = weeklyMap.get(courtId);
    if (!weekly || !weekly.is_open) {
      result.set(courtId, {
        isOpen: false,
        openTimeHm: "00:00",
        closeTimeHm: "00:00",
        openUtc: dummy,
        closeUtc: dummy,
        closureReason: "Closed by weekly schedule",
        hoursLabel: "Closed",
      });
      continue;
    }

    const openHm = weekly.open_time.slice(0, 5);
    const closeHm = weekly.close_time.slice(0, 5);
    result.set(courtId, {
      isOpen: true,
      openTimeHm: openHm,
      closeTimeHm: closeHm,
      openUtc: localDateAndTimeToUtc(localDate, openHm, venue.timezone),
      closeUtc: localDateAndTimeToUtc(localDate, closeHm, venue.timezone),
      closureReason: null,
      hoursLabel: `${formatMinutesTo12h(parseTimeToMinutes(openHm))} – ${formatMinutesTo12h(parseTimeToMinutes(closeHm))}`,
    });
  }

  return result;
}

export async function resolveCourtEffectiveHoursForDate(
  db: DbQueryable,
  venue: VenuePolicy,
  courtId: string,
  localDate: string,
): Promise<EffectiveOperatingHours> {
  const hoursMap = await resolveCourtsEffectiveHoursForDate(db, venue, [courtId], localDate);
  return hoursMap.get(courtId)!;
}

export async function validateBookingIntervalAgainstPolicy(
  client: PoolClient,
  opts: {
    venue: VenuePolicy;
    courtId: string;
    startsAt: Date;
    endsAt: Date;
    now: Date;
    mode: "GUEST" | "ADMIN_MANUAL" | "ADMIN_RESCHEDULE";
  },
): Promise<{ courtName: string; isActive: boolean }> {
  const { venue, courtId, startsAt, endsAt, now, mode } = opts;

  if (!(startsAt < endsAt)) {
    throw new ValidationError("Start time must be before end time.");
  }

  const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
  if (
    durationMinutes < venue.minDurationMinutes ||
    durationMinutes > venue.maxDurationMinutes ||
    durationMinutes % venue.slotIntervalMinutes !== 0
  ) {
    throw new ValidationError(
      `Booking duration must be between ${venue.minDurationMinutes} and ${venue.maxDurationMinutes} minutes in ${venue.slotIntervalMinutes}-minute increments.`,
    );
  }

  const localStart = toVenueDateTime(startsAt, venue.timezone);
  const startMinutesOfDay = localStart.hour * 60 + localStart.minute;
  if (
    localStart.second !== 0 ||
    localStart.millisecond !== 0 ||
    startMinutesOfDay % venue.slotIntervalMinutes !== 0
  ) {
    throw new ValidationError(
      `Start time must align with ${venue.slotIntervalMinutes}-minute venue slot intervals.`,
    );
  }

  if (!isSameVenueLocalDate(startsAt, endsAt, venue.timezone)) {
    throw new ValidationError(
      `Bookings cannot cross local midnight in ${venue.timezone}.`,
    );
  }

  const courtRes = await client.query<{
    id: string;
    name: string;
    is_active: boolean;
    venue_id: string;
  }>(`SELECT id, name, is_active, venue_id FROM courts WHERE id = $1`, [courtId]);
  const court = courtRes.rows[0];
  if (!court || court.venue_id !== venue.id) {
    throw new NotFoundError("Selected court was not found.");
  }
  if (!court.is_active) {
    throw new ConflictError("COURT_INACTIVE", `${court.name} is currently unavailable for booking.`);
  }

  const localDate = getVenueLocalDateStr(startsAt, venue.timezone);
  const { minDate, maxDate } = getVenueDateWindowBounds(now, venue.timezone, venue.bookingWindowDays);

  if (localDate < minDate || localDate > maxDate) {
    throw new ValidationError(
      `Bookings are only permitted within the ${venue.bookingWindowDays}-day booking window (${minDate} to ${maxDate} ${venue.timezone}).`,
    );
  }

  if (mode === "GUEST") {
    const earliestAllowed = new Date(now.getTime() + venue.minNoticeMinutes * 60_000);
    if (startsAt.getTime() < earliestAllowed.getTime()) {
      throw new ValidationError(
        `Online requests must start at least ${venue.minNoticeMinutes} minutes from now.`,
      );
    }
  } else {
    // Admin walk-in & reschedule: allow imminent/current-hour walk-in bookings whose end is still in the future
    const hourFloor = startOfCurrentHour(now);
    if (startsAt.getTime() < hourFloor.getTime() || endsAt.getTime() <= now.getTime()) {
      throw new ValidationError("Cannot book or reschedule into a time slot that has already ended.");
    }
  }

  const hours = await resolveCourtEffectiveHoursForDate(client, venue, courtId, localDate);
  if (!hours.isOpen) {
    throw new ConflictError(
      "OUTSIDE_OPERATING_HOURS",
      `${court.name} is closed on ${localDate}${hours.closureReason ? ` (${hours.closureReason})` : ""}.`,
    );
  }

  if (startsAt.getTime() < hours.openUtc.getTime() || endsAt.getTime() > hours.closeUtc.getTime()) {
    throw new ConflictError(
      "OUTSIDE_OPERATING_HOURS",
      `Selected time falls outside ${court.name}'s operating hours (${hours.hoursLabel}).`,
    );
  }

  return { courtName: court.name, isActive: court.is_active };
}
