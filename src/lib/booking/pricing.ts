export const BOOKING_CURRENCY = "PHP" as const;
export type BookingCurrency = typeof BOOKING_CURRENCY;

export const MIN_HOURLY_RATE_PHP = 1;
export const MAX_HOURLY_RATE_PHP = 100_000;

export interface BookingPricingBreakdown {
  currency: BookingCurrency;
  hourlyRatePhp: number;
  hours: number;
  subtotalPhp: number;
  totalAmountPhp: number;
}

/**
 * Computes an all-in court booking breakdown in whole Philippine Pesos.
 */
export function calculateBookingPricing(
  hourlyRatePhp: number,
  slotCount: number,
): BookingPricingBreakdown {
  if (
    !Number.isInteger(hourlyRatePhp) ||
    hourlyRatePhp < MIN_HOURLY_RATE_PHP ||
    hourlyRatePhp > MAX_HOURLY_RATE_PHP
  ) {
    throw new Error(
      `Invalid hourly rate: must be a whole number between ₱${MIN_HOURLY_RATE_PHP} and ₱${MAX_HOURLY_RATE_PHP}.`,
    );
  }
  if (!Number.isInteger(slotCount) || slotCount < 0) {
    throw new Error("Invalid slot count: must be a non-negative integer.");
  }

  const subtotalPhp = hourlyRatePhp * slotCount;
  return {
    currency: BOOKING_CURRENCY,
    hourlyRatePhp,
    hours: slotCount,
    subtotalPhp,
    totalAmountPhp: subtotalPhp,
  };
}

export function formatPhpAmount(amountPhp: number): string {
  const safe = Number.isFinite(amountPhp) ? Math.round(amountPhp) : 0;
  return `₱${safe.toLocaleString("en-PH")}`;
}

export function formatPhpHourlyRate(hourlyRatePhp: number): string {
  return `${formatPhpAmount(hourlyRatePhp)}/hr`;
}

export function formatPricingLineSummary(
  hourlyRatePhp: number,
  totalHours: number,
  totalAmountPhp?: number,
): string {
  const unit = totalHours === 1 ? "hr" : "hrs";
  const resolvedTotal = totalAmountPhp ?? hourlyRatePhp * totalHours;
  return `${formatPhpHourlyRate(hourlyRatePhp)} × ${totalHours} ${unit} = ${formatPhpAmount(resolvedTotal)}`;
}
