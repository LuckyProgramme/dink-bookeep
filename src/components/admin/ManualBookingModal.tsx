"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Loader2, X } from "lucide-react";
import type { PublicAvailabilityResponse } from "@/lib/booking/types";
import { mergeSlotStartsIntoRanges } from "@/lib/booking/slots";
import { adminFetch } from "@/lib/client/admin-api";
import {
  calculateBookingPricing,
  formatBookingRangesList,
  formatPhpAmount,
  formatPhpHourlyRate,
  formatPricingLineSummary,
  formatTotalHoursLabel,
} from "@/lib/client/format";

interface ManualBookingModalProps {
  defaultDate: string;
  timezone: string;
  courts: Array<{ id: string; name: string; hourlyRatePhp: number; isActive: boolean }>;
  onClose: () => void;
  onCreated: () => void;
}

export function ManualBookingModal({
  defaultDate,
  timezone,
  courts,
  onClose,
  onCreated,
}: ManualBookingModalProps) {
  const activeCourts = courts.filter((c) => c.isActive);
  const [courtId, setCourtId] = useState(activeCourts[0]?.id ?? "");
  const [date, setDate] = useState(defaultDate);
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);
  const [availability, setAvailability] = useState<PublicAvailabilityResponse | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!date) return;
    let cancelled = false;
    async function loadSlots() {
      setLoadingSlots(true);
      try {
        const res = await fetch(`/api/public/availability?date=${encodeURIComponent(date)}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Failed to load slots");
        const avail = (await res.json()) as PublicAvailabilityResponse;
        if (!cancelled) setAvailability(avail);
      } catch {
        if (!cancelled) setAvailability(null);
      } finally {
        if (!cancelled) setLoadingSlots(false);
      }
    }
    void loadSlots();
    return () => {
      cancelled = true;
    };
  }, [date]);

  const courtSlots = useMemo(() => {
    if (!availability) return [];
    const court = availability.courts.find((c) => c.court.id === courtId);
    if (!court) return [];
    const nowMs = new Date(availability.serverNowIso).getTime();
    return court.slots.map((slot) => ({
      ...slot,
      adminSelectable:
        slot.available ||
        (slot.reasonCode === "NOTICE_PERIOD" && new Date(slot.endIso).getTime() > nowMs),
    }));
  }, [availability, courtId]);

  const summaryRanges = useMemo(() => {
    const slotMap = new Map(courtSlots.map((s) => [s.slotLocal, s.startIso]));
    const startIsos = selectedSlots
      .map((local) => slotMap.get(local))
      .filter((iso): iso is string => Boolean(iso));
    if (startIsos.length === 0) return [];
    return formatBookingRangesList(mergeSlotStartsIntoRanges(startIsos), timezone);
  }, [courtSlots, selectedSlots, timezone]);

  const selectedCourt = activeCourts.find((c) => c.id === courtId) ?? null;
  const pricingPreview = selectedCourt
    ? calculateBookingPricing(selectedCourt.hourlyRatePhp, selectedSlots.length)
    : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (selectedSlots.length === 0) {
      setError("Select at least one time slot.");
      return;
    }

    setSubmitting(true);
    try {
      await adminFetch("/api/admin/bookings", {
        method: "POST",
        body: JSON.stringify({
          courtId,
          slots: selectedSlots,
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
                onChange={(e) => {
                  setCourtId(e.target.value);
                  setSelectedSlots([]);
                }}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              >
                {activeCourts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {formatPhpHourlyRate(c.hourlyRatePhp)}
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
                onChange={(e) => {
                  setDate(e.target.value);
                  setSelectedSlots([]);
                }}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <p className="block text-sm font-semibold text-[#001F49]">
              Available time slots
            </p>
            {loadingSlots ? (
              <div className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00766B]" />
                <span>Loading time slots…</span>
              </div>
            ) : courtSlots.length === 0 ? (
              <p className="mt-1 text-xs text-slate-600">
                No operating hours available on this date.
              </p>
            ) : (
              <div
                className="mt-1.5 grid grid-cols-3 gap-1.5 sm:grid-cols-4"
                role="group"
                aria-label="Manual booking time slots"
              >
                {courtSlots.map((slot) => {
                  const isChosen = selectedSlots.includes(slot.slotLocal);
                  return (
                    <button
                      key={slot.slotLocal}
                      type="button"
                      disabled={!slot.adminSelectable}
                      aria-pressed={isChosen}
                      onClick={() => {
                        setSelectedSlots((prev) =>
                          prev.includes(slot.slotLocal)
                            ? prev.filter((s) => s !== slot.slotLocal)
                            : [...prev, slot.slotLocal].sort(),
                        );
                      }}
                      className={`min-h-[40px] rounded-lg border px-2 text-xs font-semibold ${
                        isChosen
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
              {summaryRanges.length > 0
                ? `${summaryRanges.join(", ")} • ${formatTotalHoursLabel(selectedSlots.length)}`
                : "Select at least one time slot"}
            </p>
            {pricingPreview && selectedSlots.length > 0 && (
              <div className="mt-2 flex items-center justify-between rounded-lg border border-[#00766B]/30 bg-[#E6F7F5]/50 px-3 py-2 text-xs">
                <span className="font-semibold text-slate-700">
                  {formatPricingLineSummary(
                    pricingPreview.hourlyRatePhp,
                    pricingPreview.hours,
                    pricingPreview.totalAmountPhp,
                  )}
                </span>
                <span className="text-sm font-extrabold text-[#005E55]">
                  {formatPhpAmount(pricingPreview.totalAmountPhp)}
                </span>
              </div>
            )}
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
              disabled={submitting || activeCourts.length === 0 || selectedSlots.length === 0}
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
