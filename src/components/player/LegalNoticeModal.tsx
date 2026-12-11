"use client";

import { useEffect } from "react";
import { CheckCircle2, FileText, ShieldCheck, X } from "lucide-react";
import {
  getPrivacyNoticeSummary,
  getTermsOfServiceSummary,
  type LegalDocumentTab,
} from "@/lib/booking/privacy";

interface LegalNoticeModalProps {
  activeTab: LegalDocumentTab | null;
  venueName: string;
  retentionDays: number;
  holdDurationMinutes: number;
  approvalServiceHoursNote: string;
  onSelectTab: (tab: LegalDocumentTab) => void;
  onClose: () => void;
  onAgreeAndClose?: () => void;
}

export function LegalNoticeModal({
  activeTab,
  venueName,
  retentionDays,
  holdDurationMinutes,
  approvalServiceHoursNote,
  onSelectTab,
  onClose,
  onAgreeAndClose,
}: LegalNoticeModalProps) {
  useEffect(() => {
    if (!activeTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, onClose]);

  if (!activeTab) {
    return null;
  }

  const termsBullets = getTermsOfServiceSummary({
    venueName,
    holdDurationMinutes,
    approvalServiceHoursNote,
  });
  const privacyBullets = getPrivacyNoticeSummary(venueName, retentionDays);
  const bullets = activeTab === "terms" ? termsBullets : privacyBullets;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dv-legal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#DCE3EC] bg-[#001F49] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            {activeTab === "terms" ? (
              <FileText className="h-5 w-5 shrink-0 text-[#7FE3D9]" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-5 w-5 shrink-0 text-[#7FE3D9]" aria-hidden="true" />
            )}
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#7FE3D9]">
                {venueName}
              </p>
              <h2 id="dv-legal-modal-title" className="text-lg font-extrabold">
                Terms of Service &amp; Privacy Notice
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Terms and Privacy Notice"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 text-white hover:bg-white/10"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Legal documents"
          className="grid grid-cols-2 border-b border-[#DCE3EC] bg-[#F8FAFC] p-1.5"
        >
          <button
            type="button"
            role="tab"
            id="dv-tab-terms"
            aria-selected={activeTab === "terms"}
            aria-controls="dv-legal-tabpanel"
            onClick={() => onSelectTab("terms")}
            className={`min-h-[40px] rounded-lg px-3 text-xs font-bold transition sm:text-sm ${
              activeTab === "terms"
                ? "bg-[#00766B] text-white shadow-sm"
                : "text-[#001F49] hover:bg-white"
            }`}
          >
            Terms of Service
          </button>
          <button
            type="button"
            role="tab"
            id="dv-tab-privacy"
            aria-selected={activeTab === "privacy"}
            aria-controls="dv-legal-tabpanel"
            onClick={() => onSelectTab("privacy")}
            className={`min-h-[40px] rounded-lg px-3 text-xs font-bold transition sm:text-sm ${
              activeTab === "privacy"
                ? "bg-[#00766B] text-white shadow-sm"
                : "text-[#001F49] hover:bg-white"
            }`}
          >
            Privacy Notice (RA 10173)
          </button>
        </div>

        {/* Scrollable Content */}
        <div
          id="dv-legal-tabpanel"
          role="tabpanel"
          aria-labelledby={activeTab === "terms" ? "dv-tab-terms" : "dv-tab-privacy"}
          className="flex-1 space-y-3 overflow-y-auto p-5 text-sm"
        >
          <p className="text-xs font-semibold text-slate-600">
            {activeTab === "terms"
              ? "Booking, temporary hold, GCash payment proof, and cancellation terms:"
              : "Processed in compliance with the Philippine Data Privacy Act of 2012 (Republic Act No. 10173):"}
          </p>
          <dl className="space-y-3">
            {bullets.map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-[#DCE3EC] bg-[#F8FAFC] p-3.5"
              >
                <dt className="text-xs font-extrabold uppercase tracking-wide text-[#001F49]">
                  {item.label}
                </dt>
                <dd className="mt-1 text-xs leading-relaxed text-slate-700">{item.detail}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-[#DCE3EC] bg-[#F8FAFC] px-5 py-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-bold text-[#001F49] hover:bg-slate-50"
          >
            Close
          </button>
          {onAgreeAndClose && (
            <button
              type="button"
              onClick={onAgreeAndClose}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white shadow-sm hover:bg-[#005E55]"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Agree &amp; close</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
