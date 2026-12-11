"use client";

import { DateTime } from "luxon";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileImage,
  Loader2,
  Mail,
  Maximize2,
  Phone,
  Receipt,
  RefreshCw,
  User,
  X,
} from "lucide-react";
import type {
  BookingReceiptSummary,
  BookingSummaryAdmin,
  PublicAvailabilityResponse,
} from "@/lib/booking/types";
import { formatSlotStartLocal, mergeSlotStartsIntoRanges } from "@/lib/booking/slots";
import { adminFetch, ClientApiError } from "@/lib/client/admin-api";
import {
  formatBookingRangesList,
  formatTotalHoursLabel,
  formatClientVenueDate,
  formatClientVenueDateTime,
  formatPhpAmount,
  formatPhpHourlyRate,
  formatPricingLineSummary,
} from "@/lib/client/format";
import { ReceiptLightboxModal, type ReceiptLightboxData } from "@/components/shared/ReceiptLightboxModal";
import { StatusBadge } from "@/components/shared/StatusBadge";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface BookingDetailPayload {
  booking: BookingSummaryAdmin;
  receipts: BookingReceiptSummary[];
  history: Array<{
    id: string;
    occurredAtIso: string;
    actorType: string;
    actorLabel: string;
    action: string;
    reason: string | null;
  }>;
}

interface BookingDetailModalProps {
  bookingId: string;
  timezone: string;
  courts: Array<{ id: string; name: string; hourlyRatePhp?: number; isActive: boolean }>;
  serverNowIso: string;
  onClose: () => void;
  onMutated: () => void;
}

