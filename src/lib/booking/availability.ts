import type { Pool } from "pg";
import { getPool } from "@/lib/db";
import { ValidationError } from "@/lib/errors";
import {
  addMinutes,
  formatVenueTime,
  getServerNow,
  getVenueDateWindowBounds,
  isSameVenueLocalDate,
  localDateToUtcRange,
} from "@/lib/time";
import { getPrimaryVenue, resolveCourtsEffectiveHoursForDate } from "./policy";
import type {
  AvailabilitySlot,
  CourtAvailability,
  PublicAvailabilityResponse,
  VenuePolicy,
} from "./types";

interface ActiveAllocationRow {
  court_id: string;
  starts_at: Date;
  ends_at: Date;
  kind: "BOOKING" | "BLOCK";
}

export async function getPublicAvailability(
  pool: Pool = getPool(),
  opts: {
    date: string;
    durationMinutes: number;
    courtId?: string;
    nowOverride?: Date;
    venueOverride?: VenuePolicy;
  },
): Promise<PublicAvailabilityResponse> {
  const now = getServerNow(opts.nowOverride);
  const venue = opts.venueOverride ?? (await getPrimaryVenue(pool));

  if (
    !Number.isInteger(opts.durationMinutes) ||
    opts.durationMinutes < venue.minDurationMinutes ||
    opts.durationMinutes > venue.maxDurationMinutes ||
    opts.durationMinutes % venue.slotIntervalMinutes !== 0
  ) {
    throw new ValidationError(
      `Duration must be between ${venue.minDurationMinutes} and ${venue.maxDurationMinutes} minutes in ${venue.slotIntervalMinutes}-minute increments.`,
    );
  }

  const { dayStartUtc, dayEndUtc } = localDateToUtcRange(opts.date, venue.timezone);
  const { minDate, maxDate } = getVenueDateWindowBounds(
    now,
    venue.timezone,
    venue.bookingWindowDays,
  );
  const inBookingWindow = opts.date >= minDate && opts.date <= maxDate;

  const courtsRes = await pool.query<{
    id: string;
    name: string;
    surface_label: string;
    image_url: string | null;
  }>(
    `SELECT id, name, surface_label, image_url
     FROM courts
     WHERE venue_id = $1
       AND is_active = true
       ${opts.courtId ? "AND id = $2" : ""}
     ORDER BY sort_order ASC, name ASC`,
    opts.courtId ? [venue.id, opts.courtId] : [venue.id],
  );

  const courtIds = courtsRes.rows.map((c) => c.id);

  // Fetch active allocations and batched court operating hours in parallel.
  // Immediately exclude expired holds from availability reads even before worker sweeps;
  // receipt-uploaded PENDING bookings (expires_at IS NULL) stay held for admin review.
  const [allocRes, hoursByCourt] =
    courtIds.length > 0
      ? await Promise.all([
          pool.query<ActiveAllocationRow>(
            `SELECT a.court_id, a.starts_at, a.ends_at, a.kind
             FROM allocations a
             LEFT JOIN bookings b ON b.id = a.booking_id
             WHERE a.court_id = ANY($1::uuid[])
               AND a.is_active = true
               AND a.interval_range && tstzrange($2, $3, '[)')
               AND (
                 a.kind = 'BLOCK'
                 OR (
                   b.id IS NOT NULL
                   AND NOT (
                     b.status IN ('AWAITING_PAYMENT_PROOF', 'PENDING')
                     AND b.expires_at IS NOT NULL
                     AND b.expires_at <= $4
                   )
                 )
               )`,
            [courtIds, dayStartUtc, dayEndUtc, now],
          ),
          resolveCourtsEffectiveHoursForDate(pool, venue, courtIds, opts.date),
        ])
      : [{ rows: [] as ActiveAllocationRow[] }, new Map()];

  const allocByCourt = new Map<string, ActiveAllocationRow[]>();
  for (const row of allocRes.rows) {
    const list = allocByCourt.get(row.court_id) ?? [];
    list.push(row);
    allocByCourt.set(row.court_id, list);
  }

  const noticeCutoffMs = now.getTime() + venue.minNoticeMinutes * 60_000;
  const courts: CourtAvailability[] = [];

  for (const court of courtsRes.rows) {
    const hours = hoursByCourt.get(court.id)!;
    const courtAllocs = allocByCourt.get(court.id) ?? [];
    const slots: AvailabilitySlot[] = [];

    if (hours.isOpen) {
      let cursor = new Date(hours.openUtc.getTime());
      while (cursor.getTime() < hours.closeUtc.getTime()) {
        const slotEnd = addMinutes(cursor, opts.durationMinutes);
        const startMs = cursor.getTime();
        const endMs = slotEnd.getTime();

        let available = true;
        let reasonCode: AvailabilitySlot["reasonCode"] = "AVAILABLE";

        if (!inBookingWindow) {
          available = false;
          reasonCode = "OUTSIDE_WINDOW";
        } else if (!isSameVenueLocalDate(cursor, slotEnd, venue.timezone)) {
          available = false;
          reasonCode = "CROSSES_MIDNIGHT";
        } else if (endMs > hours.closeUtc.getTime()) {
          available = false;
          reasonCode = "OUTSIDE_HOURS";
        } else if (startMs < noticeCutoffMs) {
          available = false;
          reasonCode = "NOTICE_PERIOD";
        } else {
          // Half-open overlap check: a.starts_at < slotEnd && a.ends_at > cursor
          const conflict = courtAllocs.find(
            (a) => a.starts_at.getTime() < endMs && a.ends_at.getTime() > startMs,
          );
          if (conflict) {
            available = false;
            reasonCode = conflict.kind === "BLOCK" ? "BLOCKED" : "OCCUPIED";
          }
        }

        slots.push({
          startIso: cursor.toISOString(),
          endIso: slotEnd.toISOString(),
          label: formatVenueTime(cursor, venue.timezone),
          available,
          reasonCode,
        });

        cursor = addMinutes(cursor, venue.slotIntervalMinutes);
      }
    }

    courts.push({
      court: {
        id: court.id,
        name: court.name,
        surfaceLabel: court.surface_label,
        imageUrl: court.image_url,
      },
      isClosedAllDay: !hours.isOpen,
      hoursLabel: hours.hoursLabel,
      closureReason: hours.closureReason,
      slots,
    });
  }

  return {
    venue: {
      name: venue.name,
      timezone: venue.timezone,
      slotIntervalMinutes: venue.slotIntervalMinutes,
      minDurationMinutes: venue.minDurationMinutes,
      maxDurationMinutes: venue.maxDurationMinutes,
      bookingWindowDays: venue.bookingWindowDays,
      minNoticeMinutes: venue.minNoticeMinutes,
      holdDurationMinutes: venue.holdDurationMinutes,
      approvalServiceHoursNote: venue.approvalServiceHoursNote,
    },
    date: opts.date,
    minDate,
    maxDate,
    durationMinutes: opts.durationMinutes,
    serverNowIso: now.toISOString(),
    courts,
  };
}
