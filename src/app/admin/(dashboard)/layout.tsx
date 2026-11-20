import { redirect } from "next/navigation";
import { getServerAdminSession } from "@/lib/auth/admin";
import { AdminShell } from "@/components/admin/AdminShell";

export const dynamic = "force-dynamic";

export default async function AdminDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerAdminSession();
  if (!session) {
    redirect("/admin/login");
  }

  return (
    <AdminShell adminName={session.fullName} adminEmail={session.email}>
      {children}
    </AdminShell>
  );
}
