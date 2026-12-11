import type { Metadata } from "next";
import { cookies } from "next/headers";
import { PRD_DEFAULTS } from "@/lib/config";
import { getPool } from "@/lib/db";
import { getPrivateBookingStatus } from "@/lib/booking/service";
import { PlayerHeader } from "@/components/player/PlayerHeader";
import { BookingStatusView } from "@/components/player/BookingStatusView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "My Booking — BookNPickle",
};

export default async function BookingStatusPage() {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(PRD_DEFAULTS.bookingSessionCookieName)?.value;

  let initialBooking = null;
  if (rawToken) {
    try {
      initialBooking = await getPrivateBookingStatus(getPool(), rawToken);
    } catch {
      initialBooking = null;
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F7FA]">
      <PlayerHeader />
      <BookingStatusView initialBooking={initialBooking} />
    </div>
  );
}
