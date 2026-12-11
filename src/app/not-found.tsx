import Link from "next/link";
import { MapPinOff } from "lucide-react";
import { PlayerHeader } from "@/components/player/PlayerHeader";

export default function NotFoundPage() {
  return (
    <div className="min-h-screen bg-[#F4F7FA]">
      <PlayerHeader />
      <main className="mx-auto max-w-lg px-4 py-12">
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-600">
            <MapPinOff className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-extrabold text-[#001F49]">Page not found</h1>
          <p className="mt-2 text-sm text-slate-600">
            The page you are looking for does not exist or may have moved.
          </p>
          <Link
            href="/book"
            className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55]"
          >
            Book a Court
          </Link>
        </div>
      </main>
    </div>
  );
}
