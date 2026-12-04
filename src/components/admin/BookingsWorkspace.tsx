"use client";

import { DateTime } from "luxon";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Grid,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Wrench,
} from "lucide-react";
import type { BookingSummaryAdmin, VenuePolicy } from "@/lib/booking/types";
import { adminFetch } from "@/lib/client/admin-api";
import {
  addDaysLocal,
  formatClientTimeRange,
  formatClientVenueDate,
  formatClientVenueDateTime,
  formatClientVenueTime,
} from "@/lib/client/format";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { BookingDetailModal } from "./BookingDetailModal";
import { ManualBookingModal } from "./ManualBookingModal";

export interface AdminBookingsViewData {
  venue: VenuePolicy;
  date: string;
  view: "day" | "week";
  serverNowIso: string;
  kpis: {
    pendingCount: number;
    awaitingReceiptCount: number;
    confirmedSelectedDayCount: number;
    bookedHoursSelectedDay: number;
    courtsAvailableNow: number;
    openCourtsNowCount: number;
    totalActiveCourts: number;
  };
  courts: Array<{ id: string; name: string; surfaceLabel: string; isActive: boolean }>;
  bookings: BookingSummaryAdmin[];
  searchResults: BookingSummaryAdmin[] | null;
  blocks: Array<{
    id: string;
    courtId: string;
    courtName: string;
    startsAtIso: string;
    endsAtIso: string;
    reason: string;
  }>;
  pendingQueue: BookingSummaryAdmin[];
}

