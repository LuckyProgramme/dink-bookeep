export const PRIVACY_CONSENT_VERSION = "TOS-RA10173-v1" as const;

export type LegalDocumentTab = "terms" | "privacy";

export interface PrivacyConsentPayload {
  accepted: true;
  version: typeof PRIVACY_CONSENT_VERSION;
}

export interface LegalNoticeBullet {
  label: string;
  detail: string;
}

export function buildAcceptedPrivacyConsent(): PrivacyConsentPayload {
  return {
    accepted: true,
    version: PRIVACY_CONSENT_VERSION,
  };
}

export function getTermsOfServiceSummary(opts: {
  venueName: string;
  holdDurationMinutes: number;
  approvalServiceHoursNote: string;
}): LegalNoticeBullet[] {
  const minuteUnit = opts.holdDurationMinutes === 1 ? "minute" : "minutes";
  return [
    {
      label: "Temporary Court Hold",
      detail: `Submitting a booking places a ${opts.holdDurationMinutes}-${minuteUnit} temporary hold on your selected slots (capped at the booking start time). Unpaid holds expire automatically and release the court slots.`,
    },
    {
      label: "GCash Payment & Receipt Upload",
      detail:
        "Transfer the exact checkout total shown in Philippine Pesos via GCash and upload a clear payment receipt screenshot on your private booking status page before your hold expires.",
    },
    {
      label: "Manual Staff Verification & Approval",
      detail: `Uploading your receipt moves your request to Pending approval and pauses auto-expiry while ${opts.venueName} staff verify payment. ${opts.approvalServiceHoursNote}`,
    },
    {
      label: "Cancellations & Rescheduling",
      detail:
        "Unpaid reservations can be cancelled immediately online prior to start time (releasing your court slots right away) before a payment receipt is uploaded. Once payment proof is submitted or a booking is confirmed, cancellations or schedule changes are handled directly by venue staff.",
    },
  ];
}

export function getPrivacyNoticeSummary(
  venueName: string,
  retentionDays: number,
): LegalNoticeBullet[] {
  const dayUnit = retentionDays === 1 ? "day" : "days";
  return [
    {
      label: "Personal Information Controller",
      detail: `${venueName} (court reservation & front-desk operations).`,
    },
    {
      label: "Personal Data Collected",
      detail:
        "Full name, email address, mobile number, selected booking schedule, and uploaded GCash payment receipt/reference.",
    },
    {
      label: "Purpose & Legal Basis",
      detail:
        "Processed strictly for court reservation fulfillment, manual payment verification, and transactional email alerts with your explicit consent under RA 10173 (Section 12).",
    },
    {
      label: "Storage, Sharing & Disposal",
      detail: `Access to your booking page requires your unguessable private token link. Contact details, tokens, and receipts are automatically scrubbed/deleted ${retentionDays} ${dayUnit} after the session ends and are never sold or shared for marketing.`,
    },
    {
      label: "Your Rights (RA 10173)",
      detail:
        "You may request access, correction, cancellation, or deletion by contacting the venue desk, or raise concerns with the Philippine National Privacy Commission (privacy.gov.ph).",
    },
  ];
}
