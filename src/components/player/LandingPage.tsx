"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import {
  BOOKING_DATE_SESSION_KEY,
  buildBookHref,
  isValidVenueCalendarDate,
} from "@/lib/booking/landing";
import type { PublicAvailabilityResponse } from "@/lib/booking/types";
import { formatPhpHourlyRate } from "@/lib/client/format";
import { PlayerFooter } from "./PlayerFooter";

interface LandingPageProps {
  initialAvailability: PublicAvailabilityResponse;
}

const FALLBACK_COURT_IMAGES = [
  "/brand/court-01.jpg",
  "/brand/court-02.jpg",
  "/brand/court-03.jpg",
];

function persistSelectedDate(dateStr: string) {
  try {
    sessionStorage.setItem(BOOKING_DATE_SESSION_KEY, dateStr);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function LandingPage({ initialAvailability }: LandingPageProps) {
  const router = useRouter();
  const { venue, minDate, maxDate, courts } = initialAvailability;

  const [selectedDate, setSelectedDate] = useState<string>(initialAvailability.date);
  const [selectedCourtId, setSelectedCourtId] = useState<string>("");
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(courts.length > 1);
  const [activeSlide, setActiveSlide] = useState(0);

  const syncCarouselMetrics = useCallback(() => {
    const el = carouselRef.current;
    if (!el) return;

    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const left = el.scrollLeft;
    setCanScrollPrev(left > 6);
    setCanScrollNext(left < maxScroll - 6);

    const firstCard = el.firstElementChild as HTMLElement | null;
    if (!firstCard || courts.length <= 1) {
      setActiveSlide(0);
      return;
    }

    const step = firstCard.offsetWidth + 16;
    if (step > 0) {
      const idx = Math.round(left / step);
      setActiveSlide(Math.min(Math.max(0, idx), Math.max(0, courts.length - 1)));
    }
  }, [courts.length]);

  useEffect(() => {
    const frame = requestAnimationFrame(syncCarouselMetrics);
    window.addEventListener("resize", syncCarouselMetrics);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", syncCarouselMetrics);
    };
  }, [syncCarouselMetrics]);

  const scrollByCards = (delta: number) => {
    const el = carouselRef.current;
    if (!el) return;
    const firstCard = el.firstElementChild as HTMLElement | null;
    const step = firstCard ? firstCard.offsetWidth + 16 : Math.max(280, el.clientWidth * 0.75);
    el.scrollBy({ left: delta * step, behavior: "smooth" });
  };

  const scrollToSlide = (index: number) => {
    const el = carouselRef.current;
    if (!el) return;
    const targetCard = el.children[index] as HTMLElement | undefined;
    if (targetCard) {
      el.scrollTo({ left: targetCard.offsetLeft, behavior: "smooth" });
      return;
    }
    const firstCard = el.firstElementChild as HTMLElement | null;
    const step = firstCard ? firstCard.offsetWidth + 16 : 300;
    el.scrollTo({ left: index * step, behavior: "smooth" });
  };

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const stored = sessionStorage.getItem(BOOKING_DATE_SESSION_KEY);
        if (
          stored &&
          isValidVenueCalendarDate(stored, venue.timezone) &&
          stored >= minDate &&
          stored <= maxDate
        ) {
          setSelectedDate(stored);
        }
      } catch {
        // Ignore sessionStorage restrictions
      }
    });
    return () => {
      active = false;
    };
  }, [venue.timezone, minDate, maxDate]);

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate);
    if (isValidVenueCalendarDate(nextDate, venue.timezone)) {
      persistSelectedDate(nextDate);
    }
  };

  const handleQuickBookSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const safeDate =
      isValidVenueCalendarDate(selectedDate, venue.timezone) &&
      selectedDate >= minDate &&
      selectedDate <= maxDate
        ? selectedDate
        : minDate;
    persistSelectedDate(safeDate);
    router.push(
      buildBookHref({
        date: safeDate,
        courtId: selectedCourtId || undefined,
      }),
    );
  };

  return (
    <>
      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-[#001F49] text-white">
          <div className="absolute inset-0">
            <Image
              src="/brand/court-hero-generated.png"
              alt="Modern indoor pickleball courts at BookNPickle"
              fill
              priority
              className="object-cover object-center opacity-50"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#001533]/95 via-[#001F49]/85 to-[#001F49]/45" />
          </div>

          <div className="relative z-10 mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
            <div className="max-w-2xl">
              <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-[#C8EA2B]">
                <span>{venue.name}</span>
                <span aria-hidden="true">·</span>
                <span>Book up to {venue.bookingWindowDays} days ahead</span>
              </p>

              <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-5xl sm:leading-[1.1]">
                Reserve indoor pickleball courts in minutes.
              </h1>

              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-200 sm:text-lg">
                Check real-time hourly court availability, see upfront Philippine Peso rates, and
                upload your GCash receipt for fast venue approval.
              </p>
            </div>

            {/* Hero Quick-Book Bar */}
            <form
              onSubmit={handleQuickBookSubmit}
              aria-label="Quick court availability search"
              className="mt-8 rounded-2xl border border-white/15 bg-white p-3 text-[#0F172A] shadow-xl sm:p-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                <div className="sm:col-span-4">
                  <label
                    htmlFor="hero-quick-date"
                    className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#001F49]"
                  >
                    <Calendar className="h-3.5 w-3.5 text-[#00766B]" aria-hidden="true" />
                    <span>Play date ({venue.timezone})</span>
                  </label>
                  <input
                    id="hero-quick-date"
                    type="date"
                    min={minDate}
                    max={maxDate}
                    value={selectedDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="min-h-[48px] w-full rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] px-3.5 text-sm font-semibold text-[#001F49] focus:border-[#00766B] focus:bg-white"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="hero-quick-court"
                    className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#001F49]"
                  >
                    <MapPin className="h-3.5 w-3.5 text-[#00766B]" aria-hidden="true" />
                    <span>Preferred court</span>
                  </label>
                  <select
                    id="hero-quick-court"
                    value={selectedCourtId}
                    onChange={(e) => setSelectedCourtId(e.target.value)}
                    className="min-h-[48px] w-full rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] px-3.5 text-sm font-semibold text-[#001F49] focus:border-[#00766B] focus:bg-white"
                  >
                    <option value="">All active courts ({courts.length})</option>
                    {courts.map(({ court }) => (
                      <option key={court.id} value={court.id}>
                        {court.name} ({formatPhpHourlyRate(court.hourlyRatePhp)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <button
                    type="submit"
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#C8EA2B] px-5 text-sm font-extrabold text-[#001F49] shadow-sm transition-colors hover:bg-[#B6D81F]"
                  >
                    <span>Check availability</span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </form>

            {/* Trust Strip */}
            <ul className="mt-6 grid grid-cols-1 gap-2.5 text-xs font-semibold text-slate-200 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center lg:gap-x-6">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#C8EA2B]" aria-hidden="true" />
                <span>Live hourly slot availability</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#C8EA2B]" aria-hidden="true" />
                <span>Upfront Philippine Peso rates</span>
              </li>
              <li className="flex items-center gap-2">
                <Clock className="h-4 w-4 shrink-0 text-[#C8EA2B]" aria-hidden="true" />
                <span>{venue.holdDurationMinutes}-minute hold for GCash receipt</span>
              </li>
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#C8EA2B]" aria-hidden="true" />
                <span>Private link to track status anytime</span>
              </li>
            </ul>
          </div>
        </section>

        {/* Courts Carousel Section */}
        <section
          id="courts"
          className="mx-auto max-w-6xl scroll-mt-20 px-4 py-7 sm:px-6 sm:py-8"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#00766B]">
                Our Courts
              </p>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-xl font-extrabold tracking-tight text-[#001F49] sm:text-2xl">
                  A court for every game
                </h2>
                {courts.length > 0 && (
                  <span className="text-xs font-semibold text-slate-500">
                    {courts.length} active {courts.length === 1 ? "court" : "courts"}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-600 sm:text-sm">
                Pick a court below to jump straight into its live hourly schedule.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <Link
                href={buildBookHref({ date: selectedDate })}
                onClick={() => persistSelectedDate(selectedDate)}
                className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-bold text-[#00766B] hover:underline"
              >
                <span>Compare all courts</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>

              {courts.length > 1 && (
                <div className="flex items-center gap-1.5" role="group" aria-label="Carousel controls">
                  <button
                    type="button"
                    onClick={() => scrollByCards(-1)}
                    disabled={!canScrollPrev}
                    aria-label="Previous court"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] bg-white text-[#001F49] shadow-sm transition-colors hover:border-[#001F49]/40 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollByCards(1)}
                    disabled={!canScrollNext}
                    aria-label="Next court"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] bg-white text-[#001F49] shadow-sm transition-colors hover:border-[#001F49]/40 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronRight className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {courts.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-[#DCE3EC] bg-white p-6 text-center shadow-sm">
              <p className="text-base font-bold text-[#001F49]">
                No courts are currently open for online booking.
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Please check back soon or visit the booking calendar for upcoming dates.
              </p>
              <Link
                href="/book"
                className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55]"
              >
                Open booking calendar
              </Link>
            </div>
          ) : (
            <>
              <div
                ref={carouselRef}
                onScroll={syncCarouselMetrics}
                role="region"
                aria-roledescription="carousel"
                aria-label="Available courts"
                className="no-scrollbar mt-4 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth pb-1"
              >
                {courts.map(({ court, hoursLabel, isClosedAllDay }, index) => {
                  const imgSrc =
                    court.imageUrl ||
                    FALLBACK_COURT_IMAGES[index % FALLBACK_COURT_IMAGES.length] ||
                    "/brand/court-01.jpg";
                  return (
                    <article
                      key={court.id}
                      className="group flex w-[84%] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-[#DCE3EC] bg-white shadow-sm transition hover:border-[#00766B]/50 hover:shadow-md sm:w-[calc((100%-1rem)/2)] lg:w-[calc((100%-2rem)/3)]"
                    >
                      <div className="relative h-32 w-full overflow-hidden bg-slate-100 sm:h-36">
                        <Image
                          src={imgSrc}
                          alt={`${court.name} — ${court.surfaceLabel}`}
                          fill
                          className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        <span className="absolute right-2.5 top-2.5 rounded-full bg-[#001F49]/90 px-2.5 py-1 text-xs font-extrabold text-[#C8EA2B] shadow-sm backdrop-blur-sm">
                          {formatPhpHourlyRate(court.hourlyRatePhp)}
                        </span>
                      </div>

                      <div className="flex flex-1 flex-col p-3.5 sm:p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-base font-extrabold text-[#001F49]">
                              {court.name}
                            </h3>
                            <p className="text-xs font-medium text-slate-600">
                              {court.surfaceLabel}
                            </p>
                          </div>
                        </div>

                        <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                          <Clock className="h-3.5 w-3.5 shrink-0 text-[#00766B]" aria-hidden="true" />
                          <span>Today: {isClosedAllDay ? "Closed" : hoursLabel}</span>
                        </div>

                        <div className="mt-3">
                          <Link
                            href={buildBookHref({ date: selectedDate, courtId: court.id })}
                            onClick={() => persistSelectedDate(selectedDate)}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#00766B] bg-[#E6F7F5] px-4 text-sm font-bold text-[#00766B] transition-colors hover:bg-[#00766B] hover:text-white"
                          >
                            <span>View slots</span>
                            <ArrowRight className="h-4 w-4" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {courts.length > 1 && (canScrollPrev || canScrollNext) && (
                <div
                  className="mt-2.5 flex items-center justify-center gap-1.5"
                  role="tablist"
                  aria-label="Court carousel slides"
                >
                  {courts.map(({ court }, index) => {
                    const isActive = index === activeSlide;
                    return (
                      <button
                        key={court.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`Jump to ${court.name}`}
                        onClick={() => scrollToSlide(index)}
                        className="inline-flex min-h-[28px] items-center justify-center px-1"
                      >
                        <span
                          className={`block h-2 rounded-full transition-all ${
                            isActive
                              ? "w-6 bg-[#00766B]"
                              : "w-2 bg-slate-300 hover:bg-slate-400"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>

        {/* How It Works Section */}
        <section
          id="how-it-works"
          className="scroll-mt-20 border-y border-[#DCE3EC] bg-white py-7 sm:py-8"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#00766B]">
                  How It Works
                </p>
                <h2 className="mt-0.5 text-xl font-extrabold tracking-tight text-[#001F49] sm:text-2xl">
                  Three clear steps from court selection to match time
                </h2>
                <p className="mt-1 text-xs text-slate-600 sm:text-sm">
                  No sign-up needed — track approval or upload your GCash receipt via your private
                  booking link.
                </p>
              </div>

              <div className="inline-flex w-fit items-center gap-2 rounded-xl border border-[#DCE3EC] bg-[#F4F7FA] px-3.5 py-2 text-xs font-medium text-slate-700">
                <Clock className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
                <span>{venue.approvalServiceHoursNote}</span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
              <div className="flex flex-col rounded-2xl border border-[#DCE3EC] bg-[#F8FAFC] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#001F49] text-xs font-extrabold text-[#C8EA2B]">
                      01
                    </span>
                    <h3 className="text-sm font-extrabold text-[#001F49] sm:text-base">
                      Pick your court &amp; time
                    </h3>
                  </div>
                  <Calendar className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-sm">
                  Choose your date, active indoor court, and open hourly slots with upfront PHP
                  hourly rates.
                </p>
              </div>

              <div className="flex flex-col rounded-2xl border border-[#DCE3EC] bg-[#F8FAFC] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#001F49] text-xs font-extrabold text-[#C8EA2B]">
                      02
                    </span>
                    <h3 className="text-sm font-extrabold text-[#001F49] sm:text-base">
                      Review &amp; upload GCash proof
                    </h3>
                  </div>
                  <Smartphone className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-sm">
                  Preview your checkout total, accept the Terms &amp; Privacy Notice, and upload
                  your GCash receipt within {venue.holdDurationMinutes} minutes.
                </p>
              </div>

              <div className="flex flex-col rounded-2xl border border-[#DCE3EC] bg-[#F8FAFC] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#001F49] text-xs font-extrabold text-[#C8EA2B]">
                      03
                    </span>
                    <h3 className="text-sm font-extrabold text-[#001F49] sm:text-base">
                      Get staff approval &amp; play
                    </h3>
                  </div>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-sm">
                  Staff verify your payment proof, email your confirmation, and keep your private
                  status link updated.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Closing CTA Band */}
        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-[#001F49] px-6 py-10 text-white shadow-lg sm:px-10 md:flex-row md:items-center">
            <div className="max-w-xl">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#C8EA2B]">
                Live Court Schedule
              </p>
              <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                Ready to lock in your next pickleball session?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-200 sm:text-base">
                Browse open hours right now or check the status of an existing reservation.
              </p>
            </div>

            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <Link
                href={buildBookHref({ date: selectedDate })}
                onClick={() => persistSelectedDate(selectedDate)}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#C8EA2B] px-6 text-sm font-extrabold text-[#001F49] shadow-sm transition-colors hover:bg-[#B6D81F]"
              >
                <span>Book a Court</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/booking/status"
                className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-white/30 bg-white/10 px-5 text-sm font-bold text-white transition-colors hover:bg-white/20"
              >
                My Booking
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PlayerFooter
        venueName={venue.name}
        retentionDays={venue.retentionDays}
        holdDurationMinutes={venue.holdDurationMinutes}
        approvalServiceHoursNote={venue.approvalServiceHoursNote}
      />
    </>
  );
}
