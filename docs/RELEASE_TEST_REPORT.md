# DinkVision Court Booking — Release Test Report

- **Tested Application Commit:** `ae39ef56931a3132e3981a552481342b889015c9` (`ae39ef5`)
- **Report Date:** 2026-11-27 (`Asia/Manila`)
- **Environment:**
  - OS: Windows (`win32-x64`)
  - Node.js: `v24.19.0` • npm: `11.17.0`
  - Docker: `dinkvision-postgres` (`16.6-alpine`) & `dinkvision-mailpit` (`v1.22.3`) running locally via `docker-compose.yml`
  - PostgreSQL: `16.6` (`postgres:16.6-alpine`, `max_connections=200`, `btree_gist` + `pgcrypto` enabled)
  - Email Capture: Mailpit `axllent/mailpit:v1.22.3` (`localhost:1025` SMTP / `localhost:8025` Web & HTTP API)
  - Next.js: `16.4.6` • TypeScript: `6.0.3` • Vitest: `5.1.1` • Playwright: `1.65.1` (`Chromium 159.0.8154.6`) • `@axe-core/playwright`: `4.14.0`
- **Known Architectural Deviations / Assumptions:**
  - Local PostgreSQL runs in Docker Compose (`dinkvision_dev`, `dinkvision_test`, `dinkvision_load`, `dinkvision_restore_test`) using Supabase-compatible pure SQL migrations (`supabase/migrations/0001_initial_schema.sql` through `0004_customer_data_retention.sql`) and custom PostgreSQL-backed admin sessions (`admin_users` / `admin_sessions`) rather than cloud Supabase GoTrue.
  - Brand SVG wordmarks and court/hero images in `public/brand/` are documented temporary placeholders; the default payment QR image is `public/gcash-reference.jpeg` (customizable via `/admin/settings`).
  - Guest booking requests start as `AWAITING_PAYMENT_PROOF` with a temporary court hold; uploading a validated payment receipt screenshot (PNG/JPEG/WEBP, up to 5 MB) on `/booking/status` transitions the booking to `PENDING` ("Pending approval") and clears `expires_at` (`NULL`) so paid submissions never auto-expire. Admin manual walk-in bookings (`ADMIN_MANUAL`) skip receipts and save directly as `CONFIRMED`.
  - Customer Data Retention defaults to **30 days** (`venues.retention_days` `NOT NULL DEFAULT 30`), running automatically in `npm run worker` (on startup + hourly), via `npm run retention:run`, or via `/admin/settings` and `/admin/overview` to scrub customer PII, receipts, private tokens, and outbox payloads in place after `ends_at + retention_days`.

---

## Executed Checks & Measured Results

| Check | Scope / Command | Outcome | Timing / Measured Metrics |
|---|---|---|---|
| Type checking | `npm run typecheck` (`tsc --noEmit`) | **Passed** | Exit 0; 0 errors |
| Linting | `npm run lint` (`eslint .`) | **Passed** | Exit 0; 0 errors, 0 warnings |
| Production build | `npm run build` (`next build --webpack`) | **Passed** | Exit 0; all player, admin, and 38 API routes compiled cleanly |
| Migrations | `npm run db:migrate`, `db:migrate:test`, `db:migrate:load` | **Passed** | Exit 0; `0004_customer_data_retention.sql` applied cleanly across `dev`, `test`, and `load` |
| Retention CLI dry-run | `npm run retention:run -- --dry-run` (`dinkvision_dev`) | **Passed** | Exit 0 (`98ms`): `retentionDays=30`, `bookingsAnonymized=1`, `receiptsDeleted=1`, `tokensDeleted=1` (zero DB mutations) |
| Real-PostgreSQL regression suite (`T01–T10`, `T12–T14`) | `npm run test:regression` (`vitest run` against `dinkvision_test`) | **Passed (13/13)** | `13.17s` total (`12298ms` test execution): T01 (`551ms`), T02 (`1028ms`), T03 (`693ms`), T04 (`754ms`), T05 (`677ms`), T06 (`840ms`), T07 (`659ms`), T08 (`656ms`), T09 (`548ms`), T10 (`592ms`), T12 (`3608ms`), T13 (`885ms`), T14 (`731ms`) |
| Browser E2E, Mailpit & WCAG 2.2 AA (`T11`) | `E2E_BASE_URL=http://127.0.0.1:3010 npm run test:e2e` (Playwright Chromium `1440px`, `768px`, `360px` + `@axe-core/playwright` against production `next start -p 3010` + `npm run worker` isolated on `dinkvision_test`) | **Passed (1/1 full matrix)** | `19.2s` test (`21.1s` total): 0 horizontal overflow (`<= 1px`), 0 critical/serious axe AA violations across player booking, GCash receipt upload/preview, admin receipt modal, Operations Overview retention summary, and `/admin/settings` Customer Data Retention preview & QR controls |
| Encrypted backup & isolated restore rehearsal | `npm run db:backup` + `npm run db:restore` (`dinkvision_dev` -> `dinkvision_restore_test`) | **Passed** | Backup: `404ms` (`788,898 B` plaintext -> `788,934 B` AES-256-GCM). Restore & verification: `2021ms` (`venues=1`, `courts=3`, `bookings=13`, `bookingReceipts=3`, `retentionRuns=0`, `allocations=10`, `adminUsers=2`, `auditEvents=13`, `ExclusionConstraint=true`, `AuditTrigger=true`, `AdminAuthVerified=true`) |
| 10-court / 90-day / 10,800-booking load test (30m full target) | `LOAD_BASE_URL=http://127.0.0.1:3011 npx tsx scripts/load-test.ts --duration-sec=1800 --clients=50` | **Passed** | Exit 0 (`20:55–21:25` `2026-11-28`): `116,255` requests, `20` created, `23,217` expected `409`s, `0` unexpected `5xx` (`0%` error rate), Read p50=`604.6 ms` / p95=`809.4 ms`, Write p50=`861.4 ms` / p95=`1501 ms`, `0` overlapping active allocations |
| Cross-browser & emulated device matrix (`7/7` engines/profiles) | `npx playwright test -c playwright.crossbrowser.config.ts` | **Passed (7/7)** | `1.2m` total: Desktop Chromium (`7.6s`), Edge (`6.9s`), Firefox `159.0` (`10.2s`), WebKit Safari `27.2` (`13.9s`), Pixel 7 Android Chrome (`8.0s`), iPhone 14 iOS Safari (`8.7s`), iPad gen 7 Tablet Safari (`8.3s`); `0` overflow & `0` serious/critical axe AA violations |
| 12-hour soak test (full target `--duration-sec=43200`) | `npx tsx scripts/soak-test.ts --duration-sec=43200` | **Partial (Stopped at 6,303s)** | Run #2 reached `6,303s` (`29,071` cycles, `29,071` creates, `9,691` confirms, `9,690` declines, `19,381` cancels, `0` unexpected errors, `183.9 MB` steady RSS) before host stopped at `2026-11-29T00:24+08:00` |

