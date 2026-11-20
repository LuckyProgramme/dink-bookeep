"use client";

import { DateTime } from "luxon";
import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  User,
  X,
} from "lucide-react";
import type { BookingSummaryAdmin, NotificationEventType, NotificationStatus } from "@/lib/booking/types";
import { adminFetch, ClientApiError } from "@/lib/client/admin-api";
import { formatClientTimeRange, formatClientVenueDate, formatClientVenueDateTime } from "@/lib/client/format";
import { StatusBadge } from "@/components/shared/StatusBadge";

interface BookingDetailPayload {
  booking: BookingSummaryAdmin;
  history: Array<{
    id: string;
    occurredAtIso: string;
    actorType: string;
    actorLabel: string;
    action: string;
    reason: string | null;
  }>;
  notifications: Array<{
    id: string;
    eventType: NotificationEventType;
    status: NotificationStatus;
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    sentAtIso: string | null;
  }>;
}

interface BookingDetailModalProps {
  bookingId: string;
  timezone: string;
  slotIntervalMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  courts: Array<{ id: string; name: string; isActive: boolean }>;
  serverNowIso: string;
  onClose: () => void;
  onMutated: () => void;
}

export function BookingDetailModal({
  bookingId,
  timezone,
  slotIntervalMinutes,
  minDurationMinutes,
  maxDurationMinutes,
  courts,
  serverNowIso,
  onClose,
  onMutated,
}: BookingDetailModalProps) {
  const [detail, setDetail] = useState<BookingDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Sub-action forms
  const [activeForm, setActiveForm] = useState<
    null | "decline" | "cancel" | "reschedule" | "undo-checkin"
  >(null);
  const [reason, setReason] = useState("");
  const [reschedCourtId, setReschedCourtId] = useState("");
  const [reschedDate, setReschedDate] = useState("");
  const [reschedTime, setReschedTime] = useState("10:00");
  const [reschedDuration, setReschedDuration] = useState(60);

  const applyDetailPayload = useCallback(
    (data: BookingDetailPayload) => {
      setDetail(data);
      const localStart = DateTime.fromISO(data.booking.startsAtIso, { zone: "utc" }).setZone(timezone);
      const dur = Math.round(
        (new Date(data.booking.endsAtIso).getTime() - new Date(data.booking.startsAtIso).getTime()) /
          60_000,
      );
      setReschedCourtId(data.booking.courtId);
      setReschedDate(localStart.toISODate()!);
      setReschedTime(localStart.toFormat("HH:mm"));
      setReschedDuration(dur);
    },
    [timezone],
  );

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<BookingDetailPayload>(`/api/admin/bookings/${bookingId}`);
      applyDetailPayload(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load booking details.");
    } finally {
      setLoading(false);
    }
  }, [bookingId, applyDetailPayload]);

  useEffect(() => {
    let cancelled = false;
    async function initialFetch() {
      try {
        const data = await adminFetch<BookingDetailPayload>(`/api/admin/bookings/${bookingId}`);
        if (!cancelled) {
          applyDetailPayload(data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load booking details.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void initialFetch();
    return () => {
      cancelled = true;
    };
  }, [bookingId, applyDetailPayload]);

  const runAction = async (label: string, path: string, body: unknown) => {
    setBusyAction(label);
    setError(null);
    try {
      await adminFetch(path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setActiveForm(null);
      setReason("");
      await loadDetail();
      onMutated();
    } catch (err) {
      if (err instanceof ClientApiError && err.code === "STALE_BOOKING_VERSION") {
        setError(err.message);
        await loadDetail();
      } else {
        setError(err instanceof Error ? err.message : "Action failed.");
      }
    } finally {
      setBusyAction(null);
    }
  };

  const b = detail?.booking;
  const nowMs = new Date(serverNowIso).getTime();
  const startsMs = b ? new Date(b.startsAtIso).getTime() : 0;
  const endsMs = b ? new Date(b.endsAtIso).getTime() : 0;
  const expiresMs = b?.expiresAtIso ? new Date(b.expiresAtIso).getTime() : 0;

  const canConfirm = Boolean(b && b.status === "PENDING" && nowMs < expiresMs);
  const canDecline = Boolean(b && b.status === "PENDING");
  const canCancelOrReschedule = Boolean(
    b && (b.status === "PENDING" || b.status === "CONFIRMED") && nowMs < startsMs,
  );
  const canCheckIn = Boolean(b && b.status === "CONFIRMED" && !b.checkedInAtIso);
  const canUndoCheckIn = Boolean(b && b.status === "CONFIRMED" && b.checkedInAtIso);
  const canMarkNoShow = Boolean(
    b && b.status === "CONFIRMED" && !b.checkedInAtIso && nowMs >= startsMs,
  );
  const canComplete = Boolean(b && b.status === "CONFIRMED" && nowMs >= endsMs);

  const durationOptions: number[] = [];
  for (let d = minDurationMinutes; d <= maxDurationMinutes; d += slotIntervalMinutes) {
    durationOptions.push(d);
  }

  const timeOptions: string[] = [];
  for (let h = 6; h <= 21; h++) {
    timeOptions.push(`${String(h).padStart(2, "0")}:00`);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50"
      role="dialog"
      aria-modal="true"
      aria-label="Booking details"
    >
      <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        {/* Panel Header */}
        <div className="flex items-center justify-between border-b border-[#DCE3EC] bg-[#001F49] px-5 py-4 text-white">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#7FE3D9]">
              Booking details
            </p>
            <h2 className="text-lg font-extrabold">{b ? b.reference : "Loading..."}</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDetail()}
              aria-label="Refresh booking details"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 hover:bg-white/10"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close booking details"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {loading && !b ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-7 w-7 animate-spin text-[#00766B]" />
            </div>
          ) : (
            b && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge status={b.status} />
                  <span className="text-xs font-semibold text-slate-600">
                    Source: {b.source === "ADMIN_MANUAL" ? "Manual / Walk-in" : "Guest web request"} •
                    v{b.rowVersion}
                  </span>
                </div>

                {b.cancellationRequestedAtIso && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
                    <p className="font-bold">Player requested cancellation</p>
                    <p className="mt-0.5 text-xs">
                      Submitted {formatClientVenueDateTime(b.cancellationRequestedAtIso, timezone)} (
                      {timezone})
                    </p>
                    {b.cancellationRequestNote && (
                      <p className="mt-1 text-xs">Note: {b.cancellationRequestNote}</p>
                    )}
                  </div>
                )}

                {/* Schedule & Contact */}
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-4 text-sm sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Reservation
                    </p>
                    <p className="font-bold text-[#001F49]">{b.courtName}</p>
                    <p>{formatClientVenueDate(b.startsAtIso, timezone)}</p>
                    <p className="font-semibold">
                      {formatClientTimeRange(b.startsAtIso, b.endsAtIso, timezone)} ({timezone})
                    </p>
                    {b.expiresAtIso && b.status === "PENDING" && (
                      <p className="text-xs font-semibold text-amber-800">
                        Hold expires: {formatClientVenueDateTime(b.expiresAtIso, timezone)}
                      </p>
                    )}
                    {b.checkedInAtIso && (
                      <p className="text-xs font-semibold text-[#00766B]">
                        Checked in: {formatClientVenueDateTime(b.checkedInAtIso, timezone)}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Customer
                    </p>
                    <p className="flex items-center gap-1.5 font-semibold text-[#001F49]">
                      <User className="h-3.5 w-3.5 text-[#00766B]" />
                      <span>{b.customerName}</span>
                    </p>
                    <p className="flex items-center gap-1.5 break-all text-xs text-slate-700">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-[#00766B]" />
                      <span>{b.customerEmail}</span>
                    </p>
                    <p className="flex items-center gap-1.5 text-xs text-slate-700">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-[#00766B]" />
                      <span>{b.customerPhone}</span>
                    </p>
                  </div>
                </div>

                {b.decisionReason && (
                  <div className="rounded-xl border border-[#DCE3EC] bg-slate-50 p-3 text-sm">
                    <span className="font-bold text-[#001F49]">Reason / note: </span>
                    <span>{b.decisionReason}</span>
                  </div>
                )}

                {/* Valid Actions */}
                <div className="space-y-3 border-t border-[#DCE3EC] pt-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Available actions
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {canConfirm && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction("confirm", `/api/admin/bookings/${b.id}/confirm`, {
                            rowVersion: b.rowVersion,
                          })
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#00766B] px-4 text-sm font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
                      >
                        {busyAction === "confirm" && <Loader2 className="h-4 w-4 animate-spin" />}
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Confirm booking</span>
                      </button>
                    )}

                    {canDecline && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          setActiveForm("decline");
                          setReason("");
                        }}
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-rose-300 bg-rose-50 px-4 text-sm font-bold text-rose-900 hover:bg-rose-100"
                      >
                        Decline request
                      </button>
                    )}

                    {canCancelOrReschedule && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setActiveForm("reschedule")}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-bold text-[#001F49] hover:bg-slate-50"
                      >
                        <CalendarClock className="h-4 w-4 text-[#00766B]" />
                        <span>Reschedule</span>
                      </button>
                    )}

                    {canCancelOrReschedule && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          setActiveForm("cancel");
                          setReason("");
                        }}
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-rose-300 bg-white px-4 text-sm font-bold text-rose-800 hover:bg-rose-50"
                      >
                        Cancel booking
                      </button>
                    )}

                    {canCheckIn && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction("check-in", `/api/admin/bookings/${b.id}/check-in`, {
                            rowVersion: b.rowVersion,
                          })
                        }
                        className="inline-flex min-h-[44px] items-center rounded-xl bg-[#001F49] px-4 text-sm font-bold text-white hover:bg-[#001533]"
                      >
                        Check in player
                      </button>
                    )}

                    {canUndoCheckIn && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          setActiveForm("undo-checkin");
                          setReason("");
                        }}
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-amber-400 bg-amber-50 px-4 text-sm font-bold text-amber-950 hover:bg-amber-100"
                      >
                        Undo check-in
                      </button>
                    )}

                    {canComplete && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction("complete", `/api/admin/bookings/${b.id}/complete`, {
                            rowVersion: b.rowVersion,
                          })
                        }
                        className="inline-flex min-h-[44px] items-center rounded-xl bg-[#00766B] px-4 text-sm font-bold text-white hover:bg-[#005E55]"
                      >
                        Mark completed
                      </button>
                    )}

                    {canMarkNoShow && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction("no-show", `/api/admin/bookings/${b.id}/no-show`, {
                            rowVersion: b.rowVersion,
                          })
                        }
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-orange-300 bg-orange-50 px-4 text-sm font-bold text-orange-950 hover:bg-orange-100"
                      >
                        Mark no-show
                      </button>
                    )}

                    {!canConfirm &&
                      !canDecline &&
                      !canCancelOrReschedule &&
                      !canCheckIn &&
                      !canUndoCheckIn &&
                      !canComplete &&
                      !canMarkNoShow && (
                        <p className="text-xs text-slate-600">
                          No state transitions are available for this terminal booking.
                        </p>
                      )}
                  </div>

                  {/* Reason / Reschedule Subforms */}
                  {(activeForm === "decline" ||
                    activeForm === "cancel" ||
                    activeForm === "undo-checkin") && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const endpoint =
                          activeForm === "decline"
                            ? "decline"
                            : activeForm === "cancel"
                              ? "cancel"
                              : "undo-check-in";
                        void runAction(activeForm, `/api/admin/bookings/${b.id}/${endpoint}`, {
                          rowVersion: b.rowVersion,
                          reason,
                        });
                      }}
                      className="space-y-3 rounded-xl border border-[#DCE3EC] bg-slate-50 p-4"
                    >
                      <label htmlFor="dv-action-reason" className="block text-sm font-bold text-[#001F49]">
                        {activeForm === "decline"
                          ? "Player-visible decline reason"
                          : activeForm === "cancel"
                            ? "Cancellation reason"
                            : "Audit reason to revert check-in"}
                      </label>
                      <input
                        id="dv-action-reason"
                        type="text"
                        required
                        minLength={3}
                        maxLength={300}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Enter reason (at least 3 characters)"
                        className="min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={busyAction !== null}
                          className="inline-flex min-h-[44px] items-center rounded-xl bg-rose-700 px-4 text-sm font-bold text-white hover:bg-rose-800 disabled:opacity-60"
                        >
                          Submit
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveForm(null)}
                          className="inline-flex min-h-[44px] items-center rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-semibold text-slate-700"
                        >
                          Close
                        </button>
                      </div>
                    </form>
                  )}

                  {activeForm === "reschedule" && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const dt = DateTime.fromISO(`${reschedDate}T${reschedTime}:00`, {
                          zone: timezone,
                        });
                        if (!dt.isValid) {
                          setError("Invalid reschedule date or time.");
                          return;
                        }
                        void runAction("reschedule", `/api/admin/bookings/${b.id}/reschedule`, {
                          rowVersion: b.rowVersion,
                          courtId: reschedCourtId,
                          startsAt: dt.toUTC().toISO(),
                          durationMinutes: reschedDuration,
                          reason,
                        });
                      }}
                      className="space-y-3 rounded-xl border border-[#DCE3EC] bg-slate-50 p-4"
                    >
                      <p className="text-sm font-bold text-[#001F49]">Reschedule reservation</p>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor="resched-court" className="block text-xs font-semibold text-slate-700">
                            Court
                          </label>
                          <select
                            id="resched-court"
                            value={reschedCourtId}
                            onChange={(e) => setReschedCourtId(e.target.value)}
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                          >
                            {courts
                              .filter((c) => c.isActive)
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="resched-date" className="block text-xs font-semibold text-slate-700">
                            Date ({timezone})
                          </label>
                          <input
                            id="resched-date"
                            type="date"
                            required
                            value={reschedDate}
                            onChange={(e) => setReschedDate(e.target.value)}
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="resched-time" className="block text-xs font-semibold text-slate-700">
                            Start time
                          </label>
                          <select
                            id="resched-time"
                            value={reschedTime}
                            onChange={(e) => setReschedTime(e.target.value)}
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                          >
                            {timeOptions.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="resched-duration" className="block text-xs font-semibold text-slate-700">
                            Duration
                          </label>
                          <select
                            id="resched-duration"
                            value={reschedDuration}
                            onChange={(e) => setReschedDuration(Number(e.target.value))}
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                          >
                            {durationOptions.map((d) => (
                              <option key={d} value={d}>
                                {d / 60} hour{d > 60 ? "s" : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label htmlFor="resched-reason" className="block text-xs font-semibold text-slate-700">
                          Reschedule reason
                        </label>
                        <input
                          id="resched-reason"
                          type="text"
                          required
                          minLength={3}
                          maxLength={300}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="Reason shown in update email and audit log"
                          className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={busyAction !== null}
                          className="inline-flex min-h-[44px] items-center rounded-xl bg-[#00766B] px-4 text-sm font-bold text-white hover:bg-[#005E55]"
                        >
                          Save reschedule
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveForm(null)}
                          className="inline-flex min-h-[44px] items-center rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-semibold text-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Email Delivery Status */}
                <div className="border-t border-[#DCE3EC] pt-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Email notifications
                  </h3>
                  {detail.notifications.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-600">No queued notifications for this booking.</p>
                  ) : (
                    <ul className="mt-2 space-y-2 text-xs">
                      {detail.notifications.map((n) => (
                        <li
                          key={n.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE3EC] bg-slate-50 px-3 py-2"
                        >
                          <div>
                            <span className="font-bold text-[#001F49]">{n.eventType}</span>
                            {n.lastError && <p className="text-rose-700">{n.lastError}</p>}
                          </div>
                          <span className="rounded bg-white px-2 py-0.5 font-semibold text-slate-700">
                            {n.status} ({n.attempts}/{n.maxAttempts})
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Change History */}
                <div className="border-t border-[#DCE3EC] pt-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Change history
                  </h3>
                  <ul className="mt-2 space-y-2 text-xs">
                    {detail.history.map((h) => (
                      <li key={h.id} className="rounded-lg border border-[#DCE3EC] p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-[#001F49]">
                          <span>{h.action}</span>
                          <span className="flex items-center gap-1 text-slate-500">
                            <Clock className="h-3 w-3" />
                            {formatClientVenueDateTime(h.occurredAtIso, timezone)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-600">
                          Actor: {h.actorLabel} ({h.actorType})
                        </p>
                        {h.reason && <p className="mt-0.5 text-slate-800">Reason: {h.reason}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}
