import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { getPrimaryVenue } from "@/lib/booking/policy";
import { getServerNow, getVenueDateWindowBounds, getVenueLocalDateStr } from "@/lib/time";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const pool = getPool();
    const now = getServerNow();
    const venue = await getPrimaryVenue(pool);
    const { minDate, maxDate } = getVenueDateWindowBounds(
      now,
      venue.timezone,
      venue.bookingWindowDays,
    );
    const courtsRes = await pool.query<{
      id: string;
      name: string;
      surface_label: string;
      image_url: string | null;
    }>(
      `SELECT id, name, surface_label, image_url
       FROM courts
       WHERE venue_id = $1 AND is_active = true
       ORDER BY sort_order ASC, name ASC`,
      [venue.id],
    );

    return jsonNoStore({
      venue: {
        name: venue.name,
        timezone: venue.timezone,
        slotIntervalMinutes: venue.slotIntervalMinutes,
        minDurationMinutes: venue.minDurationMinutes,
        maxDurationMinutes: venue.maxDurationMinutes,
        bookingWindowDays: venue.bookingWindowDays,
        minNoticeMinutes: venue.minNoticeMinutes,
        holdDurationMinutes: venue.holdDurationMinutes,
        approvalServiceHoursNote: venue.approvalServiceHoursNote,
        paymentInstructions: venue.paymentInstructions,
        paymentQrUrl: venue.paymentQrUrl,
      },
      todayLocal: getVenueLocalDateStr(now, venue.timezone),
      minDate,
      maxDate,
      serverNowIso: now.toISOString(),
      courts: courtsRes.rows.map((c) => ({
        id: c.id,
        name: c.name,
        surfaceLabel: c.surface_label,
        imageUrl: c.image_url,
      })),
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
