"use client";

import Link from "next/link";
import { AlertCircle, RotateCcw } from "lucide-react";
import { PlayerHeader } from "@/components/player/PlayerHeader";

export default function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#F4F7FA]">
      <PlayerHeader />
      <main className="mx-auto max-w-lg px-4 py-12">
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-extrabold text-[#001F49]">
            Something went wrong
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Something went wrong while loading DinkVision Court Booking. Please try again in a
            moment.
          </p>
          {error.digest && (
            <p className="mt-2 font-mono text-xs text-slate-400">
              Reference: {error.digest}
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={reset}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try Again
            </button>
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#DCE3EC] bg-white px-5 text-sm font-bold text-[#001F49] hover:bg-slate-50"
            >
              Return to Booking
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
