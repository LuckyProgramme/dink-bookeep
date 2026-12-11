"use client";

import Link from "next/link";
import { DateTime } from "luxon";
import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileImage,
  History,
  Loader2,
  Mail,
  Maximize2,
  Phone,
  RefreshCw,
  RotateCcw,
  User,
  X,
} from "lucide-react";
import type {
  BookingReceiptSummary,
  BookingSummaryAdmin,
  NotificationEventType,
  NotificationStatus,
} from "@/lib/booking/types";
import { adminFetch } from "@/lib/client/admin-api";
import {
  formatBookingRangesList,
  formatClientVenueDate,
  formatClientVenueDateTime,
  formatPricingLineSummary,
  formatTotalHoursLabel,
} from "@/lib/client/format";
import {
  ReceiptLightboxModal,
  type ReceiptLightboxData,
} from "@/components/shared/ReceiptLightboxModal";
import { StatusBadge } from "@/components/shared/StatusBadge";

export type TransactionFocusSection = "notifications" | "audit";
type ModalViewTab = "ALL" | "NOTIFICATIONS" | "AUDIT";

interface TransactionDetailPayload {
  booking: BookingSummaryAdmin;
  receipts: BookingReceiptSummary[];
  history: Array<{
    id: string;
    occurredAtIso: string;
    actorType: string;
    actorLabel: string;
    action: string;
    reason: string | null;
    previousValue: Record<string, unknown> | null;
    newValue: Record<string, unknown> | null;
  }>;
  notifications: Array<{
    id: string;
    eventType: NotificationEventType;
    recipientEmail: string;
    subject: string;
    status: NotificationStatus;
    attempts: number;
    maxAttempts: number;
    nextAttemptAtIso: string;
    lastError: string | null;
    sentAtIso: string | null;
    createdAtIso: string;
  }>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function NotificationStatusPill({ status }: { status: NotificationStatus }) {
  const cls =
    status === "SENT"
      ? "bg-[#E6F7F5] text-[#005E55]"
      : status === "FAILED"
        ? "bg-rose-100 text-rose-900"
        : status === "SUPPRESSED"
          ? "bg-slate-100 text-slate-700"
          : "bg-amber-100 text-amber-900";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${cls}`}>
      {status === "SENT" && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
      <span>{status}</span>
    </span>
  );
}

interface TransactionOverviewModalProps {
  bookingId: string;
  timezone: string;
  focusSection: TransactionFocusSection;
  onClose: () => void;
  onMutated: () => void;
}

export function TransactionOverviewModal({
  bookingId,
  timezone,
  focusSection,
  onClose,
  onMutated,
}: TransactionOverviewModalProps) {
  const [detail, setDetail] = useState<TransactionDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<ModalViewTab>("ALL");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const [lightboxReceipt, setLightboxReceipt] = useState<ReceiptLightboxData | null>(null);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<TransactionDetailPayload>(`/api/admin/bookings/${bookingId}`);
      setDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load transaction details.");
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    let cancelled = false;
    async function initialLoad() {
      try {
        const data = await adminFetch<TransactionDetailPayload>(
          `/api/admin/bookings/${bookingId}`,
        );
        if (!cancelled) {
          setDetail(data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load transaction details.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void initialLoad();
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !lightboxReceipt) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, lightboxReceipt]);

  const handleRetryOne = async (notificationId: string) => {
    setRetryingId(notificationId);
    setError(null);
    try {
      await adminFetch(`/api/admin/notifications/${notificationId}/retry`, { method: "POST" });
      await loadDetail();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue notification retry.");
    } finally {
      setRetryingId(null);
    }
  };

  const handleRetryAllFailed = async (ids: string[]) => {
    if (ids.length === 0) return;
    setRetryingAll(true);
    setError(null);
    try {
      for (const id of ids) {
        await adminFetch(`/api/admin/notifications/${id}/retry`, { method: "POST" });
      }
      await loadDetail();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue notification retries.");
    } finally {
      setRetryingAll(false);
    }
  };

  const b = detail?.booking;
  const bookingLocalDate = b
    ? DateTime.fromISO(b.startsAtIso, { zone: "utc" }).setZone(timezone).toISODate()
    : null;
  const retryableNotifications = (detail?.notifications ?? []).filter(
    (n) => n.status === "FAILED" || n.status === "RETRYING",
  );
  const currentReceipt =
    detail?.receipts.find((r) => r.isCurrent) ?? b?.currentReceipt ?? detail?.receipts[0] ?? null;

  const notificationsSection = detail ? (
    <section
      key="notifications"
      aria-label="Transaction notification outbox"
      className={`rounded-xl border bg-white p-4 ${
        focusSection === "notifications" && viewTab === "ALL"
          ? "border-[#00A99A] ring-2 ring-[#00A99A]/15"
          : "border-[#DCE3EC]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
          <h3 className="text-sm font-extrabold text-[#001F49]">
            Notification Outbox ({detail.notifications.length})
          </h3>
        </div>
        {retryableNotifications.length > 1 && (
          <button
            type="button"
            disabled={retryingAll || retryingId !== null}
            onClick={() =>
              void handleRetryAllFailed(retryableNotifications.map((n) => n.id))
            }
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#00766B] px-3 text-xs font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
          >
            {retryingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Retry all failed ({retryableNotifications.length})</span>
          </button>
        )}
      </div>

      {detail.notifications.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">
          No notification records exist for this reference.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE3EC] bg-[#F8FAFC] text-[#001F49]">
                <th className="px-2.5 py-2 font-bold">Event</th>
                <th className="px-2.5 py-2 font-bold">Recipient</th>
                <th className="px-2.5 py-2 font-bold">Status</th>
                <th className="px-2.5 py-2 font-bold">Attempts</th>
                <th className="px-2.5 py-2 font-bold">Details / Error</th>
                <th className="px-2.5 py-2 font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {detail.notifications.map((n) => (
                <tr key={n.id}>
                  <td className="px-2.5 py-2 font-semibold text-[#001F49]">
                    <div>{n.eventType}</div>
                    <div className="max-w-[220px] truncate text-[11px] font-normal text-slate-500">
                      {n.subject}
                    </div>
                  </td>
                  <td className="px-2.5 py-2 text-slate-700">{n.recipientEmail}</td>
                  <td className="px-2.5 py-2">
                    <NotificationStatusPill status={n.status} />
                  </td>
                  <td className="px-2.5 py-2 whitespace-nowrap">
                    {n.attempts}/{n.maxAttempts}
                  </td>
                  <td className="max-w-xs px-2.5 py-2 text-slate-600">
                    {n.lastError
                      ? n.lastError
                      : n.sentAtIso
                        ? `Sent ${formatClientVenueDateTime(n.sentAtIso, timezone)}`
                        : `Queued ${formatClientVenueDateTime(n.createdAtIso, timezone)}`}
                  </td>
                  <td className="px-2.5 py-2">
                    {(n.status === "FAILED" || n.status === "RETRYING") && (
                      <button
                        type="button"
                        disabled={retryingId === n.id || retryingAll}
                        onClick={() => void handleRetryOne(n.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#00766B] px-2.5 text-xs font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
                      >
                        {retryingId === n.id && (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        )}
                        <span>Retry</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  ) : null;

  const auditSection = detail ? (
    <section
      key="audit"
      aria-label="Transaction audit history"
      className={`rounded-xl border bg-white p-4 ${
        focusSection === "audit" && viewTab === "ALL"
          ? "border-[#00A99A] ring-2 ring-[#00A99A]/15"
          : "border-[#DCE3EC]"
      }`}
    >
      <div className="flex items-center gap-2">
        <History className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
        <h3 className="text-sm font-extrabold text-[#001F49]">
          Audit History Timeline ({detail.history.length})
        </h3>
      </div>

      {detail.history.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">No audit events recorded for this reference.</p>
      ) : (
        <ol className="mt-3 space-y-2.5">
          {detail.history.map((h) => {
            const prevStatus =
              typeof h.previousValue?.status === "string" ? h.previousValue.status : null;
            const nextStatus =
              typeof h.newValue?.status === "string" ? h.newValue.status : null;
            return (
              <li
                key={h.id}
                className="rounded-lg border border-[#DCE3EC] bg-[#F8FAFC] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#001F49]">{h.action}</span>
                    {prevStatus && nextStatus && prevStatus !== nextStatus && (
                      <span className="rounded-full bg-[#E6F7F5] px-2 py-0.5 text-[11px] font-semibold text-[#005E55]">
                        {prevStatus} → {nextStatus}
                      </span>
                    )}
                  </div>
                  <span className="flex items-center gap-1 text-slate-500">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    <span>{formatClientVenueDateTime(h.occurredAtIso, timezone)}</span>
                  </span>
                </div>
                <p className="mt-1 text-slate-600">
                  Actor: <span className="font-semibold text-[#001F49]">{h.actorLabel}</span> (
                  {h.actorType})
                </p>
                {h.reason && <p className="mt-1 text-slate-800">Reason: {h.reason}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  ) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Transaction overview"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3EC] bg-[#001F49] px-5 py-4 text-white">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#7FE3D9]">
                Transaction overview
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
                <h2 className="font-mono text-xl font-extrabold">
                  {b ? b.reference : "Loading…"}
                </h2>
                {b && <StatusBadge status={b.status} size="sm" />}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {bookingLocalDate && (
              <Link
                href={`/admin/bookings?date=${encodeURIComponent(bookingLocalDate)}`}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/25 px-3 text-xs font-bold text-white hover:bg-white/10"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open in Bookings</span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => void loadDetail()}
              aria-label="Refresh transaction overview"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-white/25 hover:bg-white/10"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close transaction overview"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-white/25 hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto bg-[#F4F7FA] p-4 sm:p-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {loading && !detail ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-7 w-7 animate-spin text-[#00766B]" />
            </div>
          ) : (
            detail &&
            b && (
              <>
                {/* Booking & Receipt Summary Card */}
                <section
                  aria-label="Booking and payment summary"
                  className="grid grid-cols-1 gap-4 rounded-xl border border-[#DCE3EC] bg-white p-4 sm:grid-cols-3"
                >
                  <div className="space-y-1 text-xs text-slate-700">
                    <p className="font-bold uppercase tracking-wide text-slate-500">Reservation</p>
                    <p className="text-sm font-extrabold text-[#001F49]">{b.courtName}</p>
                    <p>{formatClientVenueDate(b.startsAtIso, timezone)}</p>
                    <div className="space-y-0.5 font-semibold text-[#001F49]">
                      {formatBookingRangesList(b.ranges, timezone).map((rangeLabel) => (
                        <p key={rangeLabel}>
                          {rangeLabel} ({timezone})
                        </p>
                      ))}
                    </div>
                    <p className="text-slate-600">{formatTotalHoursLabel(b.totalHours)}</p>
                    <p className="font-bold text-[#005E55]">
                      {formatPricingLineSummary(b.hourlyRatePhp, b.totalHours, b.totalAmountPhp)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Source: {b.source === "ADMIN_MANUAL" ? "Manual / Walk-in" : "Guest web"} • v
                      {b.rowVersion}
                    </p>
                  </div>

                  <div className="space-y-1 text-xs text-slate-700">
                    <p className="font-bold uppercase tracking-wide text-slate-500">Customer</p>
                    <p className="flex items-center gap-1.5 text-sm font-bold text-[#001F49]">
                      <User className="h-3.5 w-3.5 text-[#00766B]" aria-hidden="true" />
                      <span>{b.customerName}</span>
                    </p>
                    {b.anonymizedAtIso ? (
                      <p className="text-slate-600">
                        Contact details scrubbed on{" "}
                        {formatClientVenueDateTime(b.anonymizedAtIso, timezone)}.
                      </p>
                    ) : (
                      <>
                        <p className="flex items-center gap-1.5 break-all">
                          <Mail className="h-3.5 w-3.5 shrink-0 text-[#00766B]" aria-hidden="true" />
                          <span>{b.customerEmail}</span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <Phone className="h-3.5 w-3.5 shrink-0 text-[#00766B]" aria-hidden="true" />
                          <span>{b.customerPhone}</span>
                        </p>
                      </>
                    )}
                    {b.expiresAtIso &&
                      (b.status === "AWAITING_PAYMENT_PROOF" || b.status === "PENDING") && (
                        <p className="pt-1 font-semibold text-amber-800">
                          Hold expires: {formatClientVenueDateTime(b.expiresAtIso, timezone)}
                        </p>
                      )}
                    {b.decisionReason && (
                      <p className="pt-1 text-slate-700">
                        <span className="font-semibold text-[#001F49]">Note:</span>{" "}
                        {b.decisionReason}
                      </p>
                    )}
                    {b.privacyConsentAcceptedAtIso && (
                      <p className="pt-1 text-[11px] font-semibold text-[#005E55]">
                        Terms &amp; Privacy consent: {b.privacyConsentVersion ?? "TOS-RA10173"} •{" "}
                        {formatClientVenueDateTime(b.privacyConsentAcceptedAtIso, timezone)}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 text-xs text-slate-700">
                    <p className="font-bold uppercase tracking-wide text-slate-500">
                      Payment receipt
                    </p>
                    {!currentReceipt ? (
                      <p className="rounded-lg border border-dashed border-[#DCE3EC] bg-slate-50 p-2.5 text-slate-500">
                        {b.anonymizedAtIso
                          ? "Receipt deleted by retention policy."
                          : "No receipt uploaded."}
                      </p>
                    ) : (
                      <div className="flex items-center gap-2.5 rounded-lg border border-[#DCE3EC] bg-[#F8FAFC] p-2">
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxReceipt({
                              imageUrl: `/api/admin/bookings/${b.id}/receipt?receiptId=${encodeURIComponent(currentReceipt.id)}`,
                              alt: `Payment receipt screenshot for ${b.reference}`,
                              filename: currentReceipt.originalFilename,
                              uploadedAtLabel: formatClientVenueDateTime(
                                currentReceipt.uploadedAtIso,
                                timezone,
                              ),
                              sizeLabel: formatBytes(currentReceipt.sizeBytes),
                              paymentReference: currentReceipt.paymentReference,
                            })
                          }
                          aria-label={`Inspect payment receipt for ${b.reference}`}
                          className="shrink-0 overflow-hidden rounded border border-[#DCE3EC] bg-white"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/admin/bookings/${b.id}/receipt?receiptId=${encodeURIComponent(currentReceipt.id)}`}
                            alt={`Receipt thumbnail for ${b.reference}`}
                            className="h-14 w-14 object-cover"
                          />
                        </button>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="flex items-center gap-1 truncate font-bold text-[#001F49]">
                            <FileImage className="h-3.5 w-3.5 shrink-0 text-[#00766B]" />
                            <span className="truncate">{currentReceipt.originalFilename}</span>
                          </p>
                          {currentReceipt.paymentReference && (
                            <p className="truncate text-slate-600">
                              {currentReceipt.paymentReference}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxReceipt({
                                imageUrl: `/api/admin/bookings/${b.id}/receipt?receiptId=${encodeURIComponent(currentReceipt.id)}`,
                                alt: `Payment receipt screenshot for ${b.reference}`,
                                filename: currentReceipt.originalFilename,
                                uploadedAtLabel: formatClientVenueDateTime(
                                  currentReceipt.uploadedAtIso,
                                  timezone,
                                ),
                                sizeLabel: formatBytes(currentReceipt.sizeBytes),
                                paymentReference: currentReceipt.paymentReference,
                              })
                            }
                            className="inline-flex items-center gap-1 font-bold text-[#00766B] hover:underline"
                          >
                            <Maximize2 className="h-3 w-3" aria-hidden="true" />
                            <span>Open full receipt</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                {/* View Pills */}
                <div
                  className="flex flex-wrap items-center gap-2"
                  role="group"
                  aria-label="Transaction view sections"
                >
                  {(
                    [
                      { key: "ALL", label: "Full Overview" },
                      {
                        key: "NOTIFICATIONS",
                        label: `Notification Outbox (${detail.notifications.length})`,
                      },
                      { key: "AUDIT", label: `Audit History (${detail.history.length})` },
                    ] as const
                  ).map((tab) => {
                    const active = viewTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setViewTab(tab.key)}
                        className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-bold transition ${
                          active
                            ? "border-[#00766B] bg-[#00766B] text-white"
                            : "border-[#DCE3EC] bg-white text-[#001F49] hover:border-[#00A99A]"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {/* Sections */}
                {viewTab === "NOTIFICATIONS" && notificationsSection}
                {viewTab === "AUDIT" && auditSection}
                {viewTab === "ALL" &&
                  (focusSection === "audit" ? (
                    <>
                      {auditSection}
                      {notificationsSection}
                    </>
                  ) : (
                    <>
                      {notificationsSection}
                      {auditSection}
                    </>
                  ))}
              </>
            )
          )}
        </div>
      </div>

      <ReceiptLightboxModal receipt={lightboxReceipt} onClose={() => setLightboxReceipt(null)} />
    </div>
  );
}