export function BookingsWorkspace({
  initialData,
  todayLocal,
}: {
  initialData: AdminBookingsViewData;
  todayLocal: string;
}) {
  const [data, setData] = useState<AdminBookingsViewData>(initialData);
  const [date, setDate] = useState(initialData.date);
  const [view, setView] = useState<"day" | "week">(initialData.view);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [courtFilter, setCourtFilter] = useState("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [showManualModal, setShowManualModal] = useState(false);
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null);
  const [declineTarget, setDeclineTarget] = useState<BookingSummaryAdmin | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, []);

  const fetchBookings = useCallback(
    async (opts?: {
      nextDate?: string;
      nextView?: "day" | "week";
      nextStatus?: string;
      nextCourt?: string;
      nextSearch?: string;
    }) => {
      const targetDate = opts?.nextDate ?? date;
      const targetView = opts?.nextView ?? view;
      const targetStatus = opts?.nextStatus ?? statusFilter;
      const targetCourt = opts?.nextCourt ?? courtFilter;
      const targetSearch = opts?.nextSearch ?? searchInput;

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          date: targetDate,
          view: targetView,
          status: targetStatus,
        });
        if (targetCourt !== "ALL") params.set("courtId", targetCourt);
        if (targetSearch.trim()) params.set("search", targetSearch.trim());

        const next = await adminFetch<AdminBookingsViewData>(
          `/api/admin/bookings?${params.toString()}`,
          { signal: controller.signal },
        );
        setData(next);
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load bookings.");
      } finally {
        if (fetchAbortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [date, view, statusFilter, courtFilter, searchInput],
  );

  const handleQueueConfirm = async (item: BookingSummaryAdmin) => {
    setQueueBusyId(item.id);
    setError(null);
    try {
      await adminFetch(`/api/admin/bookings/${item.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ rowVersion: item.rowVersion }),
      });
      await fetchBookings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm booking.");
      await fetchBookings();
    } finally {
      setQueueBusyId(null);
    }
  };

  const handleQueueDeclineSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!declineTarget) return;
    setQueueBusyId(declineTarget.id);
    setError(null);
    try {
      await adminFetch(`/api/admin/bookings/${declineTarget.id}/decline`, {
        method: "POST",
        body: JSON.stringify({
          rowVersion: declineTarget.rowVersion,
          reason: declineReason.trim(),
        }),
      });
      setDeclineTarget(null);
      setDeclineReason("");
      await fetchBookings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to decline booking.");
      await fetchBookings();
    } finally {
      setQueueBusyId(null);
    }
  };

  const tz = data.venue.timezone;
  const visibleCourts =
    courtFilter === "ALL" ? data.courts : data.courts.filter((c) => c.id === courtFilter);

  const calendarHours = Array.from({ length: 16 }, (_, idx) => 6 + idx); // 06:00 to 21:00
  const dateLabel = DateTime.fromISO(date, { zone: tz }).toFormat("cccc, LLLL d, yyyy");

  return (
    <div className="space-y-6">
      {/* Page Title & Date */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#001F49] sm:text-3xl">Bookings</h1>
          <p className="text-sm text-slate-600">
            {dateLabel} • Venue timezone: <span className="font-semibold">{tz}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchBookings()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-semibold text-[#001F49] hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="flex items-center gap-4 rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
            <Clock className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-600">Pending requests</p>
            <p className="text-2xl font-extrabold text-[#001F49]">{data.kpis.pendingCount}</p>
            <p className="text-xs font-medium text-slate-600">
              {data.kpis.awaitingReceiptCount} awaiting receipt
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#E6F7F5] text-[#00766B]">
            <Check className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-600">
              Confirmed ({date === todayLocal ? "today" : date})
            </p>
            <p className="text-2xl font-extrabold text-[#001F49]">
              {data.kpis.confirmedSelectedDayCount}{" "}
              <span className="text-sm font-semibold text-slate-600">
                ({data.kpis.bookedHoursSelectedDay}h booked)
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#EBF1F8] text-[#001F49]">
            <Grid className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-600">
              Courts available as of {formatClientVenueTime(data.serverNowIso, tz)}
            </p>
            <p className="text-2xl font-extrabold text-[#001F49]">
              {data.kpis.courtsAvailableNow}{" "}
              <span className="text-sm font-semibold text-slate-600">
                / {data.kpis.totalActiveCourts}{" "}
                {data.kpis.openCourtsNowCount === 0 ? "(outside hours)" : ""}
              </span>
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Search Results Banner if searching */}
      {data.searchResults !== null && (
        <section className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#001F49]">
              Search results ({data.searchResults.length})
            </h2>
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                void fetchBookings({ nextSearch: "" });
              }}
              className="text-xs font-semibold text-[#00766B] hover:underline"
            >
              Clear search
            </button>
          </div>
          {data.searchResults.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No bookings matched that query.</p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {data.searchResults.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBookingId(b.id)}
                  className="flex flex-col items-start rounded-xl border border-[#DCE3EC] bg-slate-50 p-3 text-left text-xs hover:border-[#00766B]"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#001F49]">{b.reference}</span>
                    <StatusBadge status={b.status} size="sm" />
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 font-bold text-[#001F49]">
                    <span>{b.customerName}</span>
                    {b.anonymizedAtIso && (
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-800">
                        Anonymized
                      </span>
                    )}
                  </p>
                  <p className="text-slate-600">
                    {b.courtName} • {formatClientVenueDate(b.startsAtIso, tz)}
                  </p>
                  <p className="text-slate-600">
                    {formatClientTimeRange(b.startsAtIso, b.endsAtIso, tz)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Main Split: Calendar/Agenda + Right Pending Queue */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
        {/* Calendar / Agenda Card */}
        <section className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm sm:p-5 xl:col-span-8">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {loading && (
                <span
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F7F5] px-2.5 py-1 text-xs font-semibold text-[#00766B]"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Updating…</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setDate(todayLocal);
                  void fetchBookings({ nextDate: todayLocal });
                }}
                className="min-h-[44px] rounded-xl border border-[#DCE3EC] px-3.5 text-sm font-semibold text-[#001F49] hover:bg-slate-50"
              >
                Today
              </button>
              <button
                type="button"
                aria-label="Previous day"
                onClick={() => {
                  const prev = addDaysLocal(date, view === "week" ? -7 : -1, tz);
                  setDate(prev);
                  void fetchBookings({ nextDate: prev });
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] text-[#001F49] hover:bg-slate-50"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <input
                type="date"
                aria-label="Select calendar date"
                value={date}
                onChange={(e) => {
                  if (e.target.value) {
                    setDate(e.target.value);
                    void fetchBookings({ nextDate: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-[#DCE3EC] px-3 text-sm font-semibold text-[#001F49]"
              />
              <button
                type="button"
                aria-label="Next day"
                onClick={() => {
                  const next = addDaysLocal(date, view === "week" ? 7 : 1, tz);
                  setDate(next);
                  void fetchBookings({ nextDate: next });
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] text-[#001F49] hover:bg-slate-50"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-[#DCE3EC] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setView("day");
                    void fetchBookings({ nextView: "day" });
                  }}
                  className={`min-h-[40px] rounded-lg px-3 text-xs font-bold ${
                    view === "day" ? "bg-[#00766B] text-white" : "text-[#001F49]"
                  }`}
                >
                  Day
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setView("week");
                    void fetchBookings({ nextView: "week" });
                  }}
                  className={`min-h-[40px] rounded-lg px-3 text-xs font-bold ${
                    view === "week" ? "bg-[#00766B] text-white" : "text-[#001F49]"
                  }`}
                >
                  Week
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowManualModal(true)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#00766B] px-4 text-sm font-bold text-white hover:bg-[#005E55]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add booking</span>
              </button>
            </div>
          </div>

          {/* Filters & Search Row */}
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void fetchBookings();
              }}
              className="relative"
            >
              <Search
                className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search bookings by reference or customer"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search DV-ref, name, email..."
                className="min-h-[44px] w-full rounded-xl border border-[#DCE3EC] pl-9 pr-3 text-sm"
              />
            </form>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                void fetchBookings({ nextStatus: e.target.value });
              }}
              className="min-h-[44px] rounded-xl border border-[#DCE3EC] bg-white px-3 text-sm font-medium text-[#001F49]"
            >
              <option value="ALL">All statuses</option>
              <option value="AWAITING_PAYMENT_PROOF">Awaiting payment receipt</option>
              <option value="PENDING">Pending approval</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="COMPLETED">Completed</option>
              <option value="NO_SHOW">No-show</option>
              <option value="DECLINED">Declined</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="EXPIRED">Expired</option>
            </select>

            <select
              aria-label="Filter by court"
              value={courtFilter}
              onChange={(e) => {
                setCourtFilter(e.target.value);
                void fetchBookings({ nextCourt: e.target.value });
              }}
              className="min-h-[44px] rounded-xl border border-[#DCE3EC] bg-white px-3 text-sm font-medium text-[#001F49]"
            >
              <option value="ALL">All courts</option>
              {data.courts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Desktop/Tablet Day Grid */}
          {view === "day" && (
            <div
              className={`mt-5 hidden overflow-x-auto transition-opacity md:block ${
                loading ? "pointer-events-none opacity-60" : ""
              }`}
              aria-busy={loading}
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#DCE3EC] bg-[#F8FAFC] text-[#001F49]">
                    <th className="w-20 px-3 py-2.5 font-bold">Time</th>
                    {visibleCourts.map((c) => (
                      <th key={c.id} className="min-w-[160px] px-3 py-2.5 font-bold">
                        {c.name}
                        {!c.isActive && (
                          <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px]">
                            Inactive
                          </span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {calendarHours.map((hour) => {
                    const slotStartDt = DateTime.fromISO(date, { zone: tz }).set({
                      hour,
                      minute: 0,
                      second: 0,
                      millisecond: 0,
                    });
                    const slotStartMs = slotStartDt.toUTC().toMillis();
                    const slotEndMs = slotStartDt.plus({ hours: 1 }).toUTC().toMillis();

                    return (
                      <tr key={hour}>
                        <td className="px-3 py-3 align-top font-semibold text-slate-600">
                          {slotStartDt.toFormat("h a")}
                        </td>
                        {visibleCourts.map((court) => {
                          const cellBookings = data.bookings.filter(
                            (b) =>
                              b.courtId === court.id &&
                              new Date(b.startsAtIso).getTime() < slotEndMs &&
                              new Date(b.endsAtIso).getTime() > slotStartMs &&
                              !["DECLINED", "CANCELLED", "EXPIRED"].includes(b.status),
                          );
                          const cellBlocks = data.blocks.filter(
                            (bl) =>
                              bl.courtId === court.id &&
                              new Date(bl.startsAtIso).getTime() < slotEndMs &&
                              new Date(bl.endsAtIso).getTime() > slotStartMs,
                          );

                          return (
                            <td key={court.id} className="px-2 py-1.5 align-top">
                              <div className="space-y-1.5">
                                {cellBookings.map((b) => {
                                  const isAwaiting = b.status === "AWAITING_PAYMENT_PROOF";
                                  const isPending = b.status === "PENDING";
                                  const isConfirmed = b.status === "CONFIRMED";
                                  const cardTone = isConfirmed
                                    ? "bg-[#00766B] text-white"
                                    : isPending
                                      ? "border border-amber-400 bg-amber-100 text-amber-950"
                                      : isAwaiting
                                        ? "border border-indigo-300 bg-indigo-100 text-indigo-950"
                                        : "bg-[#001F49] text-white";

                                  return (
                                    <button
                                      key={b.id}
                                      type="button"
                                      onClick={() => setSelectedBookingId(b.id)}
                                      className={`w-full rounded-lg px-2.5 py-2 text-left transition hover:opacity-95 ${cardTone}`}
                                    >
                                      <div className="flex items-center justify-between gap-1 font-bold">
                                        <span className="truncate">{b.customerName}</span>
                                        <span className="shrink-0 font-mono text-[10px]">
                                          {b.reference}
                                        </span>
                                      </div>
                                      <div className="mt-0.5 text-[11px] opacity-95">
                                        {formatClientTimeRange(b.startsAtIso, b.endsAtIso, tz)} •{" "}
                                        {isAwaiting
                                          ? "Awaiting receipt"
                                          : isPending
                                            ? "Pending approval"
                                            : b.status}
                                      </div>
                                    </button>
                                  );
                                })}
                                {cellBlocks.map((bl) => (
                                  <div
                                    key={bl.id}
                                    className="rounded-lg border border-slate-300 bg-slate-200 px-2.5 py-2 text-slate-800"
                                  >
                                    <div className="flex items-center gap-1 font-bold">
                                      <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Blocked</span>
                                    </div>
                                    <div className="mt-0.5 text-[11px]">{bl.reason}</div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Desktop/Tablet Week Agenda View */}
          {view === "week" && (
            <div className="mt-5 hidden space-y-3 md:block">
              {Array.from({ length: 7 }, (_, i) => addDaysLocal(date, i, tz)).map((dayStr) => {
                const dayItems = data.bookings.filter(
                  (b) =>
                    DateTime.fromISO(b.startsAtIso, { zone: "utc" }).setZone(tz).toISODate() ===
                    dayStr,
                );
                return (
                  <div key={dayStr} className="rounded-xl border border-[#DCE3EC] p-3">
                    <h3 className="text-sm font-bold text-[#001F49]">
                      {DateTime.fromISO(dayStr, { zone: tz }).toFormat("cccc, LLL d")} (
                      {dayItems.length} booking{dayItems.length === 1 ? "" : "s"})
                    </h3>
                    {dayItems.length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">No bookings scheduled.</p>
                    ) : (
                      <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
                        {dayItems.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => setSelectedBookingId(b.id)}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[#DCE3EC] bg-slate-50 p-2.5 text-left text-xs hover:border-[#00766B]"
                          >
                            <div>
                              <span className="font-bold text-[#001F49]">{b.customerName}</span>
                              {b.anonymizedAtIso && (
                                <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-800">
                                  Anonymized
                                </span>
                              )}{" "}
                              • {b.courtName}
                              <div className="text-slate-600">
                                {formatClientTimeRange(b.startsAtIso, b.endsAtIso, tz)}
                              </div>
                            </div>
                            <StatusBadge status={b.status} size="sm" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Mobile Date-Filtered Agenda View (PRD §4) */}
          <div className="mt-4 space-y-2.5 md:hidden">
            {data.bookings.length === 0 && data.blocks.length === 0 ? (
              <div className="rounded-xl border border-[#DCE3EC] bg-slate-50 p-4 text-center text-sm text-slate-600">
                No bookings or blocks for {date}.
              </div>
            ) : (
              <>
                {data.bookings.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedBookingId(b.id)}
                    className="flex w-full flex-col gap-1.5 rounded-xl border border-[#DCE3EC] bg-slate-50 p-3.5 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#001F49]">
                        {b.reference}
                      </span>
                      <StatusBadge status={b.status} size="sm" />
                    </div>
                    <div className="flex items-center gap-1.5 text-sm font-bold text-[#001F49]">
                      <span>{b.customerName}</span>
                      {b.anonymizedAtIso && (
                        <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-800">
                          Anonymized
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-700">
                      {b.courtName} • {formatClientTimeRange(b.startsAtIso, b.endsAtIso, tz)}
                    </div>
                  </button>
                ))}
                {data.blocks.map((bl) => (
                  <div
                    key={bl.id}
                    className="rounded-xl border border-slate-300 bg-slate-100 p-3.5 text-xs text-slate-800"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{bl.courtName}</span>
                      <StatusBadge status="BLOCKED" size="sm" />
                    </div>
                    <p className="mt-1">
                      {formatClientTimeRange(bl.startsAtIso, bl.endsAtIso, tz)} — {bl.reason}
                    </p>
                  </div>
                ))}
              </>
            )}
          </div>

          {/* Status Legend */}
          <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-[#DCE3EC] pt-3 text-xs text-slate-700">
            <span className="font-semibold text-[#001F49]">Status legend:</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3.5 w-3.5 rounded bg-[#00766B]" />
              <span>Confirmed</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3.5 w-3.5 rounded border border-indigo-300 bg-indigo-100" />
              <span>Awaiting receipt</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3.5 w-3.5 rounded border border-amber-400 bg-amber-100" />
              <span>Pending approval</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3.5 w-3.5 rounded border border-slate-300 bg-slate-200" />
              <span>Blocked (e.g., maintenance)</span>
            </span>
          </div>
        </section>

        {/* Right Panel: Pending Requests Queue Ordered by Nearest Expiry */}
        <aside
          aria-label="Pending requests queue"
          className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm sm:p-5 xl:col-span-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-extrabold text-[#001F49]">Pending requests</h2>
            <span className="inline-flex min-w-[28px] items-center justify-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-extrabold text-amber-900">
              {data.pendingQueue.length}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600">Ordered by nearest hold expiry ({tz}).</p>

          {data.pendingQueue.length === 0 ? (
            <div className="mt-4 rounded-xl border border-[#DCE3EC] bg-slate-50 p-5 text-center text-sm text-slate-600">
              All pending booking requests have been handled.
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {data.pendingQueue.map((item, idx) => {
                const isBusy = queueBusyId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3.5 ${
                      idx === 0 ? "border-amber-300 bg-amber-50/40" : "border-[#DCE3EC] bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-[#001F49]">
                        {item.reference}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedBookingId(item.id)}
                        className="text-xs font-bold text-[#00766B] hover:underline"
                      >
                        Details
                      </button>
                    </div>
                    <p className="mt-1.5 text-base font-extrabold text-[#001F49]">
                      {item.customerName}
                    </p>
                    <p className="text-xs font-medium text-slate-700">
                      {item.courtName} • {formatClientVenueDate(item.startsAtIso, tz)}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-700">
                      {formatClientTimeRange(item.startsAtIso, item.endsAtIso, tz)}
                    </p>
                    {item.expiresAtIso && (
                      <p className="mt-1.5 flex items-center gap-1 text-xs font-bold text-amber-800">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Hold expires {formatClientVenueDateTime(item.expiresAtIso, tz)}</span>
                      </p>
                    )}

                    {item.currentReceipt ? (
                      <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-[#DCE3EC] bg-white p-2">
                        <button
                          type="button"
                          onClick={() => setSelectedBookingId(item.id)}
                          className="shrink-0 overflow-hidden rounded border border-[#DCE3EC]"
                          aria-label={`View receipt for ${item.reference}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/admin/bookings/${item.id}/receipt?receiptId=${encodeURIComponent(item.currentReceipt.id)}`}
                            alt={`Receipt thumbnail for ${item.reference}`}
                            className="h-11 w-11 object-cover"
                          />
                        </button>
                        <div className="min-w-0 flex-1 text-xs">
                          <p className="font-bold text-[#005E55]">Receipt attached</p>
                          <p className="truncate text-slate-600">
                            {item.currentReceipt.paymentReference ?? item.currentReceipt.originalFilename}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedBookingId(item.id)}
                          className="shrink-0 rounded-md border border-[#DCE3EC] px-2 py-1 text-xs font-semibold text-[#001F49] hover:bg-slate-50"
                        >
                          View
                        </button>
                      </div>
                    ) : (
                      <p className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700">
                        No receipt uploaded yet
                      </p>
                    )}

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQueueConfirm(item)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#00766B] px-3 text-xs font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
                      >
                        {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>Confirm</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setDeclineTarget(item);
                          setDeclineReason("");
                        }}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] bg-white px-3 text-xs font-bold text-[#001F49] hover:bg-slate-50 disabled:opacity-60"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {/* Quick Decline Modal */}
      {declineTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Decline booking request"
        >
          <form
            onSubmit={handleQueueDeclineSubmit}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-lg font-extrabold text-[#001F49]">
              Decline {declineTarget.reference}
            </h2>
            <p className="text-sm text-slate-600">
              Provide a short player-visible reason for declining {declineTarget.customerName}&apos;s
              request.
            </p>
            <div>
              <label htmlFor="queue-decline-reason" className="block text-xs font-bold text-[#001F49]">
                Reason
              </label>
              <input
                id="queue-decline-reason"
                type="text"
                required
                minLength={3}
                maxLength={300}
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                placeholder="e.g. Court maintenance scheduled for this time"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeclineTarget(null)}
                className="min-h-[44px] rounded-xl border border-[#DCE3EC] px-4 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={queueBusyId !== null}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-700 px-4 text-sm font-bold text-white hover:bg-rose-800"
              >
                <CalendarIcon className="h-4 w-4" aria-hidden="true" />
                <span>Decline &amp; release hold</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detail Full-Height Panel */}
      {selectedBookingId && (
        <BookingDetailModal
          bookingId={selectedBookingId}
          timezone={tz}
          slotIntervalMinutes={data.venue.slotIntervalMinutes}
          minDurationMinutes={data.venue.minDurationMinutes}
          maxDurationMinutes={data.venue.maxDurationMinutes}
          courts={data.courts}
          serverNowIso={data.serverNowIso}
          onClose={() => setSelectedBookingId(null)}
          onMutated={() => void fetchBookings()}
        />
      )}

      {/* Manual Booking Modal */}
      {showManualModal && (
        <ManualBookingModal
          defaultDate={date}
          timezone={tz}
          slotIntervalMinutes={data.venue.slotIntervalMinutes}
          minDurationMinutes={data.venue.minDurationMinutes}
          maxDurationMinutes={data.venue.maxDurationMinutes}
          courts={data.courts}
          onClose={() => setShowManualModal(false)}
          onCreated={() => void fetchBookings()}
        />
      )}
    </div>
  );
}
