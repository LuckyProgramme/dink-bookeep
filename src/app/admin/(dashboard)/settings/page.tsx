import { getPool } from "@/lib/db";
import { getVenueSettingsAdmin } from "@/lib/booking/config-service";
import { SettingsWorkspace } from "@/components/admin/SettingsWorkspace";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const { venue, retention, policyHistory } = await getVenueSettingsAdmin(getPool());

  return (
    <SettingsWorkspace
      initialVenue={venue}
      initialRetention={retention}
      initialHistory={policyHistory}
    />
  );
}
