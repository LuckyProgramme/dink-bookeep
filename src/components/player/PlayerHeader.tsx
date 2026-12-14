"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLogo } from "@/components/shared/BrandLogo";

export function PlayerHeader() {
  const pathname = usePathname();
  const isLanding = pathname === "/";
  const isBookingFlow = pathname === "/book";
  const isMyBooking = pathname?.startsWith("/booking");

  const courtsHref = isLanding ? "#courts" : "/#courts";
  const howItWorksHref = isLanding ? "#how-it-works" : "/#how-it-works";

  return (
    <header className="sticky top-0 z-30 border-b border-[#DCE3EC] bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-4 sm:px-6">
        <Link
          href="/"
          className="inline-flex min-h-[44px] shrink-0 items-center rounded-lg px-1 focus-visible:outline-[#00766B]"
          aria-label="BookNPickle Home"
        >
          <BrandLogo variant="dark" className="h-7 w-auto sm:h-8" />
        </Link>

        <nav
          aria-label="Section navigation"
          className="hidden items-center gap-1 md:flex"
        >
          <Link
            href={courtsHref}
            className="inline-flex min-h-[44px] items-center rounded-lg px-3 text-sm font-semibold text-[#001F49] transition-colors hover:bg-slate-100 hover:text-[#00766B]"
          >
            Our Courts
          </Link>
          <Link
            href={howItWorksHref}
            className="inline-flex min-h-[44px] items-center rounded-lg px-3 text-sm font-semibold text-[#001F49] transition-colors hover:bg-slate-100 hover:text-[#00766B]"
          >
            How It Works
          </Link>
        </nav>

        <nav
          aria-label="Primary actions"
          className="flex shrink-0 items-center gap-1.5 sm:gap-2.5"
        >
          <Link
            href="/booking/status"
            className={`inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border px-2.5 text-xs font-bold transition-colors sm:px-4 sm:text-sm ${
              isMyBooking
                ? "border-[#001F49] bg-[#001F49]/5 text-[#001F49]"
                : "border-[#DCE3EC] bg-white text-[#001F49] hover:border-[#001F49]/40 hover:bg-slate-50"
            }`}
          >
            My Booking
          </Link>
          <Link
            href="/book"
            prefetch={false}
            aria-current={isBookingFlow ? "page" : undefined}
            className={`inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl px-3 text-xs font-bold text-white shadow-sm transition-colors sm:px-4 sm:text-sm ${
              isBookingFlow
                ? "bg-[#005E55] ring-2 ring-[#C8EA2B]"
                : "bg-[#00766B] hover:bg-[#005E55]"
            }`}
          >
            Book a Court
          </Link>
        </nav>
      </div>
    </header>
  );
}
