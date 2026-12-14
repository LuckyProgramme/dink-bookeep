import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getPool } from "@/lib/db";
import { getPublicAvailability } from "@/lib/booking/availability";
import {
  BOOKING_COURT_SESSION_KEY,
  BOOKING_DATE_SESSION_KEY,
  hasBookingQueryParams,
  resolveBookingPreselection,
} from "@/lib/booking/landing";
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

export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (hasBookingQueryParams(params)) {
    redirect("/book");
  }

  const cookieStore = await cookies();
  const rawDate = cookieStore.get(BOOKING_DATE_SESSION_KEY)?.value;
  const rawCourtId = cookieStore.get(BOOKING_COURT_SESSION_KEY)?.value;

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
          hasServerSelectionCookies={Boolean(rawDate || rawCourtId)}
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
