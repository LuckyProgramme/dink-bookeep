import { getPool } from "@/lib/db";
import {
  listClosuresAdmin,
  listCourtBlocksAdmin,
  listCourtsAdmin,
} from "@/lib/booking/config-service";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueLocalDateStr } from "@/lib/time";
import { CourtsWorkspace } from "@/components/admin/CourtsWorkspace";

export const dynamic = "force-dynamic";

export default async function AdminCourtsPage() {
  const pool = getPool();
  const venue = await getPrimaryVenue(pool);
  const todayLocal = getVenueLocalDateStr(getServerNow(), venue.timezone);
  const [courts, blocks, closures] = await Promise.all([
    listCourtsAdmin(pool),
    listCourtBlocksAdmin(pool),
    listClosuresAdmin(pool),
  ]);

  return (
    <CourtsWorkspace
      initialCourts={courts}
      initialBlocks={blocks}
      initialClosures={closures}
      timezone={venue.timezone}
      todayLocal={todayLocal}
    />
  );
}
