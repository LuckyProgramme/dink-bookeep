import { formatVenueDate, formatVenueDateTime } from "@/lib/time";
import { formatPhpAmount, formatPricingLineSummary } from "@/lib/booking/pricing";
import {
  formatBookingRangesList,
  formatTotalHoursLabel,
  mergeSlotStartsIntoRanges,
} from "@/lib/booking/slots";
import type { BookingCurrency, NotificationEventType } from "@/lib/booking/types";

export interface EmailTemplatePayload {
  reference: string;
  courtName: string;
  venueName: string;
  timezone: string;
  startsAtIso: string;
  endsAtIso: string;
  slotStartsIso?: string[];
  expiresAtIso?: string | null;
  reason?: string | null;
  customerName: string;
  cancellationNote?: string | null;
  paymentInstructions?: string | null;
  paymentReference?: string | null;
  currency?: BookingCurrency;
  hourlyRatePhp?: number;
  totalAmountPhp?: number;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildNotificationSubject(
  eventType: NotificationEventType,
  reference: string,
): string {
  switch (eventType) {
    case "BOOKING_SUBMITTED":
      return `[${reference}] Action required — Upload your payment receipt`;
    case "RECEIPT_UPLOADED":
      return `[${reference}] Payment receipt received — Pending approval`;
    case "RECEIPT_UPLOADED_ADMIN":
      return `[${reference}] Payment receipt uploaded — Ready for admin review`;
    case "RECEIPT_REUPLOAD_REQUESTED":
      return `[${reference}] New payment receipt requested`;
    case "BOOKING_CONFIRMED":
      return `[${reference}] Your court booking is confirmed`;
    case "BOOKING_DECLINED":
      return `[${reference}] Update on your court booking request`;
    case "BOOKING_CANCELLED":
      return `[${reference}] Court booking cancelled`;
    case "BOOKING_EXPIRED":
      return `[${reference}] Booking hold expired`;
    case "BOOKING_RESCHEDULED":
      return `[${reference}] Your court booking has been rescheduled`;
    case "CANCELLATION_REQUESTED":
      return `[${reference}] Player cancellation request awaiting admin action`;
  }
}

export function renderNotificationEmail(
  eventType: NotificationEventType,
  payload: EmailTemplatePayload,
  privateUrl?: string | null,
): RenderedEmail {
  const startsAt = new Date(payload.startsAtIso);
  const endsAt = new Date(payload.endsAtIso);
  const dateStr = formatVenueDate(startsAt, payload.timezone);
  const ranges =
    payload.slotStartsIso && payload.slotStartsIso.length > 0
      ? mergeSlotStartsIntoRanges(payload.slotStartsIso)
      : [{ startIso: payload.startsAtIso, endIso: payload.endsAtIso }];
  const formattedRanges = formatBookingRangesList(ranges, payload.timezone);
  const timeRange = formattedRanges.join(", ");
  const totalHours =
    payload.slotStartsIso && payload.slotStartsIso.length > 0
      ? payload.slotStartsIso.length
      : Math.max(1, Math.round((endsAt.getTime() - startsAt.getTime()) / 3_600_000));
  const totalHoursText = formatTotalHoursLabel(totalHours);
  const pricingSummaryText =
    typeof payload.totalAmountPhp === "number"
      ? typeof payload.hourlyRatePhp === "number"
        ? formatPricingLineSummary(payload.hourlyRatePhp, totalHours, payload.totalAmountPhp)
        : formatPhpAmount(payload.totalAmountPhp)
      : null;
  const totalAmountLabel =
    typeof payload.totalAmountPhp === "number" ? formatPhpAmount(payload.totalAmountPhp) : null;
  const expiryStr = payload.expiresAtIso
    ? formatVenueDateTime(new Date(payload.expiresAtIso), payload.timezone)
    : null;

  const subject = buildNotificationSubject(eventType, payload.reference);

  let headline = "";
  let intro = "";
  let extraText = "";

  switch (eventType) {
    case "BOOKING_SUBMITTED":
      headline = "Action required: upload payment receipt";
      intro = `Hi ${payload.customerName}, your selected court is temporarily held while you send payment and upload your receipt screenshot on your private booking status page.`;
      if (payload.paymentInstructions) {
        extraText = `Payment instructions: ${payload.paymentInstructions}`;
      }
      if (expiryStr) {
        extraText += `${extraText ? "\n" : ""}Upload deadline (hold expires): ${expiryStr} (${payload.timezone}).`;
      }
      break;
    case "RECEIPT_UPLOADED":
      headline = "Payment receipt received — Pending approval";
      intro = `Hi ${payload.customerName}, we received your payment receipt screenshot for ${payload.reference}. Your court slot remains held while venue staff review and confirm your booking.`;
      if (payload.paymentReference) {
        extraText = `Payment reference note: ${payload.paymentReference}`;
      }
      break;
    case "RECEIPT_UPLOADED_ADMIN":
      headline = "Payment receipt uploaded — Ready for review";
      intro = `Player ${payload.customerName} uploaded a payment receipt for booking ${payload.reference}. Sign in to the admin dashboard to verify the receipt and confirm or decline.`;
      if (payload.paymentReference) {
        extraText = `Payment reference note: ${payload.paymentReference}`;
      }
      break;
    case "RECEIPT_REUPLOAD_REQUESTED":
      headline = "Please upload a new payment receipt";
      intro = `Hi ${payload.customerName}, venue staff reviewed your submission for ${payload.reference} and requested a clearer or updated payment receipt screenshot.`;
      if (payload.reason) {
        extraText = `Staff note: ${payload.reason}`;
      }
      if (expiryStr) {
        extraText += `${extraText ? "\n" : ""}New upload deadline (hold expires): ${expiryStr} (${payload.timezone}).`;
      }
      break;
    case "BOOKING_CONFIRMED":
      headline = "Court booking confirmed";
      intro = `Hi ${payload.customerName}, great news — your reservation at ${payload.venueName} is confirmed.`;
      break;
    case "BOOKING_DECLINED":
      headline = "Booking request declined";
      intro = `Hi ${payload.customerName}, unfortunately your booking request could not be accommodated.`;
      if (payload.reason) {
        extraText = `Reason: ${payload.reason}`;
      }
      break;
    case "BOOKING_CANCELLED":
      headline = "Booking cancelled";
      intro = `Hi ${payload.customerName}, your booking ${payload.reference} has been cancelled and the court slot has been released.`;
      if (payload.reason) {
        extraText = `Reason: ${payload.reason}`;
      }
      break;
    case "BOOKING_EXPIRED":
      headline = "Booking hold expired";
      intro = `Hi ${payload.customerName}, the temporary hold for your booking expired before a receipt was uploaded or confirmed. Please check live availability to submit a new request.`;
      break;
    case "BOOKING_RESCHEDULED":
      headline = "Booking rescheduled";
      intro = `Hi ${payload.customerName}, venue staff updated your booking schedule. See the updated court and time below.`;
      if (payload.reason) {
        extraText = `Reason: ${payload.reason}`;
      }
      if (expiryStr) {
        extraText += `${extraText ? "\n" : ""}Hold expires: ${expiryStr} (${payload.timezone}).`;
      }
      break;
    case "CANCELLATION_REQUESTED":
      headline = "Cancellation request received";
      intro = `Player ${payload.customerName} requested cancellation for booking ${payload.reference}. The court allocation remains active until an admin cancels the booking.`;
      if (payload.cancellationNote) {
        extraText = `Player note: ${payload.cancellationNote}`;
      }
      break;
  }

  const lines = [
    `${payload.venueName} — ${headline}`,
    "",
    intro,
    "",
    `Reference: ${payload.reference}`,
    `Court: ${payload.courtName}`,
    `Date: ${dateStr}`,
    `Time: ${timeRange} (${payload.timezone})`,
    totalHoursText,
    ...(pricingSummaryText ? [`Amount due: ${pricingSummaryText}`] : []),
  ];

  if (extraText) {
    lines.push("", extraText);
  }
  const showPrivateButton =
    Boolean(privateUrl) &&
    eventType !== "CANCELLATION_REQUESTED" &&
    eventType !== "RECEIPT_UPLOADED_ADMIN";
  if (showPrivateButton && privateUrl) {
    lines.push("", `View your private booking status page: ${privateUrl}`);
  }

  const text = lines.join("\n");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#F4F7FA;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0F172A;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
      <tr>
        <td style="background:#001F49;padding:20px 24px;color:#FFFFFF;">
          <div style="font-size:18px;font-weight:700;letter-spacing:-0.2px;">${escapeHtml(payload.venueName)}</div>
          <div style="font-size:13px;color:#7FE3D9;margin-top:4px;">${escapeHtml(headline)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px;font-size:15px;line-height:1.55;">
          <p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-size:14px;">
            <tr><td style="color:#475569;width:120px;">Reference</td><td style="font-weight:700;color:#001F49;">${escapeHtml(payload.reference)}</td></tr>
            <tr><td style="color:#475569;">Court</td><td style="font-weight:600;">${escapeHtml(payload.courtName)}</td></tr>
            <tr><td style="color:#475569;">Date</td><td>${escapeHtml(dateStr)}</td></tr>
            <tr><td style="color:#475569;">Time</td><td>${escapeHtml(timeRange)} (${escapeHtml(payload.timezone)})</td></tr>
            <tr><td style="color:#475569;">Duration</td><td>${escapeHtml(totalHoursText)}</td></tr>
            ${
              pricingSummaryText && totalAmountLabel
                ? `<tr><td style="color:#475569;">Total</td><td><strong style="color:#001F49;">${escapeHtml(totalAmountLabel)}</strong> <span style="color:#475569;">(${escapeHtml(pricingSummaryText)})</span></td></tr>`
                : ""
            }
          </table>
          ${
            extraText
              ? `<p style="margin:16px 0 0;padding:12px;background:#FFFBEB;border-left:3px solid #D97706;border-radius:4px;font-size:14px;">${escapeHtml(extraText).replace(/\n/g, "<br/>")}</p>`
              : ""
          }
          ${
            showPrivateButton && privateUrl
              ? `<p style="margin:24px 0 0;"><a href="${escapeHtml(privateUrl)}" style="display:inline-block;background:#00766B;color:#FFFFFF;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;">Open Private Booking Status</a></p>`
              : ""
          }
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}
