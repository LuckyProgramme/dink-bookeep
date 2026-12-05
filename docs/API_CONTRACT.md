# DinkVision Court Booking — API Contract

All responses return `Cache-Control: no-store, no-cache, must-revalidate, private`.
Error responses share a uniform envelope:
```json
{
  "error": {
    "code": "STRING_CODE",
    "message": "Human-readable explanation",
    "details": {}
  }
}
```
Common codes: `VALIDATION_ERROR` (400), `UNAUTHORIZED` / `SESSION_EXPIRED` (401), `FORBIDDEN` / `CSRF_INVALID` (403), `NOT_FOUND` / `BOOKING_NOT_FOUND` (404), `SLOT_UNAVAILABLE` / `IDEMPOTENCY_PAYLOAD_MISMATCH` / `STALE_BOOKING_VERSION` / `HOLD_EXPIRED` / `CONFIGURATION_CONFLICT` (409), `RATE_LIMITED` (429), `SERVICE_UNAVAILABLE` (503).

---

## Public Endpoints

### `GET /api/health`
Health probe checking PostgreSQL connectivity and latest worker heartbeat age.

### `GET /api/public/venue`
Returns public venue configuration, timezone (`Asia/Manila`), booking window dates (`minDate`, `maxDate`), `paymentInstructions`, `paymentQrUrl`, and active courts. Zero customer data.

### `GET /api/public/venue/payment-qr`
Streams the active venue payment QR image (`custom` PostgreSQL `BYTEA` image or fallback `/gcash-reference.jpeg`) with `X-Content-Type-Options: nosniff`.

### `GET /api/public/availability?date=YYYY-MM-DD&courtId=<optional-uuid>`
Calculates live 1-hour court slot availability from active courts, weekly hours, special closures, dated blocks, confirmed allocations, **unexpired** awaiting-receipt holds, and pending holds, along with `venue.maxSlotsPerBooking` (`number | null`). Never returns customer names, emails, phones, or references.

### `POST /api/public/bookings`
- **Headers:** `Idempotency-Key: <8..128 chars>` (required)
- **Body:** `{ courtId, slots: string[] (e.g. ["2026-12-04T14:00", "2026-12-04T17:00"]), customerName, customerEmail, customerPhone }`
- **Behavior:** Serializes idempotency key, locks court, expires due holds, re-validates policy (`maxSlotsPerBooking`, operating hours, notice period, same-date, no duplicates), inserts `AWAITING_PAYMENT_PROOF` booking (`slot_starts`, `expires_at` hold capped at earliest slot start) + active 1-hour `BOOKING` allocations per slot + hashed private token + audit event + `BOOKING_SUBMITTED` outbox event atomically. Sets `dv_booking_token` `HttpOnly` cookie.
- **Responses:** `201` (new booking), `200` (idempotent replay), `400 MAX_SLOTS_EXCEEDED` (includes `details.maxSlotsPerBooking` + `freshAvailability`), `409 SLOT_UNAVAILABLE` (includes `details.failedSlots` + `details.freshAvailability`), `409 IDEMPOTENCY_PAYLOAD_MISMATCH`.

### `POST /api/public/bookings/session`
Exchanges `{ token }` (extracted client-side from `/booking/access#<token>`) for a booking-scoped `HttpOnly` cookie `dv_booking_token`. Returns neutral `404 BOOKING_NOT_FOUND` if invalid, expired, or revoked.

### `DELETE /api/public/bookings/session`
Clears the `dv_booking_token` session cookie.

### `GET /api/public/bookings/status`
Requires valid `dv_booking_token` cookie or `Authorization: Bearer <token>`. Runs inline expiry check if hold elapsed and returns booking status, `timezone`, `expiresAtIso`, `paymentInstructions`, `paymentQrUrl`, `currentReceipt`, `canUploadReceipt`, `cancellationRequestedAtIso`, and `canRequestCancellation`.

### `POST /api/public/bookings/receipt`
Requires valid booking token. Multipart `formData` (`file`: PNG/JPEG/WEBP `<= 5 MB`, magic-byte verified; optional `paymentReference`). Stores bytes in `booking_receipts` (superseding prior `is_current` rows cleanly), transitions `AWAITING_PAYMENT_PROOF -> PENDING` (`expires_at = NULL`), preserves history when replacing while `PENDING`, audits `RECEIPT_UPLOADED`, and queues `RECEIPT_UPLOADED` + `RECEIPT_UPLOADED_ADMIN`.

### `GET /api/public/bookings/receipt?receiptId=<optional-uuid>`
Requires valid booking token scoped to that booking (returns `404` otherwise). Streams image binary with `Cache-Control: no-store, no-cache, must-revalidate, private` and `X-Content-Type-Options: nosniff`.

### `POST /api/public/bookings/cancel-request`
Requires valid booking token. Body: `{ note?: string }`. Idempotently records a player cancellation request prior to `startsAt`, queues admin notification, and retains the active allocation until an admin acts or an awaiting-receipt hold expires.

