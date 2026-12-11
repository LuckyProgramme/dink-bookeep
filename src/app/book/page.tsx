import type { Metadata } from "next";
import { getPool } from "@/lib/db";
import { getPublicAvailability } from "@/lib/booking/availability";
import { resolveBookingPreselection } from "@/lib/booking/landing";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueDateWindowBounds } from "@/lib/time";
import { PlayerHeader } from "@/components/player/PlayerHeader";
import { PlayerFooter } from "@/components/player/PlayerFooter";
import { BookingFlow } from "@/components/player/BookingFlow";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Book a Court — BookNPickle",
  description:
    "Select your pickleball court, date, and hourly slots with live availability.",
};

function firstQueryParam(value?: string | string[]): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[]; courtId?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawDate = firstQueryParam(params.date);
  const rawCourtId = firstQueryParam(params.courtId);

  const pool = getPool();
  const venue = await getPrimaryVenue(pool);
  const now = getServerNow();
  const bounds = getVenueDateWindowBounds(now, venue.timezone, venue.bookingWindowDays);

  const dateResolution = resolveBookingPreselection({
    rawDate,
    minDate: bounds.minDate,
    maxDate: bounds.maxDate,
    timezone: venue.timezone,
    activeCourts: [],
  });

  const initialAvailability = await getPublicAvailability(pool, {
    date: dateResolution.date,
    nowOverride: now,
    venueOverride: venue,
  });

  const finalResolution = resolveBookingPreselection({
    rawDate,
    rawCourtId,
    minDate: initialAvailability.minDate,
    maxDate: initialAvailability.maxDate,
    timezone: venue.timezone,
    activeCourts: initialAvailability.courts.map((c) => ({
      id: c.court.id,
      name: c.court.name,
    })),
  });

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F7FA]">
      <PlayerHeader />
      <div className="flex-1">
        <BookingFlow
          initialAvailability={initialAvailability}
          initialCourtId={finalResolution.courtId}
          preselectionNotices={finalResolution.notices}
        />
      </div>
      <PlayerFooter
        venueName={initialAvailability.venue.name}
        retentionDays={initialAvailability.venue.retentionDays}
        holdDurationMinutes={initialAvailability.venue.holdDurationMinutes}
        approvalServiceHoursNote={initialAvailability.venue.approvalServiceHoursNote}
      />
    </div>
  );
}