---

## Visual Evidence Screenshots
- `docs/screenshots/01-player-desktop-1440.png` — Player booking desktop (`1440x900`)
- `docs/screenshots/02-player-mobile-360.png` — Player booking mobile (`360x800`)
- `docs/screenshots/03-player-pending-status-mobile.png` — Private status page `Pending approval` mobile after receipt upload (`360x800`)
- `docs/screenshots/04-player-conflict-state.png` — Conflict error preserving typed contact details
- `docs/screenshots/05-admin-bookings-desktop-1440.png` — Admin calendar & pending queue with receipt thumbnails and awaiting-receipt states (`1440x900`)
- `docs/screenshots/06-admin-bookings-mobile-360.png` — Admin mobile agenda & queue (`360x800`)
- `docs/screenshots/07-admin-courts-blocks-conflict.png` — Court deactivation conflict resolution list
- `docs/screenshots/08-admin-overview-notifications-audit.png` — Operations overview with 30-day retention status banner, outbox & append-only audit log (`CUSTOMER_DATA_RETENTION_SWEEP`)
- `docs/screenshots/09-player-awaiting-receipt-status.png` — Private status page `Awaiting payment receipt` showing GCash QR, payment instructions, countdown, and upload form (`1440x900`)
- `docs/screenshots/10-admin-receipt-review-modal.png` — Admin `BookingDetailModal` showing full receipt preview, metadata, and review actions (`1440x900`)
- `docs/screenshots/11-admin-settings-retention-qr.png` — Admin Venue Settings showing 30-day Customer Data Retention Job status, dry-run preview, and Payment QR controls (`1440x900`)

---

## Unresolved Defects & Pending Release Gates
- **Unresolved Critical/High Defects:** None observed in implemented scope (`0`).
- **Pending / Unverified Release Gates (Required before production launch):**
  1. **Full 12-Hour Soak Test:** Reached `6,303s` (~1h 45m, `29,071` cycles, `0` unexpected errors, flat `183.9 MB` RSS) before host sleep/shutdown at `2026-11-29T00:24+08:00`; run an uninterrupted 43,200-second run (`npm run test:soak -- --duration-sec=43200`) with sleep disabled prior to launch.
  2. **Physical Device Hardware Matrix:** Emulated cross-browser & device checks (`Chromium`, `Edge`, `Firefox`, `Desktop Safari`, `Pixel 7`, `iPhone 14`, `iPad gen 7`) passed `7/7`. Real physical hardware checks (iPhone Safari, Android Chrome, venue tablet, macOS Safari) remain tracked in `user testing/Venue Pilot & Final Sign Off.md`.
  3. **Production Assets & Configuration:** Replace temporary files listed in `public/unfinished.md` (`public/brand/*`) and configure production DB/SMTP/backup secrets and final venue schedule/settings.
  4. **Venue Pilot Acceptance:** On-site pilot walkthrough of all PRD scenarios by venue staff in `user testing/Venue Pilot & Final Sign Off.md` has not yet occurred.
