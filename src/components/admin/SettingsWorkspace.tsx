"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Loader2,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import type {
  RetentionStatusSummary,
  RetentionSweepResult,
  VenuePolicy,
} from "@/lib/booking/types";
import { adminFetch } from "@/lib/client/admin-api";
import { formatClientVenueDateTime } from "@/lib/client/format";

const MAX_QR_UPLOAD_BYTES = 4 * 1024 * 1024;

export function SettingsWorkspace({
  initialVenue,
  initialRetention,
  initialHistory,
}: {
  initialVenue: VenuePolicy;
  initialRetention: RetentionStatusSummary;
  initialHistory: Array<{
    policyVersion: number;
    snapshot: Record<string, unknown>;
    createdAtIso: string;
  }>;
}) {
  const [venue, setVenue] = useState(initialVenue);
  const [retention, setRetention] = useState(initialRetention);
  const [history, setHistory] = useState(initialHistory);
  const [name, setName] = useState(initialVenue.name);
  const [timezone, setTimezone] = useState(initialVenue.timezone);
  const [maxSlotsNoLimit, setMaxSlotsNoLimit] = useState(
    initialVenue.maxSlotsPerBooking === null,
  );
  const [maxSlotsInput, setMaxSlotsInput] = useState(
    initialVenue.maxSlotsPerBooking !== null ? String(initialVenue.maxSlotsPerBooking) : "",
  );
  const [maxSlotsError, setMaxSlotsError] = useState<string | null>(null);
  const [bookingWindowDays, setBookingWindowDays] = useState(initialVenue.bookingWindowDays);
  const [minNoticeMinutes, setMinNoticeMinutes] = useState(initialVenue.minNoticeMinutes);
  const [holdDurationMinutes, setHoldDurationMinutes] = useState(initialVenue.holdDurationMinutes);
  const [approvalNote, setApprovalNote] = useState(initialVenue.approvalServiceHoursNote);
  const [paymentInstructions, setPaymentInstructions] = useState(initialVenue.paymentInstructions);
  const [adminEmail, setAdminEmail] = useState(initialVenue.adminNotificationEmail);
  const [retentionDays, setRetentionDays] = useState(String(initialVenue.retentionDays));

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionNotice, setRetentionNotice] = useState<string | null>(null);

  const qrInputRef = useRef<HTMLInputElement | null>(null);
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [qrPreviewUrl, setQrPreviewUrl] = useState<string | null>(null);
  const [qrBusy, setQrBusy] = useState(false);

  useEffect(() => {
    if (!qrPreviewUrl) return;
    return () => {
      URL.revokeObjectURL(qrPreviewUrl);
    };
  }, [qrPreviewUrl]);

  const validateMaxSlots = (noLimit: boolean, rawVal: string): { valid: boolean; value: number | null; message: string | null } => {
    if (noLimit) {
      return { valid: true, value: null, message: null };
    }
    const trimmed = rawVal.trim();
    if (!trimmed) {
      return {
        valid: false,
        value: null,
        message: "Enter a whole number >= 1, or enable No limit.",
      };
    }
    if (!/^\d+$/.test(trimmed)) {
      return {
        valid: false,
        value: null,
        message: "Max time slots per booking must be a whole number (1 or greater).",
      };
    }
    const num = Number(trimmed);
    if (!Number.isInteger(num) || num < 1) {
      return {
        valid: false,
        value: null,
        message: "Max time slots per booking must be at least 1.",
      };
    }
    if (num > 10000) {
      return {
        valid: false,
        value: null,
        message: "Max time slots per booking is too large.",
      };
    }
    return { valid: true, value: num, message: null };
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);
    setMaxSlotsError(null);

    const maxSlotsCheck = validateMaxSlots(maxSlotsNoLimit, maxSlotsInput);
    if (!maxSlotsCheck.valid) {
      setMaxSlotsError(maxSlotsCheck.message);
      return;
    }

    setSaving(true);
    try {
      const parsedRetention = Number(retentionDays.trim());
      await adminFetch<{ venue: VenuePolicy }>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          rowVersion: venue.rowVersion,
          name: name.trim(),
          timezone: timezone.trim(),
          maxSlotsPerBooking: maxSlotsCheck.value,
          bookingWindowDays: Number(bookingWindowDays),
          minNoticeMinutes: Number(minNoticeMinutes),
          holdDurationMinutes: Number(holdDurationMinutes),
          approvalServiceHoursNote: approvalNote.trim(),
          adminNotificationEmail: adminEmail.trim(),
          paymentInstructions: paymentInstructions.trim(),
          retentionDays: parsedRetention,
        }),
      });
      const fresh = await adminFetch<{
        venue: VenuePolicy;
        retention: RetentionStatusSummary;
        policyHistory: typeof initialHistory;
      }>("/api/admin/settings");
      setVenue(fresh.venue);
      setMaxSlotsNoLimit(fresh.venue.maxSlotsPerBooking === null);
      setMaxSlotsInput(
        fresh.venue.maxSlotsPerBooking !== null ? String(fresh.venue.maxSlotsPerBooking) : "",
      );
      setRetention(fresh.retention);
      setRetentionDays(String(fresh.venue.retentionDays));
      setPaymentInstructions(fresh.venue.paymentInstructions);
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

  const handleRunRetention = async (dryRun: boolean) => {
    setRetentionBusy(true);
    setError(null);
    setRetentionNotice(null);
    try {
      const res = await adminFetch<{
        result: RetentionSweepResult;
        retention: RetentionStatusSummary;
      }>("/api/admin/retention", {
        method: "POST",
        body: JSON.stringify({ dryRun }),
      });
      setRetention(res.retention);
      if (dryRun) {
        setRetentionNotice(
          `Dry-run preview: ${res.result.bookingsAnonymized} booking(s), ${res.result.receiptsDeleted} receipt(s), ${res.result.tokensDeleted} private token(s), and ${res.result.notificationsScrubbed} notification(s) are currently past the ${res.result.retentionDays}-day cutoff.`,
        );
      } else {
        setRetentionNotice(
          `Retention sweep completed: anonymized ${res.result.bookingsAnonymized} booking(s), deleted ${res.result.receiptsDeleted} receipt(s) and ${res.result.tokensDeleted} token(s), and scrubbed ${res.result.notificationsScrubbed} notification(s).`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run customer data retention job.");
    } finally {
      setRetentionBusy(false);
    }
  };

  const handleQrFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setSavedNotice(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setQrFile(null);
      setQrPreviewUrl(null);
      return;
    }
    if (file.size === 0 || file.size > MAX_QR_UPLOAD_BYTES) {
      setError("Payment QR image must be a non-empty PNG, JPEG, or WEBP up to 4 MB.");
      setQrFile(null);
      setQrPreviewUrl(null);
      if (qrInputRef.current) qrInputRef.current.value = "";
      return;
    }
    setQrFile(file);
    setQrPreviewUrl(file.type.startsWith("image/") ? URL.createObjectURL(file) : null);
  };

  const handleUploadQr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrFile) {
      setError("Please select a QR image file first.");
      return;
    }
    setQrBusy(true);
    setError(null);
    setSavedNotice(null);
    try {
      const formData = new FormData();
      formData.append("file", qrFile);
      const res = await adminFetch<{ venue: VenuePolicy }>("/api/admin/settings/payment-qr", {
        method: "POST",
        body: formData,
      });
      setVenue(res.venue);
      setQrFile(null);
      setQrPreviewUrl(null);
      if (qrInputRef.current) qrInputRef.current.value = "";
      setSavedNotice("Custom payment QR code updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload payment QR code.");
    } finally {
      setQrBusy(false);
    }
  };

  const handleResetQr = async () => {
    setQrBusy(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await adminFetch<{ venue: VenuePolicy }>("/api/admin/settings/payment-qr", {
        method: "DELETE",
      });
      setVenue(res.venue);
      setQrFile(null);
      setQrPreviewUrl(null);
      if (qrInputRef.current) qrInputRef.current.value = "";
      setSavedNotice("Payment QR reset to default venue GCash QR (/gcash-reference.jpeg).");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset payment QR code.");
    } finally {
      setQrBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-[#001F49] sm:text-3xl">Venue Settings</h1>
        <p className="text-sm text-slate-600">
          Configure booking rules, timezone, temporary hold duration, and automatic customer-data
          retention. Active policy version: <strong>v{venue.policyVersion}</strong>
        </p>
      </div>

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
        noValidate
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

          <div className="sm:col-span-2">
            <label htmlFor="vs-max-slots" className="block text-sm font-bold text-[#001F49]">
              Max time slots per booking
            </label>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <input
                id="vs-max-slots"
                type="text"
                inputMode="numeric"
                disabled={maxSlotsNoLimit}
                value={maxSlotsNoLimit ? "" : maxSlotsInput}
                placeholder={maxSlotsNoLimit ? "No limit" : "e.g. 3"}
                onChange={(e) => {
                  setMaxSlotsInput(e.target.value);
                  setMaxSlotsError(null);
                }}
                className="min-h-[44px] w-40 rounded-lg border border-[#DCE3EC] px-3 text-sm disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
              />
              <label
                htmlFor="vs-max-slots-nolimit"
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-[#DCE3EC] bg-[#F8FAFC] px-3.5 text-sm font-semibold text-[#001F49]"
              >
                <input
                  id="vs-max-slots-nolimit"
                  type="checkbox"
                  checked={maxSlotsNoLimit}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setMaxSlotsNoLimit(checked);
                    setMaxSlotsError(null);
                  }}
                  className="h-4 w-4 accent-[#00766B]"
                />
                <span>No limit</span>
              </label>
            </div>
            {maxSlotsError && (
              <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">
                {maxSlotsError}
              </p>
            )}
            <p className="mt-1 text-xs text-slate-600">
              Applies to new booking requests only. Existing bookings are not affected.
            </p>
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
              Customer-data retention period (days)
            </label>
            <input
              id="vs-retention"
              type="number"
              min={1}
              max={3650}
              required
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
            <p className="mt-1 text-xs text-slate-600">
              Customer PII, private links, and receipts are anonymized {venue.retentionDays} days
              after session end.
            </p>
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

        <div>
          <label htmlFor="vs-payment-instructions" className="block text-sm font-bold text-[#001F49]">
            Payment instructions (shown on booking status page before receipt upload)
          </label>
          <textarea
            id="vs-payment-instructions"
            rows={4}
            required
            minLength={10}
            maxLength={1000}
            value={paymentInstructions}
            onChange={(e) => setPaymentInstructions(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#DCE3EC] p-3 text-sm"
          />
          <p className="mt-1 text-xs text-slate-600">
            Explain where players send GCash payment and reminding them to upload their screenshot.
          </p>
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

      {/* Customer Data Retention Job */}
      <section
        aria-label="Customer Data Retention Job"
        className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-base font-extrabold text-[#001F49]">
            <ShieldCheck className="h-5 w-5 text-[#00766B]" aria-hidden="true" />
            <h2>Customer Data Retention Job</h2>
          </div>
          <span className="rounded-full bg-[#E6F7F5] px-3 py-1 text-xs font-bold text-[#005E55]">
            Active policy: {retention.retentionDays} day{retention.retentionDays === 1 ? "" : "s"} after
            session end
          </span>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          Automatically scrubs customer name, email, phone, notes, private access tokens, payment
          receipt screenshots, and email outbox payloads once a booking ended more than{" "}
          <strong>{retention.retentionDays} days</strong> ago (cutoff:{" "}
          <span className="font-semibold text-[#001F49]">
            {formatClientVenueDateTime(retention.cutoffIso, venue.timezone)} ({venue.timezone})
          </span>
          ), while preserving anonymized booking schedules and statuses for KPIs and audit trails.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-3.5">
            <p className="text-xs font-semibold text-slate-600">Eligible past bookings due now</p>
            <p className="mt-1 text-xl font-extrabold text-[#001F49]">
              {retention.eligibleBookingsCount}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              {retention.eligibleReceiptsCount} receipt(s) • {retention.eligibleTokensCount} token(s)
            </p>
          </div>

          <div className="rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-3.5">
            <p className="text-xs font-semibold text-slate-600">Total anonymized bookings</p>
            <p className="mt-1 text-xl font-extrabold text-[#00766B]">
              {retention.totalAnonymizedCount}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">Historical KPIs &amp; audit intact</p>
          </div>

          <div className="rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-3.5">
            <p className="text-xs font-semibold text-slate-600">Latest logged retention sweep</p>
            {retention.lastRun ? (
              <>
                <p className="mt-1 text-sm font-bold text-[#001F49]">
                  {formatClientVenueDateTime(retention.lastRun.ranAtIso, venue.timezone)}
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  {retention.lastRun.triggerSource} • {retention.lastRun.bookingsAnonymized}{" "}
                  anonymized
                </p>
              </>
            ) : (
              <p className="mt-1 text-sm font-semibold text-slate-600">
                No logged purges yet (runs hourly in worker)
              </p>
            )}
          </div>
        </div>

        {retentionNotice && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-xl border border-[#00A99A] bg-[#E6F7F5] p-3 text-xs font-semibold text-[#005E55]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{retentionNotice}</span>
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={retentionBusy}
            onClick={() => void handleRunRetention(true)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-bold text-[#001F49] hover:bg-slate-50 disabled:opacity-60"
          >
            {retentionBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
            )}
            <span>Preview eligible records</span>
          </button>

          <button
            type="button"
            disabled={retentionBusy}
            onClick={() => void handleRunRetention(false)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#001F49] px-5 text-sm font-bold text-white hover:bg-[#001533] disabled:opacity-60"
          >
            {retentionBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Run retention sweep now</span>
          </button>
        </div>
      </section>

      {/* Payment QR Code Settings */}
      <section
        aria-label="Payment QR Code"
        className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-base font-extrabold text-[#001F49]">
            <QrCode className="h-5 w-5 text-[#00766B]" aria-hidden="true" />
            <h2>Payment QR Code</h2>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs font-bold ${
              venue.hasCustomPaymentQr
                ? "bg-[#E6F7F5] text-[#005E55]"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {venue.hasCustomPaymentQr
              ? "Custom uploaded QR active"
              : "Default venue GCash QR (/gcash-reference.jpeg)"}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-6 sm:grid-cols-12 sm:items-start">
          <div className="flex flex-col items-center rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-4 sm:col-span-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qrPreviewUrl || venue.paymentQrUrl || "/gcash-reference.jpeg"}
              alt="Venue payment QR code preview"
              className="max-h-56 w-full max-w-[200px] rounded-lg border border-[#DCE3EC] bg-white object-contain p-1"
            />
            {qrPreviewUrl && (
              <p className="mt-2 text-xs font-semibold text-[#005E55]">
                Previewing selected replacement image
              </p>
            )}
          </div>

          <form onSubmit={handleUploadQr} className="space-y-4 sm:col-span-8">
            <div>
              <label htmlFor="vs-payment-qr-file" className="block text-sm font-bold text-[#001F49]">
                Upload custom payment QR image (PNG, JPEG, or WEBP, max 4 MB)
              </label>
              <input
                ref={qrInputRef}
                id="vs-payment-qr-file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleQrFileChange}
                className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 py-2 text-sm text-slate-800 file:mr-3 file:rounded-md file:border-0 file:bg-[#001F49] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white"
              />
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={qrBusy || !qrFile}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
              >
                {qrBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                <span>Upload payment QR</span>
              </button>

              {venue.hasCustomPaymentQr && (
                <button
                  type="button"
                  disabled={qrBusy}
                  onClick={() => void handleResetQr()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-bold text-[#001F49] hover:bg-slate-50 disabled:opacity-60"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Reset to default GCash QR</span>
                </button>
              )}
            </div>
          </form>
        </div>
      </section>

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
        <pre
          tabIndex={0}
          className="mt-3 overflow-x-auto rounded-xl bg-[#001F49] p-4 text-xs text-slate-100"
        >
{`npm run admin:provision -- --email staff@venue.com --name "Staff Name" --password "StrongPassword123!"
npm run admin:reset-password -- --email staff@venue.com --password "NewStrongPassword123!"
npm run retention:run -- --dry-run
npm run retention:run`}
        </pre>
      </section>

      {/* Policy Version History */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <h2 className="text-lg font-extrabold text-[#001F49]">Policy Version History</h2>
        <div
          tabIndex={0}
          role="region"
          aria-label="Policy version history table"
          className="mt-3 overflow-x-auto"
        >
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
