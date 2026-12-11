import type { BookingCurrency } from "./pricing";
import type { BookingTimeRange } from "./slots";

export type { BookingCurrency } from "./pricing";

export type BookingStatus =
  | "AWAITING_PAYMENT_PROOF"
  | "PENDING"
  | "CONFIRMED"
  | "DECLINED"
  | "EXPIRED"
  | "CANCELLED"
  | "COMPLETED"
  | "NO_SHOW";

export type BookingSource = "GUEST_WEB" | "ADMIN_MANUAL";

export type NotificationStatus = "PENDING" | "RETRYING" | "SENT" | "FAILED" | "SUPPRESSED";

export type NotificationEventType =
  | "BOOKING_SUBMITTED"
  | "RECEIPT_UPLOADED"
  | "RECEIPT_UPLOADED_ADMIN"
  | "RECEIPT_REUPLOAD_REQUESTED"
  | "BOOKING_CONFIRMED"
  | "BOOKING_DECLINED"
  | "BOOKING_CANCELLED"
  | "BOOKING_EXPIRED"
  | "BOOKING_RESCHEDULED"
  | "CANCELLATION_REQUESTED";

export interface VenuePolicy {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  slotIntervalMinutes: number;
  maxSlotsPerBooking: number | null;
  bookingWindowDays: number;
  minNoticeMinutes: number;
  holdDurationMinutes: number;
  approvalServiceHoursNote: string;
  adminNotificationEmail: string;
  paymentInstructions: string;
  paymentQrUrl: string | null;
  hasCustomPaymentQr: boolean;
  retentionDays: number;
  policyVersion: number;
  rowVersion: number;
}

export interface BookingReceiptSummary {
  id: string;
  originalFilename: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  sizeBytes: number;
  paymentReference: string | null;
  uploadedAtIso: string;
  isCurrent: boolean;
  supersededAtIso: string | null;
}

export interface PublicCourtSummary {
  id: string;
  name: string;
  surfaceLabel: string;
  imageUrl: string | null;
  hourlyRatePhp: number;
}

export interface AvailabilitySlot {
  startIso: string;
  endIso: string;
  slotLocal: string;
  label: string;
  available: boolean;
  reasonCode:
    | "AVAILABLE"
    | "OCCUPIED"
    | "BLOCKED"
    | "CLOSED"
    | "NOTICE_PERIOD"
    | "OUTSIDE_WINDOW"
    | "CROSSES_MIDNIGHT"
    | "OUTSIDE_HOURS";
}

export interface CourtAvailability {
  court: PublicCourtSummary;
  isClosedAllDay: boolean;
  hoursLabel: string;
  closureReason: string | null;
  slots: AvailabilitySlot[];
}

export interface PublicAvailabilityResponse {
  venue: {
    name: string;
    timezone: string;
    slotIntervalMinutes: number;
    maxSlotsPerBooking: number | null;
    bookingWindowDays: number;
    minNoticeMinutes: number;
    holdDurationMinutes: number;
    approvalServiceHoursNote: string;
    retentionDays: number;
  };
  date: string;
  minDate: string;
  maxDate: string;
  slotDurationMinutes: number;
  serverNowIso: string;
  courts: CourtAvailability[];
}

export interface PrivateBookingStatusView {
  id: string;
  reference: string;
  status: BookingStatus;
  courtId: string;
  courtName: string;
  surfaceLabel: string;
  venueName: string;
  timezone: string;
  startsAtIso: string;
  endsAtIso: string;
  slotStartsIso: string[];
  ranges: BookingTimeRange[];
  totalHours: number;
  currency: BookingCurrency;
  hourlyRatePhp: number;
  totalAmountPhp: number;
  privacyConsentAcceptedAtIso: string | null;
  privacyConsentVersion: string | null;
  expiresAtIso: string | null;
  checkedInAtIso: string | null;
  cancellationRequestedAtIso: string | null;
  cancellationRequestNote: string | null;
  decisionReason: string | null;
  paymentInstructions: string;
  paymentQrUrl: string | null;
  currentReceipt: BookingReceiptSummary | null;
  receiptHistoryCount: number;
  canUploadReceipt: boolean;
  canCancelImmediately: boolean;
  canRequestCancellation: boolean;
  serverNowIso: string;
}

export interface BookingSummaryAdmin {
  id: string;
  reference: string;
  courtId: string;
  courtName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  startsAtIso: string;
  endsAtIso: string;
  slotStartsIso: string[];
  ranges: BookingTimeRange[];
  totalHours: number;
  currency: BookingCurrency;
  hourlyRatePhp: number;
  totalAmountPhp: number;
  status: BookingStatus;
  source: BookingSource;
  expiresAtIso: string | null;
  checkedInAtIso: string | null;
  cancellationRequestedAtIso: string | null;
  cancellationRequestNote: string | null;
  decisionReason: string | null;
  decidedAtIso: string | null;
  policyVersion: number;
  rowVersion: number;
  createdAtIso: string;
  anonymizedAtIso: string | null;
  privacyConsentAcceptedAtIso: string | null;
  privacyConsentVersion: string | null;
  currentReceipt: BookingReceiptSummary | null;
}

export interface RetentionRunRecord {
  id: string;
  triggerSource: "WORKER" | "ADMIN" | "CLI";
  triggeredByLabel: string;
  retentionDays: number;
  cutoffIso: string;
  bookingsAnonymized: number;
  receiptsDeleted: number;
  tokensDeleted: number;
  notificationsScrubbed: number;
  durationMs: number;
  ranAtIso: string;
}

export interface RetentionStatusSummary {
  retentionDays: number;
  cutoffIso: string;
  eligibleBookingsCount: number;
  eligibleReceiptsCount: number;
  eligibleTokensCount: number;
  eligibleNotificationsCount: number;
  totalAnonymizedCount: number;
  lastRun: RetentionRunRecord | null;
}

export interface RetentionSweepResult {
  dryRun: boolean;
  retentionDays: number;
  cutoffIso: string;
  bookingsAnonymized: number;
  receiptsDeleted: number;
  tokensDeleted: number;
  notificationsScrubbed: number;
  allocationsReleased: number;
  durationMs: number;
  ranAtIso: string;
}
