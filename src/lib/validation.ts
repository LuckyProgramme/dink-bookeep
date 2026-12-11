import { z } from "zod";
import { MAX_HOURLY_RATE_PHP, MIN_HOURLY_RATE_PHP } from "./booking/pricing";
import { PRIVACY_CONSENT_VERSION } from "./booking/privacy";
import { ValidationError } from "./errors";

export const privacyConsentSchema = z.object({
  accepted: z.literal(true, {
    error: "You must agree to the Terms of Service and acknowledge the Privacy Notice.",
  }),
  version: z.literal(PRIVACY_CONSENT_VERSION, {
    error: "Terms and Privacy Notice version mismatch. Please reload and try again.",
  }),
});

export const hourlyRatePhpSchema = z
  .number({ error: "Hourly rate must be a whole number in PHP." })
  .int("Hourly rate must be a whole number (no centavos).")
  .min(MIN_HOURLY_RATE_PHP, "Hourly rate must be at least ₱1.")
  .max(MAX_HOURLY_RATE_PHP, "Hourly rate must be ₱100,000 or less.");

export const uuidSchema = z.string().uuid("Invalid identifier format.");
export const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD.");
export const timeHmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM.");

export function normalizeFullName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Normalizes mobile numbers while preserving leading international "+" prefixes.
 * Strips spaces, hyphens, dots, and parentheses.
 */
export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/[^\d]/g, "");
  if (digits.length < 7 || digits.length > 15) {
    throw new ValidationError("Enter a valid mobile number (7 to 15 digits, international + prefix allowed).");
  }
  if (hasPlus) {
    return `+${digits}`;
  }
  return digits;
}

export const contactInputSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(100, "Full name must be 100 characters or fewer.")
    .transform(normalizeFullName),
  customerEmail: z
    .string()
    .trim()
    .email("Enter a valid email address.")
    .max(254, "Email address is too long.")
    .transform(normalizeEmail),
  customerPhone: z
    .string()
    .trim()
    .min(7, "Mobile number is required.")
    .max(30, "Mobile number is too long.")
    .refine((val) => /^[\d\s\-().+]+$/.test(val), "Mobile number contains invalid characters."),
});

export const slotTimestampSchema = z
  .string()
  .trim()
  .min(10, "Invalid slot timestamp.")
  .max(64, "Invalid slot timestamp.");

export const createGuestBookingSchema = contactInputSchema.extend({
  courtId: uuidSchema,
  slots: z
    .array(slotTimestampSchema)
    .min(1, "Select at least one time slot.")
    .max(48, "Too many time slots selected."),
  expectedHourlyRatePhp: hourlyRatePhpSchema.optional(),
  privacyConsent: privacyConsentSchema,
});

export const createManualBookingSchema = contactInputSchema.extend({
  courtId: uuidSchema,
  slots: z
    .array(slotTimestampSchema)
    .min(1, "Select at least one time slot.")
    .max(48, "Too many time slots selected."),
});

export const cancelRequestSchema = z.object({
  note: z.string().trim().max(300, "Cancellation note must be 300 characters or fewer.").optional(),
});

export const adminLoginSchema = z.object({
  email: z.string().trim().email("Enter a valid admin email.").transform(normalizeEmail),
  password: z.string().min(1, "Password is required.").max(200),
});

export const adminDecisionVersionSchema = z.object({
  rowVersion: z.number().int().positive(),
});

export const adminConfirmSchema = z.object({
  rowVersion: z.number().int().positive(),
  overrideReason: z
    .string()
    .trim()
    .min(3, "An override reason (at least 3 characters) is required when confirming without a receipt.")
    .max(300, "Override reason must be 300 characters or fewer.")
    .optional(),
});

export const adminRequestReceiptSchema = z.object({
  rowVersion: z.number().int().positive(),
  reason: z
    .string()
    .trim()
    .min(3, "A short player-visible reason (at least 3 characters) is required.")
    .max(300, "Reason must be 300 characters or fewer."),
});