---

## Admin Endpoints
All endpoints under `/api/admin/*` (except `POST /api/admin/auth/login`) require an active, unrevoked, non-idle `dv_admin_session` cookie. All mutating requests (`POST`, `PATCH`, `DELETE`) additionally verify same-origin and double-submit `X-CSRF-Token` header matching `dv_admin_csrf` cookie.

- `POST /api/admin/auth/login` — `{ email, password }` -> sets `dv_admin_session` (`HttpOnly`) & `dv_admin_csrf`.
- `POST /api/admin/auth/logout` — revokes active DB session and clears cookies.
- `GET /api/admin/auth/me` — returns active admin identity and CSRF token.
- `GET /api/admin/overview` — returns operational metrics, outbox backlog age, and worker heartbeats.
- `GET /api/admin/bookings?date=YYYY-MM-DD&view=day|week&status=ALL&courtId=&search=` — returns calendar items, blocks, pending queue (nearest expiry first), and DB-accurate KPIs.
- `POST /api/admin/bookings` — creates an immediate `CONFIRMED` manual/walk-in booking with `{ courtId, slots, customerName, customerEmail, customerPhone }`.
- `GET /api/admin/bookings/:id` — returns booking details, customer contact, uploaded `receipts` history, notifications, and audit history.
- `GET /api/admin/bookings/:id/receipt?receiptId=<optional-uuid>` — streams private receipt screenshot for admin review (`Cache-Control: no-store, private`, `X-Content-Type-Options: nosniff`).
- `POST /api/admin/bookings/:id/confirm` — `{ rowVersion, overrideReason? }` -> confirms `PENDING` booking, or confirms unexpired `AWAITING_PAYMENT_PROOF` booking when `overrideReason` is provided (`BOOKING_CONFIRMED_WITHOUT_RECEIPT`).
- `POST /api/admin/bookings/:id/request-receipt` — `{ rowVersion, reason }` -> bounces `PENDING` booking back to `AWAITING_PAYMENT_PROOF` with a fresh hold deadline, keeps allocation active, and emails player (`RECEIPT_REUPLOAD_REQUESTED`).
- `POST /api/admin/bookings/:id/decline` — `{ rowVersion, reason }` -> declines `AWAITING_PAYMENT_PROOF` or `PENDING` booking and releases hold.
- `POST /api/admin/bookings/:id/cancel` — `{ rowVersion, reason }` -> cancels `AWAITING_PAYMENT_PROOF`, `PENDING`, or `CONFIRMED` booking before start and releases allocation.
- `POST /api/admin/bookings/:id/reschedule` — `{ rowVersion, courtId, slots, reason }` -> atomically moves all 1-hour slot allocations (preserving old on failure; caps pending expiry at earliest new slot start).
- `POST /api/admin/bookings/:id/check-in` — `{ rowVersion }` -> records `checked_in_at` on `CONFIRMED` booking.
- `POST /api/admin/bookings/:id/undo-check-in` — `{ rowVersion, reason }` -> audited correction clearing `checked_in_at`.
- `POST /api/admin/bookings/:id/complete` — `{ rowVersion }` -> marks `CONFIRMED` booking `COMPLETED` after `endsAt`.
- `POST /api/admin/bookings/:id/no-show` — `{ rowVersion }` -> marks unchecked-in `CONFIRMED` booking `NO_SHOW` after `startsAt`, retaining allocation until `endsAt`.
- `GET/POST /api/admin/courts`, `PATCH /api/admin/courts/:id` — manage courts & weekly operating hours (rejects conflicts with `409 CONFIGURATION_CONFLICT`).
- `GET/POST /api/admin/blocks`, `DELETE /api/admin/blocks/:id` — manage dated blocked intervals.
- `GET/POST /api/admin/closures`, `DELETE /api/admin/closures/:id` — manage venue-wide or court-specific special closures.
- `GET/PATCH /api/admin/settings` — manage venue rules, `paymentInstructions`, and required `retentionDays` (default `30`, versions policy snapshots).
- `POST/DELETE /api/admin/settings/payment-qr` — upload custom payment QR screenshot (`<= 5 MB`) or reset to default `/gcash-reference.jpeg`.
- `GET /api/admin/retention` — returns active `retentionDays`, cutoff timestamp, eligible >cutoff record counts, total anonymized count, and latest `retention_runs` entry.
- `POST /api/admin/retention` — `{ dryRun?: boolean }` -> previews or executes in-place customer PII anonymization (`bookings`, `booking_receipts`, `booking_private_tokens`, `notification_outbox`) and logs a batch summary `audit_events` row.
- `GET /api/admin/notifications`, `POST /api/admin/notifications/:id/retry` — inspect email delivery failures and re-queue retries.
- `GET /api/admin/audit` — read append-only audit log entries.
