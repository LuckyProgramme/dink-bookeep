"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CalendarDays,
  Grid2X2,
  Home,
  LogOut,
  Menu,
  Settings,
  X,
} from "lucide-react";
import { adminFetch, registerAdminUnauthorizedHandler } from "@/lib/client/admin-api";
import { BrandLogo } from "@/components/shared/BrandLogo";

interface AdminShellProps {
  adminName: string;
  adminEmail: string;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: "/admin/overview", label: "Overview", icon: Home },
  { href: "/admin/bookings", label: "Bookings", icon: CalendarDays },
  { href: "/admin/courts", label: "Courts", icon: Grid2X2 },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];

export function AdminShell({ adminName, adminEmail, children }: AdminShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    registerAdminUnauthorizedHandler(() => {
      router.push("/admin/login?reason=expired");
    });
    return () => registerAdminUnauthorizedHandler(null);
  }, [router]);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await adminFetch("/api/admin/auth/logout", { method: "POST" });
    } catch {
      // Clear navigation even if session already expired
    } finally {
      router.push("/admin/login");
      router.refresh();
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7FA] lg:flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between bg-[#001F49] text-white lg:flex">
        <div>
          <div className="border-b border-white/10 px-5 py-5">
            <Link href="/admin/bookings" className="block focus-visible:outline-white">
              <BrandLogo variant="light" />
            </Link>
            <p className="mt-1.5 text-[11px] font-bold uppercase tracking-widest text-[#7FE3D9]">
              Pickleball Bookings Admin
            </p>
          </div>

          <nav aria-label="Admin navigation" className="mt-4 space-y-1 px-3">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition ${
                    active
                      ? "bg-[#00766B] text-white shadow-sm"
                      : "text-slate-200 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-white/10 p-4">
          <div className="truncate text-sm font-bold text-white">{adminName}</div>
          <div className="truncate text-xs text-slate-300">{adminEmail}</div>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleLogout()}
            className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/20 px-3 text-xs font-bold text-white transition hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Sign out</span>
          </button>
          <Link
            href="/"
            className="mt-2 block text-center text-xs font-medium text-[#7FE3D9] hover:underline"
          >
            View public booking page
          </Link>
        </div>
      </aside>

      {/* Mobile / Tablet Top Header */}
      <div className="flex items-center justify-between bg-[#001F49] px-4 py-3 text-white lg:hidden">
        <Link href="/admin/bookings" className="inline-flex min-h-[44px] items-center">
          <BrandLogo variant="light" />
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen((o) => !o)}
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? "Close admin menu" : "Open admin menu"}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Slide-down Navigation Drawer */}
      {mobileOpen && (
        <div className="border-b border-white/15 bg-[#001F49] px-4 pb-4 text-white lg:hidden">
          <nav aria-label="Mobile admin navigation" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold ${
                    active ? "bg-[#00766B] text-white" : "text-slate-200 hover:bg-white/10"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <div className="mt-3 flex items-center justify-between border-t border-white/15 pt-3 text-xs">
            <div>
              <div className="font-bold">{adminName}</div>
              <div className="text-slate-300">{adminEmail}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/25 px-3 font-semibold"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
