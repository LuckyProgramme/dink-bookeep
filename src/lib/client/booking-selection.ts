import {
  BOOKING_COURT_SESSION_KEY,
  BOOKING_DATE_SESSION_KEY,
} from "@/lib/booking/landing";

function getSecureCookieSuffix(): string {
  if (typeof window !== "undefined" && window.location.protocol === "https:") {
    return "; Secure";
  }
  return "";
}

function writeSessionCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; SameSite=Lax${getSecureCookieSuffix()}`;
  } catch {
    // Ignore cookie write errors
  }
}

function clearSessionCookie(name: string): void {
  if (typeof document === "undefined") return;
  try {
    document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax${getSecureCookieSuffix()}`;
  } catch {
    // Ignore cookie write errors
  }
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const prefix = `${name}=`;
    const parts = document.cookie.split(";");
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        const raw = trimmed.slice(prefix.length);
        return decodeURIComponent(raw);
      }
    }
  } catch {
    // Ignore malformed cookie or restricted access
  }
  return null;
}

/**
 * Persists the selected booking date in a browser session cookie and sessionStorage.
 */
export function persistBookingDate(dateStr: string): void {
  const trimmed = dateStr.trim();
  if (!trimmed) return;
  writeSessionCookie(BOOKING_DATE_SESSION_KEY, trimmed);
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(BOOKING_DATE_SESSION_KEY, trimmed);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Persists or clears the selected booking court ID in a browser session cookie and sessionStorage.
 */
export function persistBookingCourt(courtId: string | null): void {
  const trimmed = typeof courtId === "string" ? courtId.trim() : "";
  if (trimmed) {
    writeSessionCookie(BOOKING_COURT_SESSION_KEY, trimmed);
    if (typeof window === "undefined") return;
    try {
      sessionStorage.setItem(BOOKING_COURT_SESSION_KEY, trimmed);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
    return;
  }

  clearSessionCookie(BOOKING_COURT_SESSION_KEY);
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(BOOKING_COURT_SESSION_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Updates persisted booking date and/or court selection in one call.
 */
export function persistBookingSelection(opts: {
  date?: string | null;
  courtId?: string | null;
}): void {
  if (typeof opts.date === "string" && opts.date.trim()) {
    persistBookingDate(opts.date);
  }
  if (opts.courtId !== undefined) {
    persistBookingCourt(opts.courtId);
  }
}

/**
 * Reads the stored booking date from sessionStorage, falling back to the session cookie.
 */
export function readStoredBookingDate(): string | null {
  if (typeof window !== "undefined") {
    try {
      const stored = sessionStorage.getItem(BOOKING_DATE_SESSION_KEY);
      if (stored && stored.trim()) {
        return stored.trim();
      }
    } catch {
      // Ignore sessionStorage restrictions
    }
  }
  const fromCookie = readCookie(BOOKING_DATE_SESSION_KEY);
  return fromCookie && fromCookie.trim() ? fromCookie.trim() : null;
}

/**
 * Reads the stored booking court ID from sessionStorage, falling back to the session cookie.
 */
export function readStoredBookingCourtId(): string | null {
  if (typeof window !== "undefined") {
    try {
      const stored = sessionStorage.getItem(BOOKING_COURT_SESSION_KEY);
      if (stored && stored.trim()) {
        return stored.trim();
      }
    } catch {
      // Ignore sessionStorage restrictions
    }
  }
  const fromCookie = readCookie(BOOKING_COURT_SESSION_KEY);
  return fromCookie && fromCookie.trim() ? fromCookie.trim() : null;
}
