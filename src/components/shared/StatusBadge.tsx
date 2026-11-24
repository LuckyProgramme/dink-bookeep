import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Lock,
  Receipt,
  Slash,
  XCircle,
} from "lucide-react";
import type { BookingStatus } from "@/lib/booking/types";

interface StatusBadgeProps {
  status: BookingStatus | "BLOCKED";
  size?: "sm" | "md";
}

export function StatusBadge({ status, size = "md" }: StatusBadgeProps) {
  const pad = size === "sm" ? "px-2 py-0.5 text-xs" : "px-3 py-1 text-sm";

  switch (status) {
    case "AWAITING_PAYMENT_PROOF":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-indigo-300 bg-indigo-50 font-semibold text-indigo-950 ${pad}`}
        >
          <Receipt className="h-3.5 w-3.5 shrink-0 text-indigo-700" aria-hidden="true" />
          <span>Awaiting payment receipt</span>
        </span>
      );
    case "CONFIRMED":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-[#00A99A]/40 bg-[#E6F7F5] font-semibold text-[#005E55] ${pad}`}
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#00766B]" aria-hidden="true" />
          <span>Confirmed</span>
        </span>
      );
    case "PENDING":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-amber-400 bg-amber-50 font-semibold text-amber-900 ${pad}`}
        >
          <Clock className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
          <span>Pending approval</span>
        </span>
      );
    case "DECLINED":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-rose-50 font-semibold text-rose-900 ${pad}`}
        >
          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-700" aria-hidden="true" />
          <span>Declined</span>
        </span>
      );
    case "CANCELLED":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 font-semibold text-slate-800 ${pad}`}
        >
          <Ban className="h-3.5 w-3.5 shrink-0 text-slate-600" aria-hidden="true" />
          <span>Cancelled</span>
        </span>
      );
    case "EXPIRED":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 font-semibold text-slate-700 ${pad}`}
        >
          <Slash className="h-3.5 w-3.5 shrink-0 text-slate-600" aria-hidden="true" />
          <span>Expired</span>
        </span>
      );
    case "COMPLETED":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-[#001F49]/25 bg-[#EBF1F8] font-semibold text-[#001F49] ${pad}`}
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#001F49]" aria-hidden="true" />
          <span>Completed</span>
        </span>
      );
    case "NO_SHOW":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-orange-300 bg-orange-50 font-semibold text-orange-900 ${pad}`}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-orange-700" aria-hidden="true" />
          <span>No-show</span>
        </span>
      );
    case "BLOCKED":
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 font-semibold text-slate-700 ${pad}`}
        >
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-600" aria-hidden="true" />
          <span>Blocked</span>
        </span>
      );
  }
}
