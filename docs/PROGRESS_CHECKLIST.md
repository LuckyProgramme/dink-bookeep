# DinkVision Court Booking — Requirements & Regression Traceability Checklist

## Functional Requirements (FR01–FR12)

| ID | Requirement | Key Implementation Files | Verification Evidence | Status |
|---|---|---|---|---|
| **FR01** | View availability (hours, closures, active courts, blocks, unexpired holds, 2h contiguous, focus refresh, zero PII) | `src/lib/booking/availability.ts`, `src/lib/booking/policy.ts`, `src/app/api/public/availability/route.ts`, `src/components/player/BookingFlow.tsx` | T01, T09, T11 (`tests/regression/t01-t12.test.ts`, `tests/e2e/app.spec.ts`) | Verified Passing |
| **FR02** | Submit request (server validation/normalization, international phone prefix, atomic booking/hold/audit/outbox, friendly conflict preserving inputs) | `src/lib/validation.ts`, `src/lib/booking/service.ts`, `src/app/api/public/bookings/route.ts`, `src/components/player/BookingFlow.tsx` | T02, T07, E2E conflict flow | Verified Passing |
| **FR03** | Recover submissions safely (idempotency key, payload hash verification, safe replay, reject changed payload) | `src/lib/booking/service.ts`, `supabase/migrations/0001_initial_schema.sql` (`idempotency_keys`) | T02, T12 | Verified Passing |
| **FR04** | View booking privately (unguessable hashed revocable token, fragment URL exchange -> scoped `HttpOnly` cookie, neutral 404, no-store) | `src/app/booking/access/page.tsx`, `src/app/booking/status/page.tsx`, `src/app/api/public/bookings/session/route.ts`, `src/lib/booking/service.ts` | T06, T09, E2E private status view | Verified Passing |
| **FR05** | Request cancellation (idempotent before start for Pending/Confirmed, notifies admin, retains allocation until admin acts or expiry) | `src/lib/booking/service.ts`, `src/app/api/public/bookings/cancel-request/route.ts`, `src/components/player/BookingStatusView.tsx` | T05, E2E cancellation request | Verified Passing |
| **FR06** | Receive updates (durable transactional outbox, SMTP/Resend adapters, bounded retries, stale suppression, admin visibility & retry) | `src/lib/email/{templates,provider}.ts`, `src/worker/{processor,index}.ts`, `src/components/admin/OverviewWorkspace.tsx` | T08, E2E Mailpit capture | Verified Passing |
| **FR07** | Authenticate staff (secure sessions, CSRF protection, no public signup, owner provisioning & password reset CLI) | `src/lib/auth/admin.ts`, `scripts/admin-cli.ts`, `src/app/admin/login/page.tsx`, `src/app/admin/(dashboard)/layout.tsx` | T06, E2E admin sign-in | Verified Passing |
| **FR08** | Review requests (pending queue ordered by nearest expiry, race-safe confirmation `now < expires_at`, decline with reason, version check) | `src/lib/booking/admin-service.ts`, `src/components/admin/BookingsWorkspace.tsx`, `src/components/admin/BookingDetailModal.tsx` | T03, T05, E2E queue confirmation | Verified Passing |
| **FR09** | Manage schedule (manual walk-in booking, cancel & reschedule with reason, atomic move preserving old on failure, sorted court locks) | `src/lib/booking/admin-service.ts`, `src/components/admin/ManualBookingModal.tsx`, `src/components/admin/BookingDetailModal.tsx` | T04, T05, T07, E2E walk-in booking | Verified Passing |
| **FR10** | Configure courts & blocks (courts, weekly hours, special closures, dated blocks, conflict rejection & conflict listing, policy snapshots) | `src/lib/booking/config-service.ts`, `src/components/admin/CourtsWorkspace.tsx`, `src/components/admin/SettingsWorkspace.tsx` | T07, E2E disable-court conflict | Verified Passing |
| **FR11** | Record attendance (`checked_in_at` separate from status, `COMPLETED` after end, `NO_SHOW` after start retaining allocation until end, audited undo-check-in) | `src/lib/booking/admin-service.ts`, `src/components/admin/BookingDetailModal.tsx` | T10 | Verified Passing |
| **FR12** | Monitor operations (DB-matched selected-day KPIs, free courts with Manila time context, searchable references, delivery status, append-only audit log) | `src/lib/booking/admin-service.ts`, `src/lib/audit.ts`, `supabase/migrations/0001_initial_schema.sql`, `src/components/admin/OverviewWorkspace.tsx` | T10, E2E overview inspection | Verified Passing |

## Regression Tests (T01–T12)

| ID | Scenario | Automated Test File | Verification Status |
|---|---|---|---|
| **T01** | Availability filtering, closures, inactive courts, blocks, 2h contiguous, adjacent boundaries, zero PII | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T02** | 20 concurrent booking race, idempotency replay & changed payload rejection | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T03** | Confirm before/at/after expiry & confirm vs worker expiry race | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T04** | Reschedule to occupied interval, atomic move, cross-court deadlock avoidance | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T05** | Cancellation request retains allocation; decline/cancel/expiry release; duplicate action idempotency | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T06** | Auth/CSRF/token isolation across all admin & player routes; non-enumerable references | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T07** | Manual vs online race, block vs booking race, configuration conflict rejection | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T08** | Email provider failure/timeout/retry, visible failure, retry recovery, stale suppression after cancellation | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T09** | Manila day boundaries, 30-day window, notice period, cross-midnight rejection independent of process TZ | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T10** | Check-in/completed/no-show guards, allocation retention on no-show, calendar counts, immutable audit log | `tests/regression/t01-t12.test.ts` | Passed (real Postgres `dinkvision_test`) |
| **T11** | Desktop (`1440px`), tablet (`768px`), mobile (`360px`), keyboard, offline, conflict, empty & WCAG 2.2 AA a11y journeys | `tests/e2e/app.spec.ts` | Passed (Playwright Chromium 159.0 + axe-core 4.14) |
| **T12** | Server/worker crash-restart retry & encrypted backup/isolated restore verification | `tests/regression/t01-t12.test.ts` & `scripts/restore-db.ts` | Passed (`dinkvision_restore_test`) |
