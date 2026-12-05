import { getPool } from "@/lib/db";
import { getAdminOverview, listAuditEvents, listNotifications } from "@/lib/booking/admin-service";
import { OverviewWorkspace } from "@/components/admin/OverviewWorkspace";

export const dynamic = "force-dynamic";

export default async function AdminOverviewPage() {
  const pool = getPool();
  const [overview, notifications, auditEvents] = await Promise.all([
    getAdminOverview(pool),
    listNotifications(pool, "ALL"),
    listAuditEvents(pool, 250),
  ]);

  return (
    <OverviewWorkspace
      initialData={{
        overview,
        notifications,
        auditEvents,
      }}
    />
  );
}
