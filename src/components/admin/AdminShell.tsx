"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CalendarDays,
  ExternalLink,
  Grid2X2,
  Home,
  Loader2,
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
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    registerAdminUnauthorizedHandler(() => {
      router.push("/admin/login?reason=expired");
    });
    return () => registerAdminUnauthorizedHandler(null);
  }, [router]);

  useEffect(() => {
    if (!confirmLogoutOpen || signingOut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmLogoutOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmLogoutOpen, signingOut]);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await adminFetch("/api/admin/auth/logout", { method: "POST" });
    } catch {
      // Clear navigation even if session already expired
    } finally {
      setConfirmLogoutOpen(false);
      router.push("/admin/login");
      router.refresh();
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7FA] lg:flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col bg-[#001F49] text-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:self-start">
        <div className="shrink-0 border-b border-white/10 px-5 py-5">
          <Link href="/admin/bookings" className="block focus-visible:outline-white">
            <BrandLogo variant="light" />
          </Link>
          <p className="mt-1.5 text-[11px] font-bold uppercase tracking-widest text-[#7FE3D9]">
            Pickleball Bookings Admin
          </p>
        </div>

        <nav aria-label="Admin navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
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

        <div className="shrink-0 border-t border-white/10 p-4">
          <div className="truncate text-sm font-bold text-white">{adminName}</div>
          <div className="truncate text-xs text-slate-300">{adminEmail}</div>
          <Link
            href="/book"
            className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#7FE3D9]/35 bg-white/10 px-3 text-xs font-bold text-[#7FE3D9] transition hover:bg-white/15 hover:text-white focus-visible:outline-white"
          >
            <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>View public booking page</span>
          </Link>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => setConfirmLogoutOpen(true)}
            className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/20 px-3 text-xs font-bold text-white transition hover:border-rose-300/50 hover:bg-rose-500/20 disabled:opacity-60"
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile / Tablet Top Header & Slide-down Drawer */}
      <header className="sticky top-0 z-30 bg-[#001F49] text-white shadow-sm lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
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

        {mobileOpen && (
          <div className="max-h-[calc(100vh-68px)] overflow-y-auto border-t border-white/15 px-4 pb-4 pt-3">
            <nav aria-label="Mobile admin navigation" className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold ${
                      active ? "bg-[#00766B] text-white" : "text-slate-200 hover:bg-white/10"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="mt-3 space-y-2 border-t border-white/15 pt-3 text-xs">
              <div>
                <div className="truncate font-bold">{adminName}</div>
                <div className="truncate text-slate-300">{adminEmail}</div>
              </div>
              <Link
                href="/book"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#7FE3D9]/35 bg-white/10 px-3 text-xs font-bold text-[#7FE3D9] transition hover:bg-white/15 hover:text-white"
              >
                <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>View public booking page</span>
              </Link>
              <button
                type="button"
                disabled={signingOut}
                onClick={() => {
                  setMobileOpen(false);
                  setConfirmLogoutOpen(true);
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/25 px-3 text-xs font-bold text-white transition hover:border-rose-300/50 hover:bg-rose-500/20 disabled:opacity-60"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Content Area */}
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>

      {/* Logout Confirmation Modal */}
      {confirmLogoutOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-logout-title"
          onClick={() => {
            if (!signingOut) setConfirmLogoutOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#DCE3EC] bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                <LogOut className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 id="admin-logout-title" className="text-lg font-extrabold text-[#001F49]">
                  Sign out of Admin?
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  You will need to sign in again to access the BookNPickle admin dashboard.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={signingOut}
                onClick={() => setConfirmLogoutOpen(false)}
                className="min-h-[44px] rounded-xl border border-[#DCE3EC] px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void handleLogout()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 text-sm font-bold text-white hover:bg-rose-800 disabled:opacity-60"
              >
                {signingOut ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Signing out…</span>
                  </>
                ) : (
                  <>
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>Sign out</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
