"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserCheck } from "lucide-react";
import { BrandLogo } from "@/components/shared/BrandLogo";

export function PlayerHeader() {
  const pathname = usePathname();

  return (
    <header className="bg-[#001F49] text-white shadow-sm">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center rounded-md px-1 focus-visible:outline-white"
          aria-label="DinkVision Home"
        >
          <BrandLogo variant="light" />
        </Link>

        <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-1 sm:gap-2">
          <Link
            href="/"
            className={`inline-flex min-h-[44px] items-center rounded-lg px-3 text-sm font-semibold transition-colors ${
              pathname === "/"
                ? "bg-white/15 text-white underline decoration-[#00A99A] decoration-2 underline-offset-4"
                : "text-slate-100 hover:bg-white/10"
            }`}
          >
            Book a Court
          </Link>
          <Link
            href="/booking/status"
            className={`inline-flex min-h-[44px] items-center rounded-lg px-3 text-sm font-semibold transition-colors ${
              pathname?.startsWith("/booking")
                ? "bg-white/15 text-white underline decoration-[#00A99A] decoration-2 underline-offset-4"
                : "text-slate-100 hover:bg-white/10"
            }`}
          >
            My Booking
          </Link>
          <Link
            href="/admin/login"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/20 px-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
          >
            <UserCheck className="h-4 w-4 text-[#7FE3D9]" aria-hidden="true" />
            <span>Admin Login</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
