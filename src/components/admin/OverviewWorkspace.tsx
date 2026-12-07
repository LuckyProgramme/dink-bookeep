"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Loader2,
  MailWarning,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  buildCompressedAuditRows,
  groupNotificationsByBooking,
  type AuditListItem,
  type AuditScopeFilter,
  type OutboxListItem,
} from "@/lib/booking/overview-grouping";
import type {
  NotificationStatus,
  RetentionStatusSummary,
  RetentionSweepResult,
  VenuePolicy,
} from "@/lib/booking/types";
import { adminFetch } from "@/lib/client/admin-api";
import { formatClientVenueDateTime } from "@/lib/client/format";
import {
  TransactionOverviewModal,
  type TransactionFocusSection,
} from "./TransactionOverviewModal";

export interface OverviewInitialData {
  overview: {
    venue: VenuePolicy;
    retention: RetentionStatusSummary;
    todayLocal: string;
    serverNowIso: string;
    metrics: {
      pendingCount: number;
      awaitingReceiptCount: number;
      confirmedToday: number;
      cancellationRequests: number;
      failedNotifications: number;
      oldestPendingOutboxAgeSeconds: number;
      outboxBacklogAlert: boolean;
      retentionConfigured: boolean;
    };
    workerRuntime: {
      mode: "vercel-cron" | "local-worker";
      inlineOutboxFlush: boolean;
      staleThresholdSeconds: number;
    };
    workers: Array<{
      workerName: string;
      lastBeatAtIso: string;
      stale: boolean;
      status: string;
    }>;
  };
  notifications: OutboxListItem[];
  auditEvents: AuditListItem[];
}

