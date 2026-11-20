"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  Clock,
  Copy,
  KeyRound,
  Loader2,
  MapPin,
  RefreshCw,
} from "lucide-react";
import type { PrivateBookingStatusView } from "@/lib/booking/types";
import {
  formatClientTimeRange,
  formatClientVenueDate,
  formatClientVenueDateTime,
  formatCountdownMs,
} from "@/lib/client/format";
import { StatusBadge } from "@/components/shared/StatusBadge";

interface BookingStatusViewProps {
  initialBooking: PrivateBookingStatusView | null;
}

export function BookingStatusView({ initialBooking }: BookingStatusViewProps) {
  const [booking, setBooking] = useState<PrivateBookingStatusView | null>(initialBooking);
  const [loading, setLoading] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(() =>
    initialBooking ? new Date(initialBooking.serverNowIso).getTime() - Date.now() : 0,
  );
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const [privateLinkUrl, setPrivateLinkUrl] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [cancelNote, setCancelNote] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [manualTokenInput, setManualTokenInput] = useState("");
  const [tokenLookupError, setTokenLookupError] = useState<string | null>(null);
  const [exchangingToken, setExchangingToken] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      try {
        const stored = sessionStorage.getItem("dv_last_private_url");
        if (stored) setPrivateLinkUrl(stored);
      } catch {
        // ignore
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/public/bookings/status", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { booking: PrivateBookingStatusView };
        setBooking(data.booking);
        setClockOffsetMs(new Date(data.booking.serverNowIso).getTime() - Date.now());
      } else if (res.status === 404) {
        setBooking(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!booking || booking.status !== "PENDING" || !booking.expiresAtIso) {
      return;
    }

    let triggeredExpiryRefresh = false;
    const expiryMs = new Date(booking.expiresAtIso).getTime();

    const tick = () => {
      const serverNow = Date.now() + clockOffsetMs;
      const diff = expiryMs - serverNow;
      setRemainingMs(Math.max(0, diff));
      if (diff <= 0 && !triggeredExpiryRefresh) {
        triggeredExpiryRefresh = true;
        void refreshStatus();
      }
    };

    const initialTimer = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(timer);
    };
  }, [booking, clockOffsetMs, refreshStatus]);

  const effectiveRemainingMs =
    booking?.status === "PENDING" && booking.expiresAtIso ? remainingMs : null;

  const handleRequestCancellation = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setCancelFeedback(null);
    setCancelling(true);
    try {
      const res = await fetch("/api/public/bookings/cancel-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: cancelNote.trim() || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setActionError(data?.error?.message ?? "Could not submit cancellation request.");
        return;
      }
      setBooking(data.booking as PrivateBookingStatusView);
      setCancelFeedback(
        "Cancellation requested — awaits admin action. Your court slot remains held until staff process the cancellation or a pending hold expires.",
      );
    } catch {
      setActionError("Network error while sending cancellation request. Please try again.");
    } finally {
      setCancelling(false);
    }
  };

  const handleOpenPrivateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setTokenLookupError(null);
    const trimmed = manualTokenInput.trim();
    if (!trimmed) {
      setTokenLookupError("Paste the private booking link or token from your confirmation email.");
      return;
    }

    let extracted = trimmed;
    const hashIdx = trimmed.indexOf("#");
    if (hashIdx !== -1) {
      extracted = trimmed.slice(hashIdx + 1).trim();
    }

    setExchangingToken(true);
    try {
      const res = await fetch("/api/public/bookings/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: extracted }),
      });
      if (!res.ok) {
        setTokenLookupError("Booking not found. Check your private booking link and try again.");
        return;
      }
      await refreshStatus();
    } catch {
      setTokenLookupError("Network error while opening private booking link.");
    } finally {
      setExchangingToken(false);
    }
  };

  const handleCopyPrivateLink = async () => {
    if (!privateLinkUrl) return;
    try {
      await navigator.clipboard.writeText(privateLinkUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!booking) {
    return (
      <main className="mx-auto max-w-lg px-4 py-10">
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-6 shadow-sm sm:p-8">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E6F7F5] text-[#00766B]">
            <KeyRound className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-extrabold text-[#001F49]">Open your private booking</h1>
          <p className="mt-2 text-sm text-slate-600">
            For your privacy, bookings can only be viewed using the private link sent to your email.
            A reference number alone never grants access.
          </p>

          <form onSubmit={handleOpenPrivateLink} className="mt-5 space-y-3">
            <div>
              <label htmlFor="dv-private-link" className="block text-sm font-semibold text-[#001F49]">
                Private booking link or token
              </label>
              <input
                id="dv-private-link"
                type="text"
                value={manualTokenInput}
                onChange={(e) => {
                  setManualTokenInput(e.target.value);
                  setTokenLookupError(null);
                }}
                placeholder="Paste your private link from email"
                className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3.5 text-sm"
              />
            </div>
            {tokenLookupError && (
              <p role="alert" className="text-sm font-medium text-rose-700">
                {tokenLookupError}
              </p>
            )}
            <button
              type="submit"
              disabled={exchangingToken}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
            >
              {exchangingToken && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>View booking status</span>
            </button>
          </form>

          <div className="mt-6 border-t border-[#DCE3EC] pt-4 text-center">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center justify-center text-sm font-bold text-[#00766B] hover:underline"
            >
              Return to Book a Court
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const headline =
    booking.status === "PENDING"
      ? "Request submitted"
      : booking.status === "CONFIRMED"
        ? "Booking confirmed"
        : booking.status === "DECLINED"
          ? "Request declined"
          : booking.status === "EXPIRED"
            ? "Pending hold expired"
            : booking.status === "CANCELLED"
              ? "Booking cancelled"
              : booking.status === "COMPLETED"
                ? "Session completed"
                : "Marked as no-show";

  return (
    <main className="mx-auto max-w-xl px-4 py-8 sm:py-12">
      <div className="rounded-2xl border border-[#DCE3EC] bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusBadge status={booking.status} />
          <button
            type="button"
            onClick={() => void refreshStatus()}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#DCE3EC] px-3 text-xs font-semibold text-[#001F49] hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh status</span>
          </button>
        </div>

        <h1 className="mt-4 text-2xl font-extrabold text-[#001F49]">{headline}</h1>
        <p className="mt-1 text-sm font-semibold text-slate-700">
          Reference: <span className="font-mono text-[#001F49]">{booking.reference}</span>
        </p>

        {/* Booking Details Card */}
        <div className="mt-5 space-y-2.5 rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-4 text-sm">
          <div className="flex items-center gap-2 font-semibold text-[#001F49]">
            <MapPin className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
            <span>
              {booking.courtName} • {booking.surfaceLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 text-slate-700">
            <Calendar className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
            <span>{formatClientVenueDate(booking.startsAtIso, booking.timezone)}</span>
          </div>
          <div className="flex items-center gap-2 text-slate-700">
            <Clock className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
            <span>
              {formatClientTimeRange(booking.startsAtIso, booking.endsAtIso, booking.timezone)}
            </span>
          </div>
          <div className="pt-1 text-xs font-medium text-slate-600">
            Venue timezone: <span className="font-semibold text-[#001F49]">{booking.timezone}</span>
          </div>
        </div>

        {/* Pending Hold Expiry Callout */}
        {booking.status === "PENDING" && booking.expiresAtIso && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-bold">Your booking is awaiting admin confirmation.</p>
            <p className="mt-1">
              Hold expires:{" "}
              <span className="font-semibold">
                {formatClientVenueDateTime(booking.expiresAtIso, booking.timezone)} ({booking.timezone})
              </span>
            </p>
            {effectiveRemainingMs !== null && (
              <p className="mt-1 text-xs font-semibold text-amber-900">
                Time remaining on temporary hold: {formatCountdownMs(effectiveRemainingMs)}
              </p>
            )}
          </div>
        )}

        {/* Expired Callout */}
        {booking.status === "EXPIRED" && (
          <div className="mt-4 rounded-xl border border-slate-300 bg-slate-100 p-4 text-sm text-slate-800">
            <p className="font-bold">This temporary hold has expired.</p>
            <p className="mt-1">
              The court interval was released. Please submit a new request from the live availability page.
            </p>
          </div>
        )}

        {/* Decision Reason Callout */}
        {booking.decisionReason && (
          <div className="mt-4 rounded-xl border border-[#DCE3EC] bg-slate-50 p-4 text-sm text-slate-800">
            <p className="font-bold text-[#001F49]">Staff note</p>
            <p className="mt-1">{booking.decisionReason}</p>
          </div>
        )}

        {/* Cancellation Requested Notice (FR05) */}
        {booking.cancellationRequestedAtIso &&
          (booking.status === "PENDING" || booking.status === "CONFIRMED") && (
            <div
              role="status"
              className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <p className="font-bold">Cancellation requested — awaits admin action</p>
              <p className="mt-1">
                Requested on{" "}
                {formatClientVenueDateTime(booking.cancellationRequestedAtIso, booking.timezone)} (
                {booking.timezone}). Your court reservation remains active until staff complete the
                cancellation or a pending hold expires.
              </p>
              {booking.cancellationRequestNote && (
                <p className="mt-1 text-xs text-amber-900">Note: {booking.cancellationRequestNote}</p>
              )}
            </div>
          )}

        {cancelFeedback && !booking.cancellationRequestedAtIso && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
          >
            {cancelFeedback}
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Request Cancellation Action */}
        {booking.canRequestCancellation && !booking.cancellationRequestedAtIso && (
          <form
            onSubmit={handleRequestCancellation}
            className="mt-6 space-y-3 border-t border-[#DCE3EC] pt-5"
          >
            <h2 className="text-sm font-bold text-[#001F49]">Need to cancel?</h2>
            <div>
              <label htmlFor="dv-cancel-note" className="block text-xs font-medium text-slate-600">
                Optional note for venue staff
              </label>
              <input
                id="dv-cancel-note"
                type="text"
                maxLength={300}
                value={cancelNote}
                onChange={(e) => setCancelNote(e.target.value)}
                placeholder="Reason for cancellation request (optional)"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={cancelling}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 text-sm font-bold text-rose-900 transition hover:bg-rose-100 disabled:opacity-60"
            >
              {cancelling && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>{cancelling ? "Sending request..." : "Request cancellation"}</span>
            </button>
          </form>
        )}

        {/* Private Link Copy Helper */}
        {privateLinkUrl && (
          <div className="mt-6 rounded-xl border border-[#DCE3EC] bg-slate-50 p-3.5 text-xs text-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#001F49]">
                Save your private status link (also emailed to you):
              </span>
              <button
                type="button"
                onClick={() => void handleCopyPrivateLink()}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#DCE3EC] bg-white px-2.5 font-semibold text-[#001F49] hover:bg-slate-100"
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#00766B]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy private link</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#DCE3EC] pt-4">
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55]"
          >
            Book another court
          </Link>
        </div>
      </div>
    </main>
  );
}
