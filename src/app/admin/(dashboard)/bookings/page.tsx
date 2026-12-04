import { getPool } from "@/lib/db";
import { getAdminBookingsView } from "@/lib/booking/admin-service";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueLocalDateStr } from "@/lib/time";
import { BookingsWorkspace } from "@/components/admin/BookingsWorkspace";

export const dynamic = "force-dynamic";

export default async function AdminBookingsPage() {
  const pool = getPool();
  const venue = await getPrimaryVenue(pool);
  const now = getServerNow();
  const todayLocal = getVenueLocalDateStr(now, venue.timezone);
  const initialData = await getAdminBookingsView(pool, {
    date: todayLocal,
    view: "day",
    nowOverride: now,
    venueOverride: venue,
  });

  return <BookingsWorkspace initialData={initialData} todayLocal={todayLocal} />;
}