function StatusSummaryBadge({
  status,
  label,
}: {
  status: NotificationStatus;
  label: string;
}) {
  const cls =
    status === "SENT"
      ? "bg-[#E6F7F5] text-[#005E55]"
      : status === "FAILED"
        ? "bg-rose-100 text-rose-900"
        : status === "SUPPRESSED"
          ? "bg-slate-100 text-slate-700"
          : "bg-amber-100 text-amber-900";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold ${cls}`}>
      {status === "SENT" && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

export function OverviewWorkspace({ initialData }: { initialData: OverviewInitialData }) {
  const [data, setData] = useState<OverviewInitialData>(initialData);
  const [notifFilter, setNotifFilter] = useState("ALL");
  const [notifSearch, setNotifSearch] = useState("");
  const [auditSearch, setAuditSearch] = useState("");
  const [auditScope, setAuditScope] = useState<AuditScopeFilter>("ALL");
  const [loading, setLoading] = useState(false);
  const [retryingBookingId, setRetryingBookingId] = useState<string | null>(null);
  const [runningRetention, setRunningRetention] = useState(false);
  const [retentionNotice, setRetentionNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedTransaction, setSelectedTransaction] = useState<{
    bookingId: string;
    focusSection: TransactionFocusSection;
  } | null>(null);

  const tz = data.overview.venue.timezone;

  const refreshAll = useCallback(
    async (nextFilter = notifFilter) => {
      setLoading(true);
      setError(null);
      try {
        const [overview, notifRes, auditRes] = await Promise.all([
          adminFetch<OverviewInitialData["overview"]>("/api/admin/overview"),
          adminFetch<{ notifications: OverviewInitialData["notifications"] }>(
            `/api/admin/notifications?status=${encodeURIComponent(nextFilter)}`,
          ),
          adminFetch<{ events: OverviewInitialData["auditEvents"] }>("/api/admin/audit?limit=250"),
        ]);
        setData({
          overview,
          notifications: notifRes.notifications,
          auditEvents: auditRes.events,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to refresh overview.");
      } finally {
        setLoading(false);
      }
    },
    [notifFilter],
  );

  const handleRetryGroupFailed = async (bookingId: string, retryIds: string[]) => {
    if (retryIds.length === 0) return;
    setRetryingBookingId(bookingId);
    setError(null);
    try {
      for (const id of retryIds) {
        await adminFetch(`/api/admin/notifications/${id}/retry`, { method: "POST" });
      }
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue notification retry.");
    } finally {
      setRetryingBookingId(null);
    }
  };

  const handleRunRetentionNow = async () => {
    setRunningRetention(true);
    setError(null);
    setRetentionNotice(null);
    try {
      const res = await adminFetch<{ result: RetentionSweepResult }>("/api/admin/retention", {
        method: "POST",
        body: JSON.stringify({ dryRun: false }),
      });
      await refreshAll();
      setRetentionNotice(
        `Retention sweep completed: ${res.result.bookingsAnonymized} expired booking(s) anonymized.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run retention sweep.");
    } finally {
      setRunningRetention(false);
    }
  };

  const groupedNotifications = useMemo(
    () => groupNotificationsByBooking(data.notifications, notifSearch),
    [data.notifications, notifSearch],
  );

  const compressedAuditRows = useMemo(
    () => buildCompressedAuditRows(data.auditEvents, auditScope, auditSearch),
    [data.auditEvents, auditScope, auditSearch],
  );

  const workerMissingOrStale =
    data.overview.workers.length === 0 ||
    data.overview.workers.some((w) => w.stale || w.status !== "OK");
  const latestWorkerBeatIso = data.overview.workers[0]?.lastBeatAtIso ?? null;
  const isVercelCron = data.overview.workerRuntime.mode === "vercel-cron";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#001F49] sm:text-3xl">Operations Overview</h1>
          <p className="text-sm text-slate-600">
            Live operational health, email delivery outbox, and immutable audit history ({tz}).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshAll()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-semibold text-[#001F49] hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Operational Alerts */}
      <div className="space-y-2.5">
        {data.overview.metrics.failedNotifications > 0 && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-950"
          >
            <MailWarning className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <div>
              <strong>
                {data.overview.metrics.failedNotifications} failed email notification(s)
              </strong>{" "}
              require attention. Review the outbox below and click Retry after resolving email
              provider issues.
            </div>
          </div>
        )}

        {data.overview.metrics.outboxBacklogAlert && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <strong>Outbox backlog warning:</strong> Oldest pending notification is{" "}
              {Math.round(data.overview.metrics.oldestPendingOutboxAgeSeconds / 60)} minutes old
              (&gt; 5 minute threshold).
            </div>
          </div>
        )}

        {workerMissingOrStale && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950"
          >
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <strong>Background worker heartbeat stale or inactive.</strong> Reads and writes still
              enforce pending expiry inline
              {isVercelCron ? (
                <>
                  {data.overview.workerRuntime.inlineOutboxFlush
                    ? " and automatic email delivery runs inline after mutations"
                    : ""}
                  . Background sweeps run on the Vercel schedule (
                  <code className="font-mono text-xs">/api/cron/worker</code>); check Vercel
                  Schedules and <code className="font-mono text-xs">CRON_SECRET</code> if no recent
                  run appears.
                </>
              ) : (
                <>
                  , while automatic email delivery and background sweeps require{" "}
                  <code className="font-mono text-xs">npm run worker</code> running.
                </>
              )}
              {latestWorkerBeatIso && (
                <>
                  {" "}
                  Last heartbeat: {formatClientVenueDateTime(latestWorkerBeatIso, tz)}.
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {retentionNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-[#00A99A] bg-[#E6F7F5] p-3 text-sm font-semibold text-[#005E55]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{retentionNotice}</span>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
          {error}
        </div>
      )}

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-600">Pending approval requests</p>
          <p className="mt-1 text-2xl font-extrabold text-[#001F49]">
            {data.overview.metrics.pendingCount}
          </p>
          <p className="mt-0.5 text-xs font-medium text-slate-600">
            {data.overview.metrics.awaitingReceiptCount} awaiting receipt upload
          </p>
        </div>
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-600">
            Confirmed today ({data.overview.todayLocal})
          </p>
          <p className="mt-1 text-2xl font-extrabold text-[#00766B]">
            {data.overview.metrics.confirmedToday}
          </p>
        </div>
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-600">Open cancellation requests</p>
          <p className="mt-1 text-2xl font-extrabold text-amber-800">
            {data.overview.metrics.cancellationRequests}
          </p>
        </div>
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-600">Failed deliveries</p>
          <p className="mt-1 text-2xl font-extrabold text-rose-700">
            {data.overview.metrics.failedNotifications}
          </p>
        </div>
      </div>

      {/* Customer Data Retention Summary */}
      <section
        aria-label="Customer data retention status"
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm sm:px-5"
      >
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#00766B]" aria-hidden="true" />
          <div className="text-xs text-slate-700">
            <p className="text-sm font-extrabold text-[#001F49]">
              Customer Data Retention ({data.overview.retention.retentionDays}-day window)
            </p>
            <p className="mt-0.5">
              Due for anonymization now:{" "}
              <strong className="text-[#001F49]">
                {data.overview.retention.eligibleBookingsCount}
              </strong>{" "}
              • Total anonymized:{" "}
              <strong className="text-[#001F49]">
                {data.overview.retention.totalAnonymizedCount}
              </strong>
              {data.overview.retention.lastRun && (
                <>
                  {" "}
                  • Last sweep:{" "}
                  {formatClientVenueDateTime(data.overview.retention.lastRun.ranAtIso, tz)}
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningRetention}
            onClick={() => void handleRunRetentionNow()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#001F49] px-3.5 text-xs font-bold text-white hover:bg-[#001533] disabled:opacity-60"
          >
            {runningRetention && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            <span>Run retention now</span>
          </button>
          <Link
            href="/admin/settings"
            className="inline-flex min-h-[40px] items-center rounded-xl border border-[#DCE3EC] bg-white px-3.5 text-xs font-bold text-[#001F49] hover:bg-slate-50"
          >
            Configure policy
          </Link>
        </div>
      </section>

      {/* Email Notification Outbox (Compressed per Reference) */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#001F49]">Notification Outbox</h2>
            <p className="text-xs text-slate-600">
              Compressed per booking reference. Select any reference to inspect all email attempts
              and the full transaction timeline.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search notifications by reference or email"
              value={notifSearch}
              onChange={(e) => setNotifSearch(e.target.value)}
              placeholder="Search ref or email..."
              className="min-h-[44px] w-full rounded-xl border border-[#DCE3EC] px-3 text-sm sm:w-56"
            />
            <select
              aria-label="Filter notifications by status"
              value={notifFilter}
              onChange={(e) => {
                setNotifFilter(e.target.value);
                void refreshAll(e.target.value);
              }}
              className="min-h-[44px] rounded-xl border border-[#DCE3EC] bg-white px-3 text-sm font-medium text-[#001F49]"
            >
              <option value="ALL">All statuses</option>
              <option value="FAILED">Failed</option>
              <option value="RETRYING">Retrying</option>
              <option value="PENDING">Pending</option>
              <option value="SENT">Sent</option>
              <option value="SUPPRESSED">Suppressed</option>
            </select>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE3EC] bg-[#F8FAFC] text-[#001F49]">
                <th className="px-3 py-2.5 font-bold">Ref</th>
                <th className="px-3 py-2.5 font-bold">Latest Event</th>
                <th className="px-3 py-2.5 font-bold">Recipient</th>
                <th className="px-3 py-2.5 font-bold">Status Summary</th>
                <th className="px-3 py-2.5 font-bold">Latest Details / Error</th>
                <th className="px-3 py-2.5 font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {groupedNotifications.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    No notification events found for this filter.
                  </td>
                </tr>
              ) : (
                groupedNotifications.map((group) => {
                  const statusSummaryParts: Array<{
                    status: NotificationStatus;
                    label: string;
                  }> = [];
                  if (group.statusCounts.FAILED > 0) {
                    statusSummaryParts.push({
                      status: "FAILED",
                      label: `${group.statusCounts.FAILED} FAILED`,
                    });
                  }
                  if (group.statusCounts.RETRYING > 0) {
                    statusSummaryParts.push({
                      status: "RETRYING",
                      label: `${group.statusCounts.RETRYING} RETRYING`,
                    });
                  }
                  if (group.statusCounts.PENDING > 0) {
                    statusSummaryParts.push({
                      status: "PENDING",
                      label: `${group.statusCounts.PENDING} PENDING`,
                    });
                  }
                  if (group.statusCounts.SENT > 0) {
                    statusSummaryParts.push({
                      status: "SENT",
                      label:
                        group.totalCount === group.statusCounts.SENT
                          ? "SENT"
                          : `${group.statusCounts.SENT} SENT`,
                    });
                  }
                  if (group.statusCounts.SUPPRESSED > 0) {
                    statusSummaryParts.push({
                      status: "SUPPRESSED",
                      label:
                        group.totalCount === group.statusCounts.SUPPRESSED
                          ? "SUPPRESSED"
                          : `${group.statusCounts.SUPPRESSED} SUPPRESSED`,
                    });
                  }

                  const detailText = group.latestFailureError
                    ? group.latestFailureError
                    : group.latestEvent.lastError
                      ? group.latestEvent.lastError
                      : group.latestEvent.sentAtIso
                        ? `Sent ${formatClientVenueDateTime(group.latestEvent.sentAtIso, tz)}`
                        : `Queued ${formatClientVenueDateTime(group.latestEvent.createdAtIso, tz)}`;

                  return (
                    <tr
                      key={group.bookingId}
                      onClick={() =>
                        setSelectedTransaction({
                          bookingId: group.bookingId,
                          focusSection: "notifications",
                        })
                      }
                      className="cursor-pointer transition hover:bg-[#F8FAFC]"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-mono font-bold text-[#001F49]">
                          {group.reference}
                        </span>
                        <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {group.totalCount} {group.totalCount === 1 ? "email" : "emails"}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-semibold text-[#001F49]">
                          {group.latestEvent.eventType}
                        </span>
                        {group.totalCount > 1 && (
                          <span className="ml-1.5 text-[11px] text-slate-500">
                            +{group.totalCount - 1} earlier
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        <span>{group.primaryRecipient}</span>
                        {group.hasStaffRecipient && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            + staff
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {statusSummaryParts.map((part) => (
                            <StatusSummaryBadge
                              key={part.status}
                              status={part.status}
                              label={part.label}
                            />
                          ))}
                        </div>
                      </td>
                      <td className="max-w-xs truncate px-3 py-2.5 text-slate-600" title={detailText}>
                        {detailText}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {group.retryableIds.length > 0 && (
                            <button
                              type="button"
                              disabled={retryingBookingId === group.bookingId}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleRetryGroupFailed(group.bookingId, group.retryableIds);
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#00766B] px-2.5 font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
                            >
                              {retryingBookingId === group.bookingId && (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              )}
                              <span>Retry failed</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedTransaction({
                                bookingId: group.bookingId,
                                focusSection: "notifications",
                              });
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#DCE3EC] bg-white px-2.5 font-bold text-[#001F49] hover:border-[#00766B] hover:text-[#00766B]"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>View transaction</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Append-Only Audit History (Compressed per Booking Reference + Individual System Rows) */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#001F49]">Append-only Audit History</h2>
            <p className="text-xs text-slate-600">
              Booking events are compressed per reference. Select any booking reference to view its
              complete transaction timeline.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-xl border border-[#DCE3EC] p-0.5"
              role="group"
              aria-label="Filter audit scope"
            >
              {(
                [
                  { key: "ALL", label: "All" },
                  { key: "BOOKINGS", label: "Bookings" },
                  { key: "SYSTEM", label: "System & Config" },
                ] as const
              ).map((tab) => {
                const active = auditScope === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setAuditScope(tab.key)}
                    className={`min-h-[38px] rounded-lg px-3 text-xs font-bold transition ${
                      active ? "bg-[#00766B] text-white" : "text-[#001F49] hover:bg-slate-50"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <input
              type="search"
              aria-label="Filter audit events"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filter by action, ref, actor..."
              className="min-h-[44px] w-full rounded-xl border border-[#DCE3EC] px-3 text-sm sm:w-64"
            />
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE3EC] bg-[#F8FAFC] text-[#001F49]">
                <th className="px-3 py-2.5 font-bold">Ref / Scope</th>
                <th className="px-3 py-2.5 font-bold">Latest Time ({tz})</th>
                <th className="px-3 py-2.5 font-bold">Latest Actor</th>
                <th className="px-3 py-2.5 font-bold">Latest Action &amp; Movement</th>
                <th className="px-3 py-2.5 font-bold">Latest Reason</th>
                <th className="px-3 py-2.5 font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {compressedAuditRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    No audit events found for this filter.
                  </td>
                </tr>
              ) : (
                compressedAuditRows.map((row) => {
                  if (row.kind === "SYSTEM_EVENT") {
                    return (
                      <tr key={row.key}>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                            System
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                          {formatClientVenueDateTime(row.occurredAtIso, tz)}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-[#001F49]">
                          {row.actorLabel} ({row.actorType})
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="font-mono font-bold text-[#001F49]">{row.action}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{row.reason ?? "—"}</td>
                        <td className="px-3 py-2.5 text-slate-400">—</td>
                      </tr>
                    );
                  }

                  const trailPreview = row.chronologicalActions.join(" → ");
                  return (
                    <tr
                      key={row.key}
                      onClick={() =>
                        setSelectedTransaction({
                          bookingId: row.bookingId,
                          focusSection: "audit",
                        })
                      }
                      className="cursor-pointer transition hover:bg-[#F8FAFC]"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-mono font-bold text-[#001F49]">{row.reference}</span>
                        <span className="ml-2 rounded-full bg-[#E6F7F5] px-2 py-0.5 text-[11px] font-semibold text-[#005E55]">
                          {row.eventCount} {row.eventCount === 1 ? "event" : "events"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                        {formatClientVenueDateTime(row.latestOccurredAtIso, tz)}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-[#001F49]">
                        {row.latestActorLabel} ({row.latestActorType})
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-mono font-bold text-[#001F49]">
                          {row.latestAction}
                        </div>
                        {row.chronologicalActions.length > 1 && (
                          <div
                            className="mt-0.5 max-w-md truncate font-mono text-[11px] text-slate-500"
                            title={trailPreview}
                          >
                            {trailPreview}
                          </div>
                        )}
                      </td>
                      <td className="max-w-xs truncate px-3 py-2.5 text-slate-700">
                        {row.latestReason ?? "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTransaction({
                              bookingId: row.bookingId,
                              focusSection: "audit",
                            });
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#DCE3EC] bg-white px-2.5 font-bold text-[#001F49] hover:border-[#00766B] hover:text-[#00766B]"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>View transaction</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedTransaction && (
        <TransactionOverviewModal
          bookingId={selectedTransaction.bookingId}
          timezone={tz}
          focusSection={selectedTransaction.focusSection}
          onClose={() => setSelectedTransaction(null)}
          onMutated={() => void refreshAll()}
        />
      )}
    </div>
  );
}
