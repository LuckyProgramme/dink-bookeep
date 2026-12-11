"use client";

import { useEffect } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Receipt,
  User,
  X,
} from "lucide-react";
import {
  formatPhpAmount,
  formatPhpHourlyRate,
  formatTotalHoursLabel,
} from "@/lib/client/format";

interface CheckoutPreviewModalProps {
  open: boolean;
  courtName: string;
  surfaceLabel: string;
  dateLabel: string;
  formattedRanges: string[];
  timezone: string;
  totalHours: number;
  hourlyRatePhp: number;
  totalAmountPhp: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  holdDurationMinutes: number;
  approvalServiceHoursNote: string;
  submitting: boolean;
  error: string | null;
  onEdit: () => void;
  onConfirm: () => void;
}

export function CheckoutPreviewModal({
  open,
  courtName,
  surfaceLabel,
  dateLabel,
  formattedRanges,
  timezone,
  totalHours,
  hourlyRatePhp,
  totalAmountPhp,
  customerName,
  customerEmail,
  customerPhone,
  holdDurationMinutes,
  approvalServiceHoursNote,
  submitting,
  error,
  onEdit,
  onConfirm,
}: CheckoutPreviewModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        onEdit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onEdit]);

  if (!open) {
    return null;
  }

  const totalFormatted = formatPhpAmount(totalAmountPhp);
  const hourUnit = totalHours === 1 ? "hour" : "hours";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dv-checkout-preview-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onEdit();
        }
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#DCE3EC] bg-[#001F49] px-5 py-4 text-white">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#7FE3D9]">
              Checkout preview
            </p>
            <h2 id="dv-checkout-preview-title" className="text-lg font-extrabold">
              Review your booking &amp; total
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onEdit}
            aria-label="Close checkout preview"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 text-white hover:bg-white/10 disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Court & Schedule */}
          <div className="space-y-2 rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-4 text-sm">
            <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
              Court &amp; schedule
            </p>
            <div className="flex items-center gap-2 font-bold text-[#001F49]">
              <MapPin className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
              <span>
                {courtName} • {surfaceLabel}
              </span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <Calendar className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
              <span>{dateLabel}</span>
            </div>
            <div className="flex items-start gap-2 text-slate-700">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
              <div>
                <ul className="space-y-0.5 font-semibold text-[#001F49]">
                  {formattedRanges.map((rangeLabel) => (
                    <li key={rangeLabel}>
                      {rangeLabel} ({timezone})
                    </li>
                  ))}
                </ul>
                <p className="mt-0.5 text-xs font-medium text-slate-600">
                  {formatTotalHoursLabel(totalHours)}
                </p>
              </div>
            </div>
          </div>

          {/* Pricing Breakdown */}
          <div className="rounded-xl border-2 border-[#00766B]/30 bg-[#E6F7F5]/45 p-4 text-sm">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-[#005E55]">
              <Receipt className="h-4 w-4" aria-hidden="true" />
              <span>Checkout breakdown</span>
            </div>
            <dl className="mt-3 space-y-2 text-sm text-slate-700">
              <div className="flex items-center justify-between gap-3">
                <dt>Court hourly rate</dt>
                <dd className="font-semibold text-[#001F49]">{formatPhpHourlyRate(hourlyRatePhp)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt>Duration</dt>
                <dd className="font-semibold text-[#001F49]">
                  × {totalHours} {hourUnit}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-[#00766B]/25 pt-2.5 text-base font-extrabold text-[#001F49]">
                <dt>Checkout total (all-in)</dt>
                <dd className="text-lg text-[#005E55]">{totalFormatted}</dd>
              </div>
            </dl>
          </div>

          {/* Contact Summary */}
          <div className="space-y-1.5 rounded-xl border border-[#DCE3EC] bg-white p-4 text-sm">
            <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
              Player contact details
            </p>
            <p className="flex items-center gap-2 font-semibold text-[#001F49]">
              <User className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
              <span>{customerName}</span>
            </p>
            <p className="flex items-center gap-2 break-all text-slate-700">
              <Mail className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
              <span>{customerEmail}</span>
            </p>
            <p className="flex items-center gap-2 text-slate-700">
              <Phone className="h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
              <span>{customerPhone}</span>
            </p>
          </div>

          {/* Hold & GCash Notice */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
            <p className="font-bold">Next step: pay {totalFormatted} via GCash &amp; upload receipt</p>
            <p className="mt-1 leading-relaxed text-amber-900">
              Confirming places a {holdDurationMinutes}-minute temporary hold (capped at start time).
              On the next page, send exactly <strong>{totalFormatted}</strong> via GCash and upload
              your receipt screenshot for staff approval. {approvalServiceHoursNote}
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col-reverse gap-2 border-t border-[#DCE3EC] bg-[#F8FAFC] px-5 py-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={submitting}
            onClick={onEdit}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-bold text-[#001F49] hover:bg-slate-50 disabled:opacity-50"
          >
            Edit booking
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onConfirm}
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white shadow-sm hover:bg-[#005E55] disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {submitting ? "Placing hold..." : `Confirm & place hold (${totalFormatted})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
