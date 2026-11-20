import { redirect } from "next/navigation";
import { getServerAdminSession } from "@/lib/auth/admin";
import { AdminLoginForm } from "@/components/admin/AdminLoginForm";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const session = await getServerAdminSession();
  if (session) {
    redirect("/admin/bookings");
  }
  const params = await searchParams;
  return <AdminLoginForm expiredNotice={params.reason === "expired"} />;
}