export const adminDeclineCancelSchema = z.object({
  rowVersion: z.number().int().positive(),
  reason: z
    .string()
    .trim()
    .min(3, "A short player-visible reason (at least 3 characters) is required.")
    .max(300, "Reason must be 300 characters or fewer."),
});

export const adminRescheduleSchema = z.object({
  rowVersion: z.number().int().positive(),
  courtId: uuidSchema,
  slots: z
    .array(slotTimestampSchema)
    .min(1, "Select at least one time slot.")
    .max(48, "Too many time slots selected."),
  reason: z
    .string()
    .trim()
    .min(3, "A reschedule reason (at least 3 characters) is required.")
    .max(300, "Reason must be 300 characters or fewer."),
});

export const adminUndoCheckInSchema = z.object({
  rowVersion: z.number().int().positive(),
  reason: z
    .string()
    .trim()
    .min(3, "A correction reason is required to undo check-in.")
    .max(300),
});

export const weeklyHourEntrySchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  isOpen: z.boolean(),
  openTime: timeHmSchema,
  closeTime: timeHmSchema,
});

export const createCourtSchema = z.object({
  name: z.string().trim().min(2).max(60),
  surfaceLabel: z.string().trim().min(2).max(60).default("Indoor court"),
  imageUrl: z.string().trim().max(300).nullable().optional(),
  hourlyRatePhp: hourlyRatePhpSchema,
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});

export const updateCourtSchema = z.object({
  rowVersion: z.number().int().positive(),
  name: z.string().trim().min(2).max(60).optional(),
  surfaceLabel: z.string().trim().min(2).max(60).optional(),
  imageUrl: z.string().trim().max(300).nullable().optional(),
  hourlyRatePhp: hourlyRatePhpSchema.optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  weeklyHours: z.array(weeklyHourEntrySchema).length(7).optional(),
});

export const createBlockSchema = z.object({
  courtId: uuidSchema,
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(3, "Reason is required.").max(200),
});

export const createClosureSchema = z
  .object({
    courtId: uuidSchema.nullable().optional(),
    closureDate: localDateSchema,
    isClosed: z.boolean().default(true),
    openTime: timeHmSchema.nullable().optional(),
    closeTime: timeHmSchema.nullable().optional(),
    reason: z.string().trim().min(3, "Closure reason is required.").max(200),
  })
  .refine(
    (data) =>
      data.isClosed
        ? !data.openTime && !data.closeTime
        : Boolean(data.openTime && data.closeTime && data.openTime < data.closeTime),
    {
      message: "Reduced hours require valid opening and closing times where opening precedes closing.",
    },
  );

export const updateVenueSettingsSchema = z.object({
  rowVersion: z.number().int().positive(),
  name: z.string().trim().min(2).max(120),
  timezone: z.string().trim().min(3).max(64),
  maxSlotsPerBooking: z
    .number({ error: "Max time slots per booking must be a whole number >= 1." })
    .int("Max time slots per booking must be a whole number.")
    .min(1, "Max time slots per booking must be at least 1.")
    .max(10000, "Max time slots per booking is too large.")
    .nullable(),
  bookingWindowDays: z.number().int().min(1).max(365),
  minNoticeMinutes: z.number().int().min(0).max(1440),
  holdDurationMinutes: z.number().int().min(5).max(240),
  approvalServiceHoursNote: z.string().trim().min(5).max(300),
  adminNotificationEmail: z.string().trim().email().transform(normalizeEmail),
  paymentInstructions: z
    .string()
    .trim()
    .min(10, "Payment instructions must be at least 10 characters.")
    .max(1000, "Payment instructions must be 1000 characters or fewer."),
  retentionDays: z
    .number()
    .int()
    .min(1, "Retention period must be at least 1 day.")
    .max(3650, "Retention period must be 3650 days or fewer."),
});

export const adminRunRetentionSchema = z.object({
  dryRun: z.boolean().optional().default(false),
});
