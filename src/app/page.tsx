import { getPool } from "@/lib/db";
import { getPublicAvailability } from "@/lib/booking/availability";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueLocalDateStr } from "@/lib/time";
import { PlayerHeader } from "@/components/player/PlayerHeader";
import { BookingFlow } from "@/components/player/BookingFlow";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const pool = getPool();
  const venue = await getPrimaryVenue(pool);
  const now = getServerNow();
  const todayLocal = getVenueLocalDateStr(now, venue.timezone);
  const initialAvailability = await getPublicAvailability(pool, {
    date: todayLocal,
    durationMinutes: venue.minDurationMinutes,
    nowOverride: now,
    venueOverride: venue,
  });

  return (
    <div className="min-h-screen bg-[#F4F7FA]">
      <PlayerHeader />
      <BookingFlow initialAvailability={initialAvailability} />
    </div>
  );
}
