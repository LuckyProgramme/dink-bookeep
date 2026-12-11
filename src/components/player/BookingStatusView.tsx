"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileImage,
  KeyRound,
  Loader2,
  MapPin,
  Maximize2,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import type { BookingStatus, PrivateBookingStatusView } from "@/lib/booking/types";
import {
  formatBookingRangesList,
  formatClientVenueDate,
  formatClientVenueDateTime,
  formatCountdownMs,
  formatPhpAmount,
  formatPhpHourlyRate,
  formatPricingLineSummary,
  formatTotalHoursLabel,
} from "@/lib/client/format";
import { compressReceiptImage } from "@/lib/client/image-compress";
import { ReceiptLightboxModal } from "@/components/shared/ReceiptLightboxModal";
import { StatusBadge } from "@/components/shared/StatusBadge";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_PRECOMPRESS_BYTES = 15 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function BookingProgressStepper({ status }: { status: BookingStatus }) {
  if (
    status !== "AWAITING_PAYMENT_PROOF" &&
    status !== "PENDING" &&
    status !== "CONFIRMED" &&
    status !== "COMPLETED"
  ) {
    return null;
  }

  const activeIdx = status === "AWAITING_PAYMENT_PROOF" ? 0 : status === "PENDING" ? 1 : 2;
  const steps = [
    { key: "receipt", label: "Upload payment receipt" },
    { key: "pending", label: "Pending approval" },
    { key: "confirmed", label: "Confirmed" },
  ];

  return (
    <ol
      aria-label="Booking progress"
      className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-3"
    >
      {steps.map((step, idx) => {
        const isDone = idx < activeIdx || (activeIdx === 2 && idx === 2);
        const isCurrent = idx === activeIdx && idx !== 2;
        return (
          <li key={step.key} className="flex flex-col items-center text-center">
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-extrabold ${
                isDone
                  ? "bg-[#00766B] text-white"
                  : isCurrent
                    ? "bg-[#001F49] text-white ring-4 ring-[#001F49]/15"
                    : "border border-[#DCE3EC] bg-white text-slate-600"
              }`}
              aria-current={isCurrent || (activeIdx === 2 && idx === 2) ? "step" : undefined}
            >
              {isDone ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
            </span>
            <span
              className={`mt-1.5 text-[11px] leading-tight font-semibold sm:text-xs ${
                isCurrent || isDone ? "text-[#001F49]" : "text-slate-600"
              }`}
            >
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState("");
  const [replaceMode, setReplaceMode] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadFeedback, setUploadFeedback] = useState<string | null>(null);

  const [cancelNote, setCancelNote] = useState("");
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [manualTokenInput, setManualTokenInput] = useState("");
  const [tokenLookupError, setTokenLookupError] = useState<string | null>(null);
  const [exchangingToken, setExchangingToken] = useState(false);
  const [receiptLightboxOpen, setReceiptLightboxOpen] = useState(false);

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

  useEffect(() => {
    if (!previewObjectUrl) return;
    return () => {
      URL.revokeObjectURL(previewObjectUrl);
    };
  }, [previewObjectUrl]);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/public/bookings/status", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { booking: PrivateBookingStatusView };
        setBooking(data.booking);
        setConfirmingCancel(false);
        setClockOffsetMs(new Date(data.booking.serverNowIso).getTime() - Date.now());
      } else if (res.status === 404) {
        setBooking(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      !booking ||
      (booking.status !== "AWAITING_PAYMENT_PROOF" && booking.status !== "PENDING") ||
      !booking.expiresAtIso
    ) {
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
    (booking?.status === "AWAITING_PAYMENT_PROOF" || booking?.status === "PENDING") &&
    booking.expiresAtIso
      ? remainingMs
      : null;

  const clearSelectedFile = () => {
    setSelectedFile(null);
    setPreviewObjectUrl(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    setUploadFeedback(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      clearSelectedFile();
      return;
    }
    if (file.size === 0) {
      setUploadError("The selected file is empty. Please choose a valid screenshot.");
      clearSelectedFile();
      return;
    }
    if (file.size > MAX_PRECOMPRESS_BYTES) {
      setUploadError("Receipt image is too large to process (max 15 MB before compression).");
      clearSelectedFile();
      return;
    }
    setSelectedFile(file);
    setPreviewObjectUrl(file.type.startsWith("image/") ? URL.createObjectURL(file) : null);
  };

  const handleUploadReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    setUploadFeedback(null);

    if (!selectedFile) {
      setUploadError("Please choose a payment receipt image (PNG, JPEG, or WEBP).");
      return;
    }

    setUploadingReceipt(true);
    try {
      const fileToUpload = await compressReceiptImage(selectedFile);
      if (fileToUpload.size > MAX_UPLOAD_BYTES) {
        setUploadError("Receipt image must be 4 MB or smaller.");
        return;
      }

      const formData = new FormData();
      formData.append("file", fileToUpload);
      if (paymentReference.trim()) {
        formData.append("paymentReference", paymentReference.trim());
      }

      const res = await fetch("/api/public/bookings/receipt", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setUploadError(
          data?.error?.message ?? "Could not upload payment receipt. Please verify the image and try again.",
        );
        return;
      }

      const updated = data.booking as PrivateBookingStatusView;
      setBooking(updated);
      setClockOffsetMs(new Date(updated.serverNowIso).getTime() - Date.now());
      clearSelectedFile();
      setPaymentReference("");
      setReplaceMode(false);
      setUploadFeedback(
        "Payment receipt uploaded! Your booking is now Pending approval while venue staff verify payment.",
      );
    } catch {
      setUploadError("Network error while uploading receipt. Please try again.");
    } finally {
      setUploadingReceipt(false);
    }
  };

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
        setActionError(data?.error?.message ?? "Could not cancel reservation.");
        return;
      }
      const updated = data.booking as PrivateBookingStatusView;
      setBooking(updated);
      setConfirmingCancel(false);
      setCancelNote("");
      if (data.cancelledImmediately || updated.status === "CANCELLED") {
        setCancelFeedback(
          "Your reservation has been cancelled and the court slots have been released immediately.",
        );
      } else {
        setCancelFeedback(
          "Cancellation requested — awaits admin action. Your court slot remains held until staff process the cancellation or a temporary hold expires.",
        );
      }
    } catch {
      setActionError("Network error while cancelling reservation. Please try again.");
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
              href="/book"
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
    booking.status === "AWAITING_PAYMENT_PROOF"
      ? "Complete payment & upload receipt"
      : booking.status === "PENDING"
        ? "Receipt received — pending approval"
        : booking.status === "CONFIRMED"
          ? "Booking confirmed"
          : booking.status === "DECLINED"
            ? "Request declined"
            : booking.status === "EXPIRED"
              ? "Temporary hold expired"
              : booking.status === "CANCELLED"
                ? "Booking cancelled"
                : booking.status === "COMPLETED"
                  ? "Session completed"
                  : "Marked as no-show";

  const qrImageSrc = booking.paymentQrUrl || "/gcash-reference.jpeg";
  const showUploadSection =
    booking.canUploadReceipt &&
    (booking.status === "AWAITING_PAYMENT_PROOF" || replaceMode);

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <div className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm sm:p-8">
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

        <BookingProgressStepper status={booking.status} />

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
          <div className="flex items-start gap-2 text-slate-700">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#00766B]" aria-hidden="true" />
            <div className="space-y-0.5">
              {formatBookingRangesList(booking.ranges, booking.timezone).map((rangeLabel) => (
                <div key={rangeLabel}>{rangeLabel}</div>
              ))}
              <div className="text-xs font-semibold text-slate-600">
                {formatTotalHoursLabel(booking.totalHours)}
              </div>
            </div>
          </div>
          <div className="pt-1 text-xs font-medium text-slate-600">
            Venue timezone: <span className="font-semibold text-[#001F49]">{booking.timezone}</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE3EC] pt-2.5 text-sm">
            <span className="text-xs font-medium text-slate-600">
              {formatPricingLineSummary(
                booking.hourlyRatePhp,
                booking.totalHours,
                booking.totalAmountPhp,
              )}
            </span>
            <span className="font-extrabold text-[#001F49]">
              Total: <span className="text-[#005E55]">{formatPhpAmount(booking.totalAmountPhp)}</span>
            </span>
          </div>
          {booking.privacyConsentAcceptedAtIso && (
            <p className="text-xs text-slate-600">
              Terms &amp; Privacy (RA 10173) accepted:{" "}
              <span className="font-semibold text-[#001F49]">
                {formatClientVenueDateTime(booking.privacyConsentAcceptedAtIso, booking.timezone)}
              </span>
              {booking.privacyConsentVersion ? ` (${booking.privacyConsentVersion})` : ""}
            </p>
          )}
        </div>

        {/* Awaiting Receipt Countdown Callout */}
        {booking.status === "AWAITING_PAYMENT_PROOF" && booking.expiresAtIso && (
          <div className="mt-4 rounded-xl border border-indigo-300 bg-indigo-50 p-4 text-sm text-indigo-950">
            <p className="font-bold">
              Upload your GCash payment receipt to move into Pending approval.
            </p>
            <p className="mt-1">
              Temporary hold expires:{" "}
              <span className="font-semibold">
                {formatClientVenueDateTime(booking.expiresAtIso, booking.timezone)} ({booking.timezone})
              </span>
            </p>
            {effectiveRemainingMs !== null && (
              <p className="mt-1 text-xs font-semibold text-indigo-900">
                Time remaining before court hold releases: {formatCountdownMs(effectiveRemainingMs)}
              </p>
            )}
          </div>
        )}

        {/* Pending Approval Callout */}
        {booking.status === "PENDING" && !booking.expiresAtIso && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-bold">Your booking is now Pending approval.</p>
            <p className="mt-1">
              Your payment receipt has been received and auto-expiry is paused while venue staff
              verify your payment and confirm your reservation.
            </p>
          </div>
        )}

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
              No receipt was uploaded before the hold deadline, so the court interval was released.
              Please submit a new request from the live availability page.
            </p>
          </div>
        )}

        {/* Cancelled Callout */}
        {booking.status === "CANCELLED" && (
          <div className="mt-4 rounded-xl border border-slate-300 bg-slate-100 p-4 text-sm text-slate-800">
            <p className="font-bold text-[#001F49]">This reservation has been cancelled.</p>
            <p className="mt-1">
              Your court slots have been released and are available for other players to book. You
              can submit a new booking anytime from the live availability page.
            </p>
          </div>
        )}

        {/* Decision Reason / Re-upload Request Callout */}
        {booking.decisionReason && (
          <div
            className={`mt-4 rounded-xl border p-4 text-sm ${
              booking.status === "AWAITING_PAYMENT_PROOF"
                ? "border-amber-300 bg-amber-50 text-amber-950"
                : "border-[#DCE3EC] bg-slate-50 text-slate-800"
            }`}
          >
            <p className="font-bold text-[#001F49]">
              {booking.status === "AWAITING_PAYMENT_PROOF"
                ? "Staff requested a new payment receipt"
                : booking.status === "CANCELLED" &&
                    booking.decisionReason.startsWith("Cancelled by guest")
                  ? "Cancellation note"
                  : "Staff note"}
            </p>
            <p className="mt-1">{booking.decisionReason}</p>
          </div>
        )}

        {uploadFeedback && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-[#00A99A]/40 bg-[#E6F7F5] p-4 text-sm font-semibold text-[#005E55]"
          >
            {uploadFeedback}
          </div>
        )}

        {/* Uploaded Receipt Preview (shown when a receipt is on file) */}
        {booking.currentReceipt && (
          <section
            aria-label="Uploaded payment receipt"
            className="mt-5 rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileImage className="h-4 w-4 text-[#00766B]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[#001F49]">
                  {booking.status === "AWAITING_PAYMENT_PROOF"
                    ? "Previous receipt on file (new upload requested)"
                    : "Uploaded payment receipt"}
                </h2>
              </div>
              {booking.receiptHistoryCount > 1 && (
                <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-800">
                  Attempt {booking.receiptHistoryCount}
                </span>
              )}
            </div>

            <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
              <button
                type="button"
                onClick={() => setReceiptLightboxOpen(true)}
                aria-label={`Inspect payment receipt for ${booking.reference}`}
                className="block shrink-0 cursor-zoom-in overflow-hidden rounded-xl border border-[#DCE3EC] bg-white p-1.5 transition hover:border-[#00766B]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/public/bookings/receipt?receiptId=${encodeURIComponent(booking.currentReceipt.id)}`}
                  alt={`Payment receipt screenshot for ${booking.reference}`}
                  className="h-36 w-full max-w-[200px] rounded-lg object-contain sm:w-36"
                />
              </button>

              <div className="min-w-0 flex-1 space-y-1.5 text-xs text-slate-700">
                <p className="truncate font-semibold text-[#001F49]">
                  {booking.currentReceipt.originalFilename}
                </p>
                <p>
                  Uploaded:{" "}
                  <span className="font-medium">
                    {formatClientVenueDateTime(booking.currentReceipt.uploadedAtIso, booking.timezone)}{" "}
                    ({booking.timezone})
                  </span>
                </p>
                <p>Size: {formatBytes(booking.currentReceipt.sizeBytes)}</p>
                {booking.currentReceipt.paymentReference && (
                  <p>
                    Payment ref / note:{" "}
                    <span className="font-semibold text-[#001F49]">
                      {booking.currentReceipt.paymentReference}
                    </span>
                  </p>
                )}

                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setReceiptLightboxOpen(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#DCE3EC] bg-white px-3 text-xs font-semibold text-[#001F49] hover:bg-slate-100"
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open full receipt</span>
                  </button>

                  {booking.canUploadReceipt && booking.status === "PENDING" && !replaceMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplaceMode(true);
                        setUploadError(null);
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#00766B] bg-white px-3 text-xs font-bold text-[#005E55] hover:bg-[#E6F7F5]"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Replace receipt screenshot</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Payment Instructions + GCash QR + Receipt Upload Form */}
        {showUploadSection && (
          <section
            aria-label="Payment instructions and receipt upload"
            className="mt-5 rounded-2xl border-2 border-[#001F49]/15 bg-[#F8FAFC] p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-[#001F49]">
                {booking.status === "PENDING"
                  ? "Replace payment receipt screenshot"
                  : "Pay via GCash & upload receipt"}
              </h2>
              {booking.status === "PENDING" && replaceMode && (
                <button
                  type="button"
                  onClick={() => {
                    setReplaceMode(false);
                    clearSelectedFile();
                    setUploadError(null);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#DCE3EC] bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel replacement</span>
                </button>
              )}
            </div>

            {/* Amount Due Callout */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00766B]/35 bg-[#E6F7F5] px-4 py-3 text-sm">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wide text-[#005E55]">
                  Amount to pay via GCash
                </p>
                <p className="text-xs text-slate-700">
                  {formatPhpHourlyRate(booking.hourlyRatePhp)} × {booking.totalHours}{" "}
                  {booking.totalHours === 1 ? "hr" : "hrs"}
                </p>
              </div>
              <span className="text-xl font-extrabold text-[#001F49]">
                {formatPhpAmount(booking.totalAmountPhp)}
              </span>
            </div>

            {/* GCash QR & Venue Instructions */}
            <div className="mt-4 grid gap-4 sm:grid-cols-5 sm:items-start">
              <div className="flex flex-col items-center rounded-xl border border-[#DCE3EC] bg-white p-3 sm:col-span-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrImageSrc}
                  alt="BookNPickle GCash payment QR code"
                  className="h-auto max-h-60 w-full max-w-[200px] rounded-lg object-contain"
                />
                <a
                  href={qrImageSrc}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex min-h-[36px] items-center gap-1 text-xs font-bold text-[#005E55] hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open / save full QR</span>
                </a>
              </div>

              <div className="rounded-xl border border-[#DCE3EC] bg-white p-3.5 text-sm text-slate-700 sm:col-span-3">
                <p className="text-xs font-extrabold uppercase tracking-wide text-[#001F49]">
                  Payment instructions
                </p>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-800">
                  {booking.paymentInstructions}
                </p>
              </div>
            </div>

            {/* Receipt Upload Form */}
            <form onSubmit={handleUploadReceipt} className="mt-5 space-y-4 border-t border-[#DCE3EC] pt-4">
              <div>
                <label
                  htmlFor="dv-receipt-file"
                  className="block text-sm font-bold text-[#001F49]"
                >
                  Receipt screenshot (PNG, JPEG, or WEBP; auto-optimized, max 4 MB uploaded)
                </label>
                <input
                  ref={fileInputRef}
                  id="dv-receipt-file"
                  name="receipt"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3 py-2 text-sm text-slate-800 file:mr-3 file:rounded-md file:border-0 file:bg-[#001F49] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white hover:file:bg-[#001F49]/90"
                />
              </div>

              {selectedFile && (
                <div className="flex items-start gap-3 rounded-xl border border-[#DCE3EC] bg-white p-3">
                  {previewObjectUrl && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={previewObjectUrl}
                      alt="Selected payment receipt preview"
                      className="h-20 w-20 shrink-0 rounded-lg border border-slate-200 object-contain"
                    />
                  )}
                  <div className="min-w-0 flex-1 text-xs text-slate-700">
                    <p className="truncate font-bold text-[#001F49]">{selectedFile.name}</p>
                    <p className="mt-0.5">{formatBytes(selectedFile.size)}</p>
                    <button
                      type="button"
                      onClick={clearSelectedFile}
                      className="mt-2 inline-flex min-h-[32px] items-center gap-1 rounded-md border border-slate-300 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                      <span>Remove file</span>
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="dv-payment-ref"
                  className="block text-xs font-bold text-[#001F49]"
                >
                  Payment reference / GCash note (optional)
                </label>
                <input
                  id="dv-payment-ref"
                  type="text"
                  maxLength={120}
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="e.g. GCash Ref # 9012 3456 7890"
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] bg-white px-3.5 text-sm text-[#0F172A] placeholder:text-slate-400"
                />
              </div>

              {uploadError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
                  <span>{uploadError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={uploadingReceipt}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white shadow-sm hover:bg-[#005E55] disabled:opacity-60"
              >
                {uploadingReceipt ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {uploadingReceipt
                    ? "Uploading receipt..."
                    : booking.status === "PENDING"
                      ? "Upload replacement receipt"
                      : "Submit payment receipt"}
                </span>
              </button>
            </form>
          </section>
        )}

        {/* Cancellation Requested Notice (FR05) */}
        {booking.cancellationRequestedAtIso &&
          (booking.status === "AWAITING_PAYMENT_PROOF" ||
            booking.status === "PENDING" ||
            booking.status === "CONFIRMED") && (
            <div
              role="status"
              className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <p className="font-bold">Cancellation requested — awaits admin action</p>
              <p className="mt-1">
                Requested on{" "}
                {formatClientVenueDateTime(booking.cancellationRequestedAtIso, booking.timezone)} (
                {booking.timezone}). Your court reservation remains active until staff complete the
                cancellation or a temporary hold expires.
              </p>
              {booking.cancellationRequestNote && (
                <p className="mt-1 text-xs text-amber-900">Note: {booking.cancellationRequestNote}</p>
              )}
            </div>
          )}

        {cancelFeedback && !booking.cancellationRequestedAtIso && (
          <div
            role="status"
            className={`mt-4 rounded-xl border p-4 text-sm font-semibold ${
              booking.status === "CANCELLED"
                ? "border-[#00A99A]/40 bg-[#E6F7F5] text-[#005E55]"
                : "border-amber-300 bg-amber-50 text-amber-950"
            }`}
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

        {/* Instant Unpaid Cancellation (Zero Receipts Uploaded) */}
        {booking.canCancelImmediately && (
          <form
            onSubmit={handleRequestCancellation}
            className="mt-6 space-y-3 border-t border-[#DCE3EC] pt-5"
          >
            <div>
              <h2 className="text-sm font-bold text-[#001F49]">Need to cancel?</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                No payment receipt has been uploaded yet. Cancelling now releases your court slots
                immediately.
              </p>
            </div>
            <div>
              <label htmlFor="dv-cancel-note" className="block text-xs font-medium text-slate-600">
                Optional reason for cancelling
              </label>
              <input
                id="dv-cancel-note"
                type="text"
                maxLength={300}
                disabled={cancelling}
                value={cancelNote}
                onChange={(e) => setCancelNote(e.target.value)}
                placeholder="Reason for cancelling (optional)"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm disabled:opacity-60"
              />
            </div>

            {!confirmingCancel ? (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => {
                  setActionError(null);
                  setConfirmingCancel(true);
                }}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 text-sm font-bold text-rose-900 hover:bg-rose-100 disabled:opacity-60"
              >
                Cancel reservation
              </button>
            ) : (
              <div
                role="alertdialog"
                aria-label="Confirm reservation cancellation"
                className="space-y-3 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-950"
              >
                <p className="font-bold">
                  Are you sure you want to cancel this reservation?
                </p>
                <p className="text-xs text-rose-900">
                  Your court slots will be released immediately and this hold cannot be restored.
                </p>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => setConfirmingCancel(false)}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#DCE3EC] bg-white px-4 text-xs font-bold text-[#001F49] hover:bg-slate-50 disabled:opacity-60"
                  >
                    Keep reservation
                  </button>
                  <button
                    type="submit"
                    disabled={cancelling}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-rose-700 px-4 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-60"
                  >
                    {cancelling && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    <span>{cancelling ? "Cancelling..." : "Yes, cancel now"}</span>
                  </button>
                </div>
              </div>
            )}
          </form>
        )}

        {/* Request Cancellation Action (Confirmed booking without receipt) */}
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
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 text-sm font-bold text-rose-900 hover:bg-rose-100 disabled:opacity-60"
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
            href="/book"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55]"
          >
            Book another court
          </Link>
        </div>
      </div>

      <ReceiptLightboxModal
        receipt={
          receiptLightboxOpen && booking.currentReceipt
            ? {
                imageUrl: `/api/public/bookings/receipt?receiptId=${encodeURIComponent(booking.currentReceipt.id)}`,
                alt: `Payment receipt screenshot for ${booking.reference}`,
                filename: booking.currentReceipt.originalFilename,
                uploadedAtLabel: formatClientVenueDateTime(
                  booking.currentReceipt.uploadedAtIso,
                  booking.timezone,
                ),
                sizeLabel: formatBytes(booking.currentReceipt.sizeBytes),
                paymentReference: booking.currentReceipt.paymentReference,
              }
            : null
        }
        onClose={() => setReceiptLightboxOpen(false)}
      />
    </main>
  );
}
