"use client";

import Link from "next/link";
import { useState } from "react";
import type { LegalDocumentTab } from "@/lib/booking/privacy";
import { BrandLogo } from "@/components/shared/BrandLogo";
import { LegalNoticeModal } from "./LegalNoticeModal";

interface PlayerFooterProps {
  venueName: string;
  retentionDays: number;
  holdDurationMinutes: number;
  approvalServiceHoursNote: string;
}

export function PlayerFooter({
  venueName,
  retentionDays,
  holdDurationMinutes,
  approvalServiceHoursNote,
}: PlayerFooterProps) {
  const [legalModalTab, setLegalModalTab] = useState<LegalDocumentTab | null>(null);

  return (
    <footer className="mt-auto border-t border-[#DCE3EC] bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex flex-col gap-1.5">
          <Link
            href="/"
            className="inline-flex min-h-[44px] w-fit items-center rounded-lg px-0.5"
            aria-label="BookNPickle Home"
          >
            <BrandLogo variant="dark" className="h-7 w-auto" />
          </Link>
          <p className="text-xs font-medium text-slate-600">
            {venueName} · Powered by <span className="font-bold text-[#001F49]">WrenLabs PH</span>
          </p>
        </div>

        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
        >
          <Link
            href="/book"
            className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 font-semibold text-[#001F49] transition-colors hover:bg-slate-100 hover:text-[#00766B]"
          >
            Book a Court
          </Link>
          <Link
            href="/booking/status"
            className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 font-semibold text-[#001F49] transition-colors hover:bg-slate-100 hover:text-[#00766B]"
          >
            My Booking
          </Link>
          <button
            type="button"
            onClick={() => setLegalModalTab("terms")}
            className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#001F49]"
          >
            Terms of Service
          </button>
          <button
            type="button"
            onClick={() => setLegalModalTab("privacy")}
            className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#001F49]"
          >
            Privacy Notice
          </button>
        </nav>
      </div>

      <LegalNoticeModal
        activeTab={legalModalTab}
        venueName={venueName}
        retentionDays={retentionDays}
        holdDurationMinutes={holdDurationMinutes}
        approvalServiceHoursNote={approvalServiceHoursNote}
        onSelectTab={setLegalModalTab}
        onClose={() => setLegalModalTab(null)}
      />
    </footer>
  );
}
