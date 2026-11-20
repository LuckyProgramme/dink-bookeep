"use client";

import { DateTime } from "luxon";
import { useState } from "react";
import { AlertCircle, Loader2, X } from "lucide-react";
import { adminFetch } from "@/lib/client/admin-api";

interface ManualBookingModalProps {
  defaultDate: string;
  timezone: string;
  slotIntervalMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  courts: Array<{ id: string; name: string; isActive: boolean }>;
  onClose: () => void;
  onCreated: () => void;
}

export function ManualBookingModal({
  defaultDate,
  timezone,
  slotIntervalMinutes,
  minDurationMinutes,
  maxDurationMinutes,
  courts,
  onClose,
  onCreated,
}: ManualBookingModalProps) {
  const activeCourts = courts.filter((c) => c.isActive);
  const [courtId, setCourtId] = useState(activeCourts[0]?.id ?? "");
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("10:00");
  const [durationMinutes, setDurationMinutes] = useState(minDurationMinutes);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const durationOptions: number[] = [];
  for (let d = minDurationMinutes; d <= maxDurationMinutes; d += slotIntervalMinutes) {
    durationOptions.push(d);
  }
  const timeOptions: string[] = [];
  for (let h = 6; h <= 21; h++) {
    timeOptions.push(`${String(h).padStart(2, "0")}:00`);
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const dt = DateTime.fromISO(`${date}T${time}:00`, { zone: timezone });
    if (!dt.isValid) {
      setError("Enter a valid date and time.");
      return;
    }

    setSubmitting(true);
    try {
      await adminFetch("/api/admin/bookings", {
        method: "POST",
        body: JSON.stringify({
          courtId,
          startsAt: dt.toUTC().toISO(),
          durationMinutes,
          customerName: customerName.trim(),
          customerEmail: customerEmail.trim(),
          customerPhone: customerPhone.trim(),
        }),
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create manual booking.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add manual confirmed booking"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#DCE3EC] bg-[#001F49] px-5 py-4 text-white">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#7FE3D9]">
              Walk-in or phone booking
            </p>
            <h2 className="text-lg font-extrabold">Add manual booking</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close manual booking dialog"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="mb-court" className="block text-sm font-semibold text-[#001F49]">
                Court
              </label>
              <select
                id="mb-court"
                value={courtId}
                onChange={(e) => setCourtId(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              >
                {activeCourts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="mb-date" className="block text-sm font-semibold text-[#001F49]">
                Date ({timezone})
              </label>
              <input
                id="mb-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="mb-time" className="block text-sm font-semibold text-[#001F49]">
                Start time
              </label>
              <select
                id="mb-time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              >
                {timeOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="mb-duration" className="block text-sm font-semibold text-[#001F49]">
                Duration
              </label>
              <select
                id="mb-duration"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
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
            <label htmlFor="mb-name" className="block text-sm font-semibold text-[#001F49]">
              Player full name
            </label>
            <input
              id="mb-name"
              type="text"
              required
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g. Marco Santos"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="mb-email" className="block text-sm font-semibold text-[#001F49]">
                Email address
              </label>
              <input
                id="mb-email"
                type="email"
                required
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                placeholder="player@example.com"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="mb-phone" className="block text-sm font-semibold text-[#001F49]">
                Mobile number
              </label>
              <input
                id="mb-phone"
                type="tel"
                required
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="+639171234567"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>
          </div>

          <p className="text-xs text-slate-600">
            Saves immediately as <strong>Confirmed</strong> after database overlap and operating-hours validation.
          </p>

          <div className="flex justify-end gap-2 border-t border-[#DCE3EC] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-[#DCE3EC] px-4 text-sm font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || activeCourts.length === 0}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Confirm &amp; add booking</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
