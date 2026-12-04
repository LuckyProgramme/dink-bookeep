"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  MapPin,
  RefreshCw,
} from "lucide-react";
import type { PublicAvailabilityResponse } from "@/lib/booking/types";
import {
  addDaysLocal,
  formatClientTimeRange,
  formatClientVenueShortDate,
  listDateRange,
} from "@/lib/client/format";

interface BookingFlowProps {
  initialAvailability: PublicAvailabilityResponse;
}

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `dv-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function BookingFlow({ initialAvailability }: BookingFlowProps) {
  const router = useRouter();
  const [availability, setAvailability] = useState<PublicAvailabilityResponse>(initialAvailability);
  const [selectedDate, setSelectedDate] = useState<string>(initialAvailability.date);
  const [durationMinutes, setDurationMinutes] = useState<number>(initialAvailability.durationMinutes);
  const [selectedCourtId, setSelectedCourtId] = useState<string>(
    initialAvailability.courts[0]?.court.id ?? "",
  );
  const [selectedStartIso, setSelectedStartIso] = useState<string>("");

  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    slot?: string;
  }>({});

  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [dateWindowOffset, setDateWindowOffset] = useState(0);
  const [isOffline, setIsOffline] = useState(false);

  // Per-submission-intent idempotency key: preserved on network timeout retries,
  // reset only when user changes slot or contact input.
  const idempotencyKeyRef = useRef<string>(generateUuid());
  const fetchAbortRef = useRef<AbortController | null>(null);
  const lastFetchedAtRef = useRef<number>(0);
  const rotateIdempotencyKey = useCallback(() => {
    idempotencyKeyRef.current = generateUuid();
  }, []);

  useEffect(() => {
    lastFetchedAtRef.current = Date.now();
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const syncOnline = () => setIsOffline(!navigator.onLine);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  const allDates = useMemo(
    () => listDateRange(availability.minDate, availability.maxDate, availability.venue.timezone),
    [availability.minDate, availability.maxDate, availability.venue.timezone],
  );

  const visibleDates = useMemo(() => {
    const pageSize = 4;
    const maxOffset = Math.max(0, allDates.length - pageSize);
    const safeOffset = Math.min(dateWindowOffset, maxOffset);
    return allDates.slice(safeOffset, safeOffset + pageSize);
  }, [allDates, dateWindowOffset]);

  const fetchAvailability = useCallback(
    async (targetDate: string, targetDuration: number) => {
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setLoadingAvailability(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({
          date: targetDate,
          durationMinutes: String(targetDuration),
        });
        const res = await fetch(`/api/public/availability?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message ?? "Failed to load court availability.");
        }
        const next = data as PublicAvailabilityResponse;
        lastFetchedAtRef.current = Date.now();
        setAvailability(next);
        setSelectedCourtId((prev) =>
          next.courts.some((c) => c.court.id === prev)
            ? prev
            : (next.courts[0]?.court.id ?? ""),
        );
        // Clear selected start if no longer available
        setSelectedStartIso((prevStart) => {
          if (!prevStart) return "";
          const activeCourt = next.courts.find((c) => c.court.id === selectedCourtId) ?? next.courts[0];
          const match = activeCourt?.slots.find((s) => s.startIso === prevStart && s.available);
          return match ? prevStart : "";
        });
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setLoadError(
          err instanceof Error ? err.message : "Could not refresh live availability. Please try again.",
        );
      } finally {
        if (fetchAbortRef.current === controller) {
          setLoadingAvailability(false);
        }
      }
    },
    [selectedCourtId],
  );

  // Refresh availability on window focus with a 30s cooldown (FR01)
  useEffect(() => {
    const FOCUS_REFETCH_COOLDOWN_MS = 30_000;
    const onFocus = () => {
      if (navigator.onLine && Date.now() - lastFetchedAtRef.current >= FOCUS_REFETCH_COOLDOWN_MS) {
        void fetchAvailability(selectedDate, durationMinutes);
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [fetchAvailability, selectedDate, durationMinutes]);

  const selectedCourt = useMemo(
    () =>
      availability.courts.find((c) => c.court.id === selectedCourtId) ??
      availability.courts[0] ??
      null,
    [availability.courts, selectedCourtId],
  );

  const selectedSlot = useMemo(
    () => selectedCourt?.slots.find((s) => s.startIso === selectedStartIso && s.available) ?? null,
    [selectedCourt, selectedStartIso],
  );

  const durationOptions = useMemo(() => {
    const opts: number[] = [];
    for (
      let d = availability.venue.minDurationMinutes;
      d <= availability.venue.maxDurationMinutes;
      d += availability.venue.slotIntervalMinutes
    ) {
      opts.push(d);
    }
    return opts;
  }, [
    availability.venue.minDurationMinutes,
    availability.venue.maxDurationMinutes,
    availability.venue.slotIntervalMinutes,
  ]);

  const handleDateChange = (dateStr: string) => {
    setSelectedDate(dateStr);
    setSelectedStartIso("");
    setSubmitError(null);
    rotateIdempotencyKey();
    void fetchAvailability(dateStr, durationMinutes);
  };

  const handleDurationChange = (nextDuration: number) => {
    setDurationMinutes(nextDuration);
    setSelectedStartIso("");
    setSubmitError(null);
    rotateIdempotencyKey();
    void fetchAvailability(selectedDate, nextDuration);
  };

  const handleCourtSelect = (courtId: string) => {
    setSelectedCourtId(courtId);
    setSelectedStartIso("");
    setSubmitError(null);
    rotateIdempotencyKey();
  };

  const selectedDateMeta = formatClientVenueShortDate(
    selectedDate,
    availability.venue.timezone,
  );

  const anyAvailableSlotOnSelectedCourt = Boolean(
    selectedCourt?.slots.some((s) => s.available),
  );

  const validateClientForm = (): boolean => {
    const errs: typeof fieldErrors = {};
    if (!selectedCourt || !selectedSlot) {
      errs.slot = "Please choose an available court and start time.";
    }
    if (customerName.trim().length < 2) {
      errs.customerName = "Enter your full name (at least 2 characters).";
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      errs.customerEmail = "Enter a valid email address.";
    }
    const digits = customerPhone.replace(/[^\d]/g, "");
    if (digits.length < 7 || digits.length > 15) {
      errs.customerPhone = "Enter a valid mobile number (7 to 15 digits).";
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!validateClientForm() || !selectedCourt || !selectedSlot) {
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/public/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          courtId: selectedCourt.court.id,
          startsAt: selectedSlot.startIso,
          durationMinutes,
          customerName: customerName.trim(),
          customerEmail: customerEmail.trim(),
          customerPhone: customerPhone.trim(),
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const errCode = data?.error?.code;
        const errMsg = data?.error?.message ?? "Unable to submit booking request.";
        if (errCode === "SLOT_UNAVAILABLE" && data?.error?.details?.freshAvailability) {
          setAvailability(data.error.details.freshAvailability as PublicAvailabilityResponse);
          setSelectedStartIso("");
          rotateIdempotencyKey();
        }
        setSubmitError(errMsg);
        return;
      }

      if (data?.privateStatusUrl) {
        try {
          sessionStorage.setItem("dv_last_private_url", data.privateStatusUrl);
        } catch {
          // Ignore storage errors in strict privacy mode
        }
      }

      router.push("/booking/status");
    } catch {
      setSubmitError(
        "Network error while submitting your request. Keep your details and click Request booking again to safely retry.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const tomorrowDate = addDaysLocal(
    availability.minDate,
    1,
    availability.venue.timezone,
  );

  return (
    <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6">
      {/* Hero Banner */}
      <section className="relative mb-6 overflow-hidden rounded-2xl bg-[#001F49] shadow-md">
        <div className="relative h-44 w-full sm:h-52">
          <Image
            src="/brand/hero-court.jpg"
            alt="DinkVision indoor pickleball courts"
            fill
            className="object-cover object-center opacity-55"
            priority
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#001F49]/95 via-[#001F49]/80 to-[#001F49]/35" />
          <div className="relative z-10 flex h-full flex-col justify-center px-6 py-6 sm:px-10">
            <p className="text-xs font-bold uppercase tracking-wider text-[#7FE3D9]">
              {availability.venue.name} • {availability.venue.timezone}
            </p>
            <h1 className="mt-1.5 text-2xl font-extrabold tracking-tight text-white sm:text-4xl">
              Your next game starts here.
            </h1>
            <p className="mt-2 max-w-xl text-sm text-slate-100 sm:text-base">
              Choose your court and time. We&apos;ll confirm your request.
            </p>
          </div>
        </div>
      </section>

      {/* Main 2-column Desktop / Single-column Mobile Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* LEFT: Date, Court, Start Times, Duration */}
        <section
          aria-label="Court and time selection"
          className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm sm:p-6 lg:col-span-7"
        >
          {/* Date Strip Header */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDateWindowOffset((o) => Math.max(0, o - 4))}
              disabled={dateWindowOffset === 0}
              aria-label="Previous dates"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#DCE3EC] text-[#001F49] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <h2 className="text-base font-bold text-[#001F49] sm:text-lg">
              {selectedDateMeta.monthYear}
            </h2>
            <button
              type="button"
              onClick={() =>
                setDateWindowOffset((o) => Math.min(Math.max(0, allDates.length - 4), o + 4))
              }
              disabled={dateWindowOffset + 4 >= allDates.length}
              aria-label="Next dates"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#DCE3EC] text-[#001F49] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* 4 Visible Day Pills */}
          <div className="mt-4 grid grid-cols-4 gap-2 sm:gap-3" role="group" aria-label="Select date">
            {visibleDates.map((d) => {
              const meta = formatClientVenueShortDate(d, availability.venue.timezone);
              const active = d === selectedDate;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleDateChange(d)}
                  aria-pressed={active}
                  className={`flex min-h-[60px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center ${
                    active
                      ? "border-[#00766B] bg-[#00766B] text-white shadow-sm"
                      : "border-[#DCE3EC] bg-white text-[#001F49] hover:border-[#00A99A] hover:bg-[#E6F7F5]/40"
                  }`}
                >
                  <span className={`text-xs font-medium ${active ? "text-teal-50" : "text-slate-600"}`}>
                    {meta.weekday}
                  </span>
                  <span className="text-lg font-extrabold leading-tight">{meta.dayNum}</span>
                </button>
              );
            })}
          </div>

          {/* Court Cards */}
          <div className="mt-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#001F49]">Choose your court</h2>
              <button
                type="button"
                onClick={() => void fetchAvailability(selectedDate, durationMinutes)}
                disabled={loadingAvailability}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-[#00766B] hover:bg-[#E6F7F5]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingAvailability ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>

            {availability.courts.length === 0 ? (
              <div className="mt-3 rounded-xl border border-[#DCE3EC] bg-slate-50 p-4 text-sm text-slate-700">
                No active courts are currently configured for booking.
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {availability.courts.map((item) => {
                  const isSelected = item.court.id === selectedCourt?.court.id;
                  return (
                    <button
                      key={item.court.id}
                      type="button"
                      onClick={() => handleCourtSelect(item.court.id)}
                      aria-pressed={isSelected}
                      className={`group overflow-hidden rounded-xl border text-left transition ${
                        isSelected
                          ? "border-2 border-[#00766B] bg-[#E6F7F5]/40 shadow-sm"
                          : "border-[#DCE3EC] bg-white hover:border-[#00A99A]"
                      }`}
                    >
                      <div className="relative h-24 w-full bg-[#001F49]">
                        <Image
                          src={item.court.imageUrl || "/brand/court-01.jpg"}
                          alt={item.court.name}
                          fill
                          className="object-cover"
                        />
                        {isSelected && (
                          <span className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#00766B] text-white shadow">
                            <Check className="h-4 w-4" aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <div className="p-3">
                        <div className="font-bold text-[#001F49]">{item.court.name}</div>
                        <div className="mt-0.5 flex items-center gap-1 text-xs text-slate-600">
                          <MapPin className="h-3.5 w-3.5 text-[#00766B]" aria-hidden="true" />
                          <span>{item.court.surfaceLabel}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Available Start Times */}
          <div className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#001F49]">Available start times</h2>
              {selectedCourt && (
                <span className="text-xs font-medium text-slate-600">
                  Hours: {selectedCourt.hoursLabel}
                </span>
              )}
            </div>

            {loadError && (
              <div
                role="alert"
                className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
                  <span>{loadError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchAvailability(selectedDate, durationMinutes)}
                  className="shrink-0 font-semibold underline"
                >
                  Retry
                </button>
              </div>
            )}

            {loadingAvailability && !selectedCourt ? (
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div key={idx} className="h-11 animate-pulse rounded-lg bg-slate-200" />
                ))}
              </div>
            ) : !selectedCourt || selectedCourt.isClosedAllDay || selectedCourt.slots.length === 0 ? (
              <div className="mt-3 rounded-xl border border-[#DCE3EC] bg-slate-50 p-4 text-sm text-slate-700">
                <p className="font-semibold text-[#001F49]">No availability on this date.</p>
                <p className="mt-1">
                  {selectedCourt?.closureReason
                    ? `Closed: ${selectedCourt.closureReason}.`
                    : "Please select another date or court."}
                </p>
                {selectedDate === availability.minDate && tomorrowDate <= availability.maxDate && (
                  <button
                    type="button"
                    onClick={() => handleDateChange(tomorrowDate)}
                    className="mt-3 inline-flex min-h-[44px] items-center rounded-lg bg-[#00766B] px-4 text-sm font-semibold text-white hover:bg-[#005E55]"
                  >
                    Check tomorrow ({tomorrowDate})
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="relative mt-3">
                  <div
                    className={`grid grid-cols-3 gap-2 transition-opacity sm:grid-cols-4 ${
                      loadingAvailability ? "pointer-events-none opacity-50" : ""
                    }`}
                    role="group"
                    aria-label="Start time slots"
                    aria-busy={loadingAvailability}
                  >
                  {selectedCourt.slots.map((slot) => {
                    const isChosen = slot.startIso === selectedStartIso;
                    return (
                      <button
                        key={slot.startIso}
                        type="button"
                        disabled={!slot.available || loadingAvailability}
                        aria-pressed={isChosen}
                        onClick={() => {
                          setSelectedStartIso(slot.startIso);
                          setFieldErrors((prev) => ({ ...prev, slot: undefined }));
                          setSubmitError(null);
                          rotateIdempotencyKey();
                        }}
                        className={`min-h-[44px] rounded-lg border px-2 text-sm font-semibold ${
                          isChosen
                            ? "border-[#00766B] bg-[#00766B] text-white shadow-sm"
                            : slot.available
                              ? "border-[#DCE3EC] bg-white text-[#001F49] hover:border-[#00A99A] hover:bg-[#E6F7F5]/50"
                              : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through"
                        }`}
                      >
                        {slot.label}
                      </button>
                    );
                  })}
                  </div>
                  {loadingAvailability && (
                    <div
                      aria-live="polite"
                      className="absolute inset-0 flex items-center justify-center rounded-xl bg-white/60 backdrop-blur-[1px]"
                    >
                      <span className="inline-flex items-center gap-2 rounded-full border border-[#DCE3EC] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#001F49] shadow-sm">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00766B]" aria-hidden="true" />
                        <span>Updating times…</span>
                      </span>
                    </div>
                  )}
                </div>

                {!anyAvailableSlotOnSelectedCourt && (
                  <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                    All {durationMinutes / 60}-hour intervals on {selectedCourt.court.name} for{" "}
                    {selectedDate} are unavailable or past the {availability.venue.minNoticeMinutes}
                    -minute notice period.
                    {selectedDate === availability.minDate && tomorrowDate <= availability.maxDate && (
                      <button
                        type="button"
                        onClick={() => handleDateChange(tomorrowDate)}
                        className="ml-2 font-bold underline"
                      >
                        Jump to tomorrow
                      </button>
                    )}
                  </div>
                )}

                {/* Legend (with text + color, never color alone) */}
                <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3.5 w-3.5 rounded border border-[#00766B] bg-[#E6F7F5]" />
                    <span>Available</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3.5 w-3.5 rounded border border-slate-300 bg-slate-200" />
                    <span>Unavailable</span>
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Duration Toggle */}
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-[#DCE3EC] pt-4">
            <span className="text-sm font-bold text-[#001F49]">Duration</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Booking duration">
              {durationOptions.map((mins) => {
                const active = durationMinutes === mins;
                const hrs = mins / 60;
                return (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleDurationChange(mins)}
                    className={`min-h-[44px] rounded-lg border px-4 text-sm font-semibold ${
                      active
                        ? "border-[#00766B] bg-[#00766B] text-white"
                        : "border-[#DCE3EC] bg-white text-[#001F49] hover:border-[#00A99A]"
                    }`}
                  >
                    {hrs === 1 ? "1 hour" : `${hrs} hours`}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* RIGHT: Booking Summary & Contact Form */}
        <section
          aria-label="Your booking request"
          className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm sm:p-6 lg:col-span-5"
        >
          <h2 className="text-xl font-extrabold text-[#001F49]">Your booking request</h2>

          {/* Summary Box */}
          <div className="mt-4 space-y-2 rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-4 text-sm">
            <div className="flex items-center gap-2 font-semibold text-[#001F49]">
              <MapPin className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
              <span>{selectedCourt?.court.name ?? "Select a court"}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <Calendar className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
              <span>{selectedDateMeta.full}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <Clock className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
              <span>
                {selectedSlot
                  ? `${formatClientTimeRange(selectedSlot.startIso, selectedSlot.endIso, availability.venue.timezone)} (${availability.venue.timezone})`
                  : "Select an available start time"}
              </span>
            </div>
          </div>

          {fieldErrors.slot && (
            <p role="alert" className="mt-2 text-sm font-medium text-rose-700">
              {fieldErrors.slot}
            </p>
          )}

          {submitError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
            <div>
              <label htmlFor="dv-full-name" className="block text-sm font-semibold text-[#001F49]">
                Full name
              </label>
              <input
                id="dv-full-name"
                name="customerName"
                type="text"
                autoComplete="name"
                required
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, customerName: undefined }));
                  rotateIdempotencyKey();
                }}
                placeholder="Enter your full name"
                className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3.5 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#00766B]"
              />
              {fieldErrors.customerName && (
                <p className="mt-1 text-xs font-medium text-rose-700">{fieldErrors.customerName}</p>
              )}
            </div>

            <div>
              <label htmlFor="dv-email" className="block text-sm font-semibold text-[#001F49]">
                Email address
              </label>
              <input
                id="dv-email"
                name="customerEmail"
                type="email"
                autoComplete="email"
                required
                value={customerEmail}
                onChange={(e) => {
                  setCustomerEmail(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, customerEmail: undefined }));
                  rotateIdempotencyKey();
                }}
                placeholder="Enter your email address"
                className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3.5 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#00766B]"
              />
              {fieldErrors.customerEmail && (
                <p className="mt-1 text-xs font-medium text-rose-700">{fieldErrors.customerEmail}</p>
              )}
            </div>

            <div>
              <label htmlFor="dv-phone" className="block text-sm font-semibold text-[#001F49]">
                Mobile number
              </label>
              <input
                id="dv-phone"
                name="customerPhone"
                type="tel"
                autoComplete="tel"
                required
                value={customerPhone}
                onChange={(e) => {
                  setCustomerPhone(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, customerPhone: undefined }));
                  rotateIdempotencyKey();
                }}
                placeholder="e.g. +639171234567"
                className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3.5 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#00766B]"
              />
              <p className="mt-1 text-xs text-slate-600">
                International prefixes like +63 or +1 are preserved.
              </p>
              {fieldErrors.customerPhone && (
                <p className="mt-1 text-xs font-medium text-rose-700">{fieldErrors.customerPhone}</p>
              )}
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-bold">
                <Clock className="h-4 w-4 text-amber-700" aria-hidden="true" />
                <span>Next step: upload GCash payment receipt</span>
              </div>
              <p className="mt-1 text-amber-900">
                Submitting places a {availability.venue.holdDurationMinutes}-minute temporary hold
                (capped at start time). On the next page, send your GCash payment using the QR code
                and upload your receipt screenshot to enter{" "}
                <strong className="font-semibold">Pending approval</strong>.{" "}
                {availability.venue.approvalServiceHoursNote}
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting || isOffline}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#00766B] px-5 text-base font-bold text-white shadow-sm transition hover:bg-[#005E55] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>{submitting ? "Submitting request..." : "Request booking"}</span>
            </button>

            <p className="text-center text-xs text-slate-600">
              Next, upload your payment receipt screenshot so staff can verify and confirm your booking.
            </p>
          </form>
        </section>
      </div>
    </main>
  );
}
