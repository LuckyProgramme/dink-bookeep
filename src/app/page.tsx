import { redirect } from "next/navigation";
import { getPool } from "@/lib/db";
import { getPublicAvailability } from "@/lib/booking/availability";
import { getLegacyBookingRedirectHref } from "@/lib/booking/landing";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueLocalDateStr } from "@/lib/time";
import { PlayerHeader } from "@/components/player/PlayerHeader";
import { LandingPage } from "@/components/player/LandingPage";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const legacyHref = getLegacyBookingRedirectHref(await searchParams);
  if (legacyHref) {
    redirect(legacyHref);
  }

  const pool = getPool();
  const venue = await getPrimaryVenue(pool);
  const now = getServerNow();
  const todayLocal = getVenueLocalDateStr(now, venue.timezone);
  const initialAvailability = await getPublicAvailability(pool, {
    date: todayLocal,
    nowOverride: now,
    venueOverride: venue,
  });

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F7FA]">
      <PlayerHeader />
      <LandingPage initialAvailability={initialAvailability} />
    </div>
  );
}
