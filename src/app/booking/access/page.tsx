"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { PlayerHeader } from "@/components/player/PlayerHeader";

export default function BookingAccessPage() {
  const router = useRouter();
  const [status, setStatus] = useState<"loading" | "not_found">("loading");

  useEffect(() => {
    let cancelled = false;
    async function exchange() {
      await Promise.resolve();
      const rawHash = window.location.hash.replace(/^#/, "").trim();
      if (!rawHash) {
        if (!cancelled) setStatus("not_found");
        return;
      }

      try {
        const res = await fetch("/api/public/bookings/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: rawHash }),
        });
        if (cancelled) return;
        if (res.ok) {
          router.replace("/booking/status");
        } else {
          setStatus("not_found");
        }
      } catch {
        if (!cancelled) setStatus("not_found");
      }
    }
    void exchange();

    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <div className="min-h-screen bg-[#F4F7FA]">
      <PlayerHeader />
      <main className="mx-auto max-w-lg px-4 py-12">
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-6 text-center shadow-sm sm:p-8">
          {status === "loading" ? (
            <div className="flex flex-col items-center gap-3 py-6">
              <Loader2 className="h-8 w-8 animate-spin text-[#00766B]" aria-hidden="true" />
              <h1 className="text-lg font-bold text-[#001F49]">Opening your private booking...</h1>
              <p className="text-sm text-slate-600">Securing your session now.</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 py-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                <AlertCircle className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="text-xl font-extrabold text-[#001F49]">Booking not found</h1>
              <p className="text-sm text-slate-600">
                This private booking link is invalid, expired, or has been revoked.
              </p>
              <Link
                href="/book"
                className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55]"
              >
                Book a Court
              </Link>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