export function BookingDetailModal({
  bookingId,
  timezone,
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
    null | "decline" | "cancel" | "reschedule" | "undo-checkin" | "request-receipt" | "override-confirm"
  >(null);
  const [reason, setReason] = useState("");
  const [reschedCourtId, setReschedCourtId] = useState("");
  const [reschedDate, setReschedDate] = useState("");
  const [reschedSlots, setReschedSlots] = useState<string[]>([]);
  const [reschedAvailability, setReschedAvailability] = useState<PublicAvailabilityResponse | null>(
    null,
  );
  const [loadingReschedSlots, setLoadingReschedSlots] = useState(false);
  const [lightboxReceipt, setLightboxReceipt] = useState<ReceiptLightboxData | null>(null);

  const openReceiptLightbox = (
    r: BookingReceiptSummary,
    bookingRef: string,
    bookingIdForUrl: string,
  ) => {
    setLightboxReceipt({
      imageUrl: `/api/admin/bookings/${bookingIdForUrl}/receipt?receiptId=${encodeURIComponent(r.id)}`,
      alt: `Payment receipt screenshot for ${bookingRef}`,
      filename: r.originalFilename,
      uploadedAtLabel: formatClientVenueDateTime(r.uploadedAtIso, timezone),
      sizeLabel: formatBytes(r.sizeBytes),
      paymentReference: r.paymentReference,
    });
  };

  const applyDetailPayload = useCallback(
    (data: BookingDetailPayload) => {
      setDetail(data);
      const localStart = DateTime.fromISO(data.booking.startsAtIso, { zone: "utc" }).setZone(timezone);
      const currentSlotLocals = data.booking.slotStartsIso.map((iso) =>
        formatSlotStartLocal(iso, timezone),
      );
      setReschedCourtId(data.booking.courtId);
      setReschedDate(localStart.toISODate()!);
      setReschedSlots(currentSlotLocals);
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

  useEffect(() => {
    if (activeForm !== "reschedule" || !reschedDate) return;
    let cancelled = false;
    async function loadSlots() {
      setLoadingReschedSlots(true);
      try {
        const res = await fetch(`/api/public/availability?date=${encodeURIComponent(reschedDate)}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Failed to load slots");
        const avail = (await res.json()) as PublicAvailabilityResponse;
        if (!cancelled) setReschedAvailability(avail);
      } catch {
        if (!cancelled) setReschedAvailability(null);
      } finally {
        if (!cancelled) setLoadingReschedSlots(false);
      }
    }
    void loadSlots();
    return () => {
      cancelled = true;
    };
  }, [activeForm, reschedDate]);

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

  const canConfirm = Boolean(
    b && b.status === "PENDING" && (!b.expiresAtIso || nowMs < expiresMs),
  );
  const canOverrideConfirm = Boolean(
    b && b.status === "AWAITING_PAYMENT_PROOF" && b.expiresAtIso && nowMs < expiresMs,
  );
  const canRequestNewReceipt = Boolean(b && b.status === "PENDING");
  const canDecline = Boolean(
    b && (b.status === "AWAITING_PAYMENT_PROOF" || b.status === "PENDING"),
  );
  const canCancelOrReschedule = Boolean(
    b &&
    (b.status === "AWAITING_PAYMENT_PROOF" || b.status === "PENDING" || b.status === "CONFIRMED") &&
    nowMs < startsMs,
  );
  const canCheckIn = Boolean(b && b.status === "CONFIRMED" && !b.checkedInAtIso);
  const canUndoCheckIn = Boolean(b && b.status === "CONFIRMED" && b.checkedInAtIso);
  const canMarkNoShow = Boolean(
    b && b.status === "CONFIRMED" && !b.checkedInAtIso && nowMs >= startsMs,
  );
  const canComplete = Boolean(b && b.status === "CONFIRMED" && nowMs >= endsMs);

  const currentBookingSlotLocals = useMemo(
    () => (b ? b.slotStartsIso.map((iso) => formatSlotStartLocal(iso, timezone)) : []),
    [b, timezone],
  );

  const reschedCourtSlots = useMemo(() => {
    if (!reschedAvailability) return [];
    const court = reschedAvailability.courts.find((c) => c.court.id === reschedCourtId);
    if (!court) return [];
    const availNowMs = new Date(reschedAvailability.serverNowIso).getTime();
    return court.slots.map((slot) => {
      const isOwnCurrentSlot =
        b !== undefined &&
        reschedCourtId === b.courtId &&
        currentBookingSlotLocals.includes(slot.slotLocal);
      const isAdminEligible =
        slot.available ||
        (slot.reasonCode === "NOTICE_PERIOD" && new Date(slot.endIso).getTime() > availNowMs) ||
        isOwnCurrentSlot;
      return {
        ...slot,
        adminSelectable: isAdminEligible,
      };
    });
  }, [reschedAvailability, reschedCourtId, b, currentBookingSlotLocals]);

  const reschedSummaryRanges = useMemo(() => {
    const slotMap = new Map(reschedCourtSlots.map((s) => [s.slotLocal, s.startIso]));
    const startIsos = reschedSlots
      .map((local) => slotMap.get(local))
      .filter((iso): iso is string => Boolean(iso));
    if (startIsos.length === 0) return [];
    return formatBookingRangesList(mergeSlotStartsIntoRanges(startIsos), timezone);
  }, [reschedCourtSlots, reschedSlots, timezone]);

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
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={b.status} />
                    {b.anonymizedAtIso && (
                      <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">
                        Anonymized
                      </span>
                    )}
                  </div>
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
                    <div className="space-y-0.5 font-semibold">
                      {formatBookingRangesList(b.ranges, timezone).map((rangeLabel) => (
                        <p key={rangeLabel}>
                          {rangeLabel} ({timezone})
                        </p>
                      ))}
                      <p className="text-xs text-slate-600">{formatTotalHoursLabel(b.totalHours)}</p>
                      <p className="text-xs font-bold text-[#005E55]">
                        {formatPricingLineSummary(b.hourlyRatePhp, b.totalHours, b.totalAmountPhp)}
                      </p>
                    </div>
                    {b.expiresAtIso && (b.status === "AWAITING_PAYMENT_PROOF" || b.status === "PENDING") && (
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
                    {b.anonymizedAtIso ? (
                      <p className="text-xs leading-relaxed text-slate-700">
                        Personal contact info, private tokens, and payment proof were scrubbed on{" "}
                        <span className="font-semibold text-[#001F49]">
                          {formatClientVenueDateTime(b.anonymizedAtIso, timezone)}
                        </span>{" "}
                        per the venue data retention policy.
                      </p>
                    ) : (
                      <>
                        <p className="flex items-center gap-1.5 break-all text-xs text-slate-700">
                          <Mail className="h-3.5 w-3.5 shrink-0 text-[#00766B]" />
                          <span>{b.customerEmail}</span>
                        </p>
                        <p className="flex items-center gap-1.5 text-xs text-slate-700">
                          <Phone className="h-3.5 w-3.5 shrink-0 text-[#00766B]" />
                          <span>{b.customerPhone}</span>
                        </p>
                      </>
                    )}
                    {b.privacyConsentAcceptedAtIso && (
                      <p className="pt-1 text-[11px] font-semibold text-[#005E55]">
                        Terms &amp; Privacy consent: {b.privacyConsentVersion ?? "TOS-RA10173"} •{" "}
                        {formatClientVenueDateTime(b.privacyConsentAcceptedAtIso, timezone)}
                      </p>
                    )}
                  </div>
                </div>

                {b.decisionReason && (
                  <div className="rounded-xl border border-[#DCE3EC] bg-slate-50 p-3 text-sm">
                    <span className="font-bold text-[#001F49]">Reason / note: </span>
                    <span>{b.decisionReason}</span>
                  </div>
                )}

                {/* Payment Receipt Proof */}
                {(() => {
                  const receipts = detail?.receipts ?? [];
                  const currentReceipt =
                    receipts.find((r) => r.isCurrent) ?? b.currentReceipt ?? receipts[0] ?? null;
                  const superseded = receipts.filter((r) => !currentReceipt || r.id !== currentReceipt.id);

                  return (
                    <section
                      aria-label="Payment receipt proof"
                      className="space-y-3 border-t border-[#DCE3EC] pt-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                          <FileImage className="h-3.5 w-3.5 text-[#00766B]" aria-hidden="true" />
                          <span>Payment receipt &amp; proof</span>
                        </h3>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-full bg-[#001F49] px-2.5 py-0.5 text-xs font-extrabold text-white">
                            Expected: {formatPhpAmount(b.totalAmountPhp)}
                          </span>
                          {receipts.length > 0 && (
                            <span className="rounded-full bg-[#E6F7F5] px-2 py-0.5 text-xs font-bold text-[#005E55]">
                              {receipts.length} upload{receipts.length === 1 ? "" : "s"}
                            </span>
                          )}
                        </div>
                      </div>

                      {!currentReceipt ? (
                        <div className="rounded-xl border border-dashed border-[#DCE3EC] bg-slate-50 p-3.5 text-xs text-slate-600">
                          {b.anonymizedAtIso
                            ? "Payment receipt screenshot was permanently deleted by the customer data retention policy."
                            : `No payment receipt uploaded yet.${b.status === "AWAITING_PAYMENT_PROOF"
                              ? " Waiting for the player to upload a screenshot (or staff can override below)."
                              : ""
                            }`}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-3.5">
                          <button
                            type="button"
                            onClick={() => openReceiptLightbox(currentReceipt, b.reference, b.id)}
                            aria-label={`Inspect payment receipt for ${b.reference}`}
                            className="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-[#DCE3EC] bg-white p-1.5 text-left transition hover:border-[#00766B]"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/admin/bookings/${b.id}/receipt?receiptId=${encodeURIComponent(currentReceipt.id)}`}
                              alt={`Payment receipt screenshot for ${b.reference}`}
                              className="max-h-72 w-full rounded bg-slate-100 object-contain"
                            />
                          </button>

                          <div className="mt-3 flex flex-wrap items-start justify-between gap-2 text-xs text-slate-700">
                            <div className="min-w-0 space-y-0.5">
                              <p className="truncate font-bold text-[#001F49]">
                                {currentReceipt.originalFilename}
                              </p>
                              <p>
                                Uploaded{" "}
                                {formatClientVenueDateTime(currentReceipt.uploadedAtIso, timezone)} (
                                {formatBytes(currentReceipt.sizeBytes)})
                              </p>
                              {currentReceipt.paymentReference && (
                                <p>
                                  Payment ref / note:{" "}
                                  <span className="font-semibold text-[#001F49]">
                                    {currentReceipt.paymentReference}
                                  </span>
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => openReceiptLightbox(currentReceipt, b.reference, b.id)}
                              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[#DCE3EC] bg-white px-2.5 text-xs font-semibold text-[#001F49] hover:bg-slate-100"
                            >
                              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Open full resolution</span>
                            </button>
                          </div>

                          {superseded.length > 0 && (
                            <div className="mt-3 border-t border-[#DCE3EC] pt-2.5">
                              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                                Earlier uploads ({superseded.length})
                              </p>
                              <ul className="mt-1.5 space-y-1 text-xs">
                                {superseded.map((r) => (
                                  <li
                                    key={r.id}
                                    className="flex items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5"
                                  >
                                    <span className="truncate text-slate-700">
                                      {formatClientVenueDateTime(r.uploadedAtIso, timezone)} —{" "}
                                      {r.originalFilename}
                                      {r.paymentReference ? ` (${r.paymentReference})` : ""}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => openReceiptLightbox(r, b.reference, b.id)}
                                      className="shrink-0 font-semibold text-[#00766B] hover:underline"
                                    >
                                      View
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })()}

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

                    {canRequestNewReceipt && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          setActiveForm("request-receipt");
                          setReason("");
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-4 text-sm font-bold text-indigo-950 hover:bg-indigo-100"
                      >
                        <Receipt className="h-4 w-4" />
                        <span>Request new receipt</span>
                      </button>
                    )}

                    {canOverrideConfirm && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          setActiveForm("override-confirm");
                          setReason("");
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#00766B] bg-[#E6F7F5] px-4 text-sm font-bold text-[#005E55] hover:bg-[#d2f0ec]"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Confirm without receipt (override)</span>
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
                      !canOverrideConfirm &&
                      !canRequestNewReceipt &&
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
                    activeForm === "undo-checkin" ||
                    activeForm === "request-receipt" ||
                    activeForm === "override-confirm") && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (activeForm === "override-confirm") {
                            void runAction(activeForm, `/api/admin/bookings/${b.id}/confirm`, {
                              rowVersion: b.rowVersion,
                              overrideReason: reason,
                            });
                            return;
                          }
                          const endpoint =
                            activeForm === "decline"
                              ? "decline"
                              : activeForm === "cancel"
                                ? "cancel"
                                : activeForm === "request-receipt"
                                  ? "request-receipt"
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
                              : activeForm === "request-receipt"
                                ? "Player-visible reason for requesting a new receipt"
                                : activeForm === "override-confirm"
                                  ? "Audit reason to confirm booking"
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
                          placeholder={
                            activeForm === "request-receipt"
                              ? "e.g. Receipt image is cropped — please upload full GCash reference"
                              : activeForm === "override-confirm"
                                ? "e.g. Paid in cash at front desk"
                                : "Enter reason (at least 3 characters)"
                          }
                          className="min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={busyAction !== null}
                            className={`inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold text-white disabled:opacity-60 ${activeForm === "override-confirm"
                              ? "bg-[#00766B] hover:bg-[#005E55]"
                              : activeForm === "request-receipt"
                                ? "bg-[#001F49] hover:bg-[#001533]"
                                : "bg-rose-700 hover:bg-rose-800"
                              }`}
                          >
                            {activeForm === "override-confirm"
                              ? "Confirm with override"
                              : activeForm === "request-receipt"
                                ? "Request new receipt"
                                : "Submit"}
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
                        if (reschedSlots.length === 0) {
                          setError("Select at least one time slot to reschedule.");
                          return;
                        }
                        void runAction("reschedule", `/api/admin/bookings/${b.id}/reschedule`, {
                          rowVersion: b.rowVersion,
                          courtId: reschedCourtId,
                          slots: reschedSlots,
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
                            onChange={(e) => {
                              setReschedCourtId(e.target.value);
                              setReschedSlots([]);
                            }}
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
                            onChange={(e) => {
                              setReschedDate(e.target.value);
                              setReschedSlots([]);
                            }}
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 text-sm"
                          />
                        </div>
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-slate-700">
                          Available time slots (multi-select)
                        </p>
                        {loadingReschedSlots ? (
                          <div className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00766B]" />
                            <span>Loading time slots…</span>
                          </div>
                        ) : reschedCourtSlots.length === 0 ? (
                          <p className="mt-1 text-xs text-slate-600">
                            No operating hours available on this date.
                          </p>
                        ) : (
                          <div
                            className="mt-1.5 grid grid-cols-3 gap-1.5 sm:grid-cols-4"
                            role="group"
                            aria-label="Reschedule time slots"
                          >
                            {reschedCourtSlots.map((slot) => {
                              const isChosen = reschedSlots.includes(slot.slotLocal);
                              return (
                                <button
                                  key={slot.slotLocal}
                                  type="button"
                                  disabled={!slot.adminSelectable}
                                  aria-pressed={isChosen}
                                  onClick={() => {
                                    setReschedSlots((prev) =>
                                      prev.includes(slot.slotLocal)
                                        ? prev.filter((s) => s !== slot.slotLocal)
                                        : [...prev, slot.slotLocal].sort(),
                                    );
                                  }}
                                  className={`min-h-[40px] rounded-lg border px-2 text-xs font-semibold ${isChosen
                                    ? "border-[#00766B] bg-[#00766B] text-white"
                                    : slot.adminSelectable
                                      ? "border-[#DCE3EC] bg-white text-[#001F49] hover:border-[#00A99A]"
                                      : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through"
                                    }`}
                                >
                                  {slot.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <p className="mt-1.5 text-xs font-medium text-[#001F49]">
                          {reschedSummaryRanges.length > 0
                            ? `${reschedSummaryRanges.join(", ")} • ${formatTotalHoursLabel(reschedSlots.length)}`
                            : "Select at least one time slot"}
                        </p>
                        {reschedSlots.length > 0 && (
                          <p className="mt-1 text-xs font-bold text-[#005E55]">
                            {b.hourlyRatePhp * reschedSlots.length !== b.totalAmountPhp
                              ? `Updated total: ${formatPhpAmount(b.hourlyRatePhp * reschedSlots.length)} (locked ${formatPhpHourlyRate(b.hourlyRatePhp)} × ${reschedSlots.length} ${reschedSlots.length === 1 ? "hr" : "hrs"}; was ${formatPhpAmount(b.totalAmountPhp)})`
                              : `Locked total: ${formatPhpAmount(b.hourlyRatePhp * reschedSlots.length)} (${formatPhpHourlyRate(b.hourlyRatePhp)} × ${reschedSlots.length} ${reschedSlots.length === 1 ? "hr" : "hrs"})`}
                          </p>
                        )}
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
                          disabled={busyAction !== null || reschedSlots.length === 0}
                          className="inline-flex min-h-[44px] items-center rounded-xl bg-[#00766B] px-4 text-sm font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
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

      <ReceiptLightboxModal receipt={lightboxReceipt} onClose={() => setLightboxReceipt(null)} />
    </div>
  );
}
