"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MailWarning,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type {
  NotificationEventType,
  NotificationStatus,
  RetentionStatusSummary,
  RetentionSweepResult,
  VenuePolicy,
} from "@/lib/booking/types";
import { adminFetch } from "@/lib/client/admin-api";
import { formatClientVenueDateTime } from "@/lib/client/format";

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
    workers: Array<{
      workerName: string;
      lastBeatAtIso: string;
      stale: boolean;
      status: string;
    }>;
  };
  notifications: Array<{
    id: string;
    bookingId: string;
    reference: string;
    eventType: NotificationEventType;
    recipientEmail: string;
    subject: string;
    status: NotificationStatus;
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    sentAtIso: string | null;
    createdAtIso: string;
  }>;
  auditEvents: Array<{
    id: string;
    occurredAtIso: string;
    actorType: string;
    actorLabel: string;
    entityType: string;
    reference: string | null;
    action: string;
    reason: string | null;
  }>;
}

export function OverviewWorkspace({ initialData }: { initialData: OverviewInitialData }) {
  const [data, setData] = useState<OverviewInitialData>(initialData);
  const [notifFilter, setNotifFilter] = useState("ALL");
  const [auditSearch, setAuditSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [runningRetention, setRunningRetention] = useState(false);
  const [retentionNotice, setRetentionNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tz = data.overview.venue.timezone;

  const refreshAll = useCallback(async (nextFilter = notifFilter) => {
    setLoading(true);
    setError(null);
    try {
      const [overview, notifRes, auditRes] = await Promise.all([
        adminFetch<OverviewInitialData["overview"]>("/api/admin/overview"),
        adminFetch<{ notifications: OverviewInitialData["notifications"] }>(
          `/api/admin/notifications?status=${encodeURIComponent(nextFilter)}`,
        ),
        adminFetch<{ events: OverviewInitialData["auditEvents"] }>("/api/admin/audit?limit=100"),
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
  }, [notifFilter]);

  const handleRetryNotification = async (id: string) => {
    setRetryingId(id);
    setError(null);
    try {
      await adminFetch(`/api/admin/notifications/${id}/retry`, { method: "POST" });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue notification retry.");
    } finally {
      setRetryingId(null);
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

  const filteredAudit = data.auditEvents.filter((ev) => {
    if (!auditSearch.trim()) return true;
    const q = auditSearch.toLowerCase();
    return (
      ev.action.toLowerCase().includes(q) ||
      ev.actorLabel.toLowerCase().includes(q) ||
      (ev.reference ?? "").toLowerCase().includes(q) ||
      (ev.reason ?? "").toLowerCase().includes(q)
    );
  });

  const workerMissingOrStale =
    data.overview.workers.length === 0 || data.overview.workers.some((w) => w.stale);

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
              enforce pending expiry inline, while automatic email delivery and background sweeps
              require <code className="font-mono text-xs">npm run worker</code> running.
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

      {/* Email Notification Outbox */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#001F49]">Notification Outbox</h2>
            <p className="text-xs text-slate-600">
              Durable email delivery records with bounded retries and admin retry action.
            </p>
          </div>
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

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE3EC] bg-[#F8FAFC] text-[#001F49]">
                <th className="px-3 py-2.5 font-bold">Ref</th>
                <th className="px-3 py-2.5 font-bold">Event</th>
                <th className="px-3 py-2.5 font-bold">Recipient</th>
                <th className="px-3 py-2.5 font-bold">Status</th>
                <th className="px-3 py-2.5 font-bold">Attempts</th>
                <th className="px-3 py-2.5 font-bold">Details / Error</th>
                <th className="px-3 py-2.5 font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {data.notifications.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                    No notification events found for this filter.
                  </td>
                </tr>
              ) : (
                data.notifications.map((n) => (
                  <tr key={n.id}>
                    <td className="px-3 py-2.5 font-mono font-bold text-[#001F49]">{n.reference}</td>
                    <td className="px-3 py-2.5 font-semibold">{n.eventType}</td>
                    <td className="px-3 py-2.5 text-slate-700">{n.recipientEmail}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold ${
                          n.status === "SENT"
                            ? "bg-[#E6F7F5] text-[#005E55]"
                            : n.status === "FAILED"
                              ? "bg-rose-100 text-rose-900"
                              : n.status === "SUPPRESSED"
                                ? "bg-slate-100 text-slate-700"
                                : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {n.status === "SENT" && <CheckCircle2 className="h-3 w-3" />}
                        <span>{n.status}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      {n.attempts}/{n.maxAttempts}
                    </td>
                    <td className="max-w-xs px-3 py-2.5 text-slate-600">
                      {n.lastError
                        ? n.lastError
                        : n.sentAtIso
                          ? `Sent ${formatClientVenueDateTime(n.sentAtIso, tz)}`
                          : `Queued ${formatClientVenueDateTime(n.createdAtIso, tz)}`}
                    </td>
                    <td className="px-3 py-2.5">
                      {(n.status === "FAILED" || n.status === "RETRYING") && (
                        <button
                          type="button"
                          disabled={retryingId === n.id}
                          onClick={() => void handleRetryNotification(n.id)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#00766B] px-3 font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
                        >
                          {retryingId === n.id && <Loader2 className="h-3 w-3 animate-spin" />}
                          <span>Retry</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Append-Only Audit History */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#001F49]">Append-only Audit History</h2>
            <p className="text-xs text-slate-600">
              Immutable record of booking, configuration, and authentication events.
            </p>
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

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE3EC] bg-[#F8FAFC] text-[#001F49]">
                <th className="px-3 py-2.5 font-bold">Time ({tz})</th>
                <th className="px-3 py-2.5 font-bold">Actor</th>
                <th className="px-3 py-2.5 font-bold">Action</th>
                <th className="px-3 py-2.5 font-bold">Ref</th>
                <th className="px-3 py-2.5 font-bold">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {filteredAudit.map((ev) => (
                <tr key={ev.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {formatClientVenueDateTime(ev.occurredAtIso, tz)}
                  </td>
                  <td className="px-3 py-2 font-medium text-[#001F49]">
                    {ev.actorLabel} ({ev.actorType})
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-[#001F49]">{ev.action}</td>
                  <td className="px-3 py-2 font-mono">{ev.reference ?? "—"}</td>
                  <td className="px-3 py-2 text-slate-700">{ev.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
