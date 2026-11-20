"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Terminal } from "lucide-react";
import type { VenuePolicy } from "@/lib/booking/types";
import { adminFetch } from "@/lib/client/admin-api";
import { formatClientVenueDateTime } from "@/lib/client/format";

export function SettingsWorkspace({
  initialVenue,
  initialHistory,
}: {
  initialVenue: VenuePolicy;
  initialHistory: Array<{
    policyVersion: number;
    snapshot: Record<string, unknown>;
    createdAtIso: string;
  }>;
}) {
  const [venue, setVenue] = useState(initialVenue);
  const [history, setHistory] = useState(initialHistory);
  const [name, setName] = useState(initialVenue.name);
  const [timezone, setTimezone] = useState(initialVenue.timezone);
  const [slotIntervalMinutes, setSlotIntervalMinutes] = useState(initialVenue.slotIntervalMinutes);
  const [minDurationMinutes, setMinDurationMinutes] = useState(initialVenue.minDurationMinutes);
  const [maxDurationMinutes, setMaxDurationMinutes] = useState(initialVenue.maxDurationMinutes);
  const [bookingWindowDays, setBookingWindowDays] = useState(initialVenue.bookingWindowDays);
  const [minNoticeMinutes, setMinNoticeMinutes] = useState(initialVenue.minNoticeMinutes);
  const [holdDurationMinutes, setHoldDurationMinutes] = useState(initialVenue.holdDurationMinutes);
  const [approvalNote, setApprovalNote] = useState(initialVenue.approvalServiceHoursNote);
  const [adminEmail, setAdminEmail] = useState(initialVenue.adminNotificationEmail);
  const [retentionDays, setRetentionDays] = useState(
    initialVenue.retentionDays !== null ? String(initialVenue.retentionDays) : "",
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(null);

    try {
      const parsedRetention = retentionDays.trim() === "" ? null : Number(retentionDays.trim());
      await adminFetch<{ venue: VenuePolicy }>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          rowVersion: venue.rowVersion,
          name: name.trim(),
          timezone: timezone.trim(),
          slotIntervalMinutes: Number(slotIntervalMinutes),
          minDurationMinutes: Number(minDurationMinutes),
          maxDurationMinutes: Number(maxDurationMinutes),
          bookingWindowDays: Number(bookingWindowDays),
          minNoticeMinutes: Number(minNoticeMinutes),
          holdDurationMinutes: Number(holdDurationMinutes),
          approvalServiceHoursNote: approvalNote.trim(),
          adminNotificationEmail: adminEmail.trim(),
          retentionDays: parsedRetention,
        }),
      });
      const fresh = await adminFetch<{
        venue: VenuePolicy;
        policyHistory: typeof initialHistory;
      }>("/api/admin/settings");
      setVenue(fresh.venue);
      setHistory(fresh.policyHistory);
      setSavedNotice(
        `Settings saved (Policy v${fresh.venue.policyVersion}). Existing bookings keep their applied policy version.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update venue settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-[#001F49] sm:text-3xl">Venue Settings</h1>
        <p className="text-sm text-slate-600">
          Configure booking rules, timezone, temporary hold duration, and data retention policy.
          Active policy version: <strong>v{venue.policyVersion}</strong>
        </p>
      </div>

      {venue.retentionDays === null && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <strong>Customer-data retention is not configured yet.</strong> Define your venue&apos;s
          retention period (days) below before public launch.
        </div>
      )}

      {savedNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-[#00A99A] bg-[#E6F7F5] p-3.5 text-sm font-semibold text-[#005E55]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
          <span>{error}</span>
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="space-y-5 rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="vs-name" className="block text-sm font-bold text-[#001F49]">
              Venue name
            </label>
            <input
              id="vs-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-tz" className="block text-sm font-bold text-[#001F49]">
              IANA Timezone
            </label>
            <input
              id="vs-tz"
              type="text"
              required
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-interval" className="block text-sm font-bold text-[#001F49]">
              Slot interval (minutes)
            </label>
            <select
              id="vs-interval"
              value={slotIntervalMinutes}
              onChange={(e) => setSlotIntervalMinutes(Number(e.target.value))}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            >
              <option value={60}>60 minutes</option>
              <option value={30}>30 minutes</option>
            </select>
          </div>

          <div>
            <label htmlFor="vs-window" className="block text-sm font-bold text-[#001F49]">
              Booking window (days ahead)
            </label>
            <input
              id="vs-window"
              type="number"
              min={1}
              max={365}
              required
              value={bookingWindowDays}
              onChange={(e) => setBookingWindowDays(Number(e.target.value))}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-min-dur" className="block text-sm font-bold text-[#001F49]">
              Min booking duration (minutes)
            </label>
            <input
              id="vs-min-dur"
              type="number"
              min={30}
              max={240}
              step={30}
              required
              value={minDurationMinutes}
              onChange={(e) => setMinDurationMinutes(Number(e.target.value))}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-max-dur" className="block text-sm font-bold text-[#001F49]">
              Max booking duration (minutes)
            </label>
            <input
              id="vs-max-dur"
              type="number"
              min={30}
              max={480}
              step={30}
              required
              value={maxDurationMinutes}
              onChange={(e) => setMaxDurationMinutes(Number(e.target.value))}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-notice" className="block text-sm font-bold text-[#001F49]">
              Minimum notice period (minutes)
            </label>
            <input
              id="vs-notice"
              type="number"
              min={0}
              max={1440}
              required
              value={minNoticeMinutes}
              onChange={(e) => setMinNoticeMinutes(Number(e.target.value))}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-hold" className="block text-sm font-bold text-[#001F49]">
              Pending hold duration (minutes)
            </label>
            <input
              id="vs-hold"
              type="number"
              min={5}
              max={240}
              required
              value={holdDurationMinutes}
              onChange={(e) => setHoldDurationMinutes(Number(e.target.value))}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-admin-email" className="block text-sm font-bold text-[#001F49]">
              Staff alert email (for cancellation requests)
            </label>
            <input
              id="vs-admin-email"
              type="email"
              required
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="vs-retention" className="block text-sm font-bold text-[#001F49]">
              Customer-data retention (days, optional before launch)
            </label>
            <input
              id="vs-retention"
              type="number"
              min={1}
              max={3650}
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
              placeholder="Not configured — enter days"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="vs-approval-note" className="block text-sm font-bold text-[#001F49]">
            Published approval coverage note (shown to players)
          </label>
          <input
            id="vs-approval-note"
            type="text"
            required
            value={approvalNote}
            onChange={(e) => setApprovalNote(e.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#00766B] px-6 text-sm font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>Save settings</span>
        </button>
      </form>

      {/* Owner Provisioning CLI Note */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-extrabold text-[#001F49]">
          <Terminal className="h-4 w-4 text-[#00766B]" />
          <span>Owner-controlled Staff Account Provisioning &amp; Recovery</span>
        </div>
        <p className="mt-1 text-xs text-slate-600">
          Public admin registration is disabled by design. Use the repository CLI to provision or
          reset staff accounts (resetting a password automatically revokes active sessions):
        </p>
        <pre className="mt-3 overflow-x-auto rounded-xl bg-[#001F49] p-4 text-xs text-slate-100">
{`npm run admin:provision -- --email staff@venue.com --name "Staff Name" --password "StrongPassword123!"
npm run admin:reset-password -- --email staff@venue.com --password "NewStrongPassword123!"`}
        </pre>
      </section>

      {/* Policy Version History */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <h2 className="text-lg font-extrabold text-[#001F49]">Policy Version History</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE3EC] bg-[#F8FAFC] text-[#001F49]">
                <th className="px-3 py-2 font-bold">Version</th>
                <th className="px-3 py-2 font-bold">Created</th>
                <th className="px-3 py-2 font-bold">Snapshot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {history.map((h) => (
                <tr key={h.policyVersion}>
                  <td className="px-3 py-2 font-bold text-[#001F49]">v{h.policyVersion}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {formatClientVenueDateTime(h.createdAtIso, venue.timezone)}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                    {JSON.stringify(h.snapshot)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
