import { DateTime } from "luxon";

export function getServerNow(nowOverride?: Date): Date {
  if (nowOverride && process.env.NODE_ENV === "test") {
    return new Date(nowOverride.getTime());
  }
  return new Date();
}

export function toVenueDateTime(date: Date | string, timezone: string): DateTime {
  const dt =
    typeof date === "string"
      ? DateTime.fromISO(date, { zone: "utc" })
      : DateTime.fromJSDate(date, { zone: "utc" });
  return dt.setZone(timezone);
}

export function getVenueLocalDateStr(date: Date, timezone: string): string {
  const isoDate = toVenueDateTime(date, timezone).toISODate();
  if (!isoDate) {
    throw new Error(`Invalid date for timezone ${timezone}`);
  }
  return isoDate;
}

export function localDateToUtcRange(
  localDate: string,
  timezone: string,
): { dayStartUtc: Date; dayEndUtc: Date; dayOfWeek: number } {
  const dt = DateTime.fromISO(localDate, { zone: timezone }).startOf("day");
  if (!dt.isValid) {
    throw new Error(`Invalid local date "${localDate}"`);
  }
  const nextDay = dt.plus({ days: 1 });
  // Luxon weekday: 1 (Mon) .. 7 (Sun); % 7 yields 0 (Sun) .. 6 (Sat)
  const dayOfWeek = dt.weekday % 7;
  return {
    dayStartUtc: dt.toUTC().toJSDate(),
    dayEndUtc: nextDay.toUTC().toJSDate(),
    dayOfWeek,
  };
}

export function localDateAndTimeToUtc(
  localDate: string,
  timeHm: string,
  timezone: string,
): Date {
  const cleanTime = timeHm.slice(0, 5);
  if (cleanTime === "24:00") {
    const dt = DateTime.fromISO(localDate, { zone: timezone }).startOf("day").plus({ days: 1 });
    if (!dt.isValid) {
      throw new Error(`Invalid local date "${localDate}" in ${timezone}`);
    }
    return dt.toUTC().toJSDate();
  }
  const dt = DateTime.fromISO(`${localDate}T${cleanTime}:00`, { zone: timezone });
  if (!dt.isValid) {
    throw new Error(`Invalid local date/time "${localDate} ${timeHm}" in ${timezone}`);
  }
  return dt.toUTC().toJSDate();
}

export function isSameVenueLocalDate(start: Date, end: Date, timezone: string): boolean {
  const s = DateTime.fromJSDate(start, { zone: timezone });
  // Because intervals are half-open [start, end), an interval ending at exact 24:00 (00:00 next day)
  // has end - 1ms on the same date, whereas crossing past midnight lands on the next date.
  const eMinus1Ms = DateTime.fromJSDate(new Date(end.getTime() - 1), { zone: timezone });
  return s.isValid && eMinus1Ms.isValid && s.toISODate() === eMinus1Ms.toISODate();
}

export function parseTimeToMinutes(timeStr: string): number {
  const parts = timeStr.split(":");
  const h = Number(parts[0] ?? "0");
  const m = Number(parts[1] ?? "0");
  return h * 60 + m;
}

export function formatMinutesToHm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatMinutesTo12h(minutes: number): string {
  const h24 = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h24 >= 12 && h24 < 24 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function formatVenueDate(date: Date, timezone: string): string {
  return DateTime.fromJSDate(date, { zone: timezone }).toFormat("cccc, LLLL d, yyyy");
}

export function formatVenueTime(date: Date, timezone: string): string {
  return DateTime.fromJSDate(date, { zone: timezone }).toFormat("h:mm a");
}

export function formatVenueDateTime(date: Date, timezone: string): string {
  return DateTime.fromJSDate(date, { zone: timezone }).toFormat("LLL d, yyyy 'at' h:mm a");
}

export function startOfCurrentHour(date: Date): Date {
  const d = new Date(date.getTime());
  d.setUTCMinutes(0, 0, 0);
  return d;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function getVenueDateWindowBounds(
  now: Date,
  timezone: string,
  bookingWindowDays: number,
): { minDate: string; maxDate: string } {
  const today = DateTime.fromJSDate(now, { zone: timezone }).startOf("day");
  const maxDay = today.plus({ days: bookingWindowDays });
  return {
    minDate: today.toISODate()!,
    maxDate: maxDay.toISODate()!,
  };
}
