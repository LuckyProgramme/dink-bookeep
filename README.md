# DinkVision Court Booking

One-venue, multi-court pickleball court reservation application built with Next.js, TypeScript, and PostgreSQL (Supabase-compatible SQL migrations), featuring guest court requests, temporary pending holds, authenticated staff management, durable email outbox processing, and database-enforced concurrency guarantees.

> **Payment receipt step:** Submitting a booking creates a temporary `AWAITING_PAYMENT_PROOF` court hold. Players view venue payment instructions and the GCash QR code (`/gcash-reference.jpeg` by default, customizable in `/admin/settings`) on `/booking/status` and upload a receipt screenshot (PNG, JPEG, or WEBP up to 4 MB) to advance into **Pending approval**. Pricing/checkout calculations and payment gateway webhooks are intentionally excluded.

## Brand Assets Notice
- Current wordmark files (`public/brand/dinkvision-wordmark.svg`, `public/brand/dinkvision-wordmark-dark.svg`) and facility images (`public/brand/hero-court.jpg`, `public/brand/court-01.jpg`, `public/brand/court-02.jpg`, `public/brand/court-03.jpg`) are **clearly documented temporary placeholders**.
- **How to swap before production launch:** Replace the SVG wordmarks and court photos in `public/brand/` keeping the same filenames (or update court `image_url` paths in `/admin/courts`).

## Prerequisites
- Node.js `v24.19.0+` and npm `11+`
- Docker Desktop (for local PostgreSQL 16.6 + Mailpit email capture)

## Local Setup & Startup

1. **Install dependencies (pinned exact versions in `package.json` & `package-lock.json`):**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   If `.env.local` does not exist yet, copy `.env.example` to `.env.local` and replace `CHANGE_ME` with your database password (for local `docker-compose.yml`, use `dinkvision_local_dev`) plus generated 64-hex keys:
   ```bash
   cp -n .env.example .env.local
   ```

3. **Start local PostgreSQL & Mailpit containers:**
   ```bash
   docker compose up -d
   docker compose ps
   ```
   - PostgreSQL listens on `localhost:54329` (`dinkvision_dev`, `dinkvision_test`, `dinkvision_load`, `dinkvision_restore_test`).
   - Mailpit SMTP listens on `localhost:1025`, Web Inbox UI on `http://localhost:8025`.

4. **Apply SQL migrations & seed sample data:**
   ```bash
   npm run db:migrate
   npm run db:migrate:test
   npm run db:migrate:load
   npm run db:seed
   ```
   - Local dev seed admin (local development ONLY): `admin@dinkvision.local` / `DinkAdmin!2026`.

5. **Provision or reset staff admin accounts safely (owner CLI):**
   Public admin registration is disabled. Use the owner CLI:
   ```bash
   npm run admin:provision -- --email staff@yourvenue.com --name "Venue Manager" --password "StrongPassword123!"
   npm run admin:reset-password -- --email staff@yourvenue.com --password "NewStrongPassword123!"
   ```
   Resetting a password immediately revokes all active admin sessions for that account.

6. **Run the application and durable background worker:**
   ```bash
   npm run dev:all
   ```
   Or in production mode:
   ```bash
   npm run build
   npm run start
   # In a second terminal:
   npm run worker
   ```
   - Player booking UI: `http://localhost:3000`
   - Admin dashboard: `http://localhost:3000/admin`
   - Mailpit local email capture inbox: `http://localhost:8025`

## Verification, Backup/Restore & Load/Soak Commands
```bash
npm run typecheck
npm run lint
npm run build
npm run email:verify            # Verify SMTP connection & auth (pass -- --to you@gmail.com to send test)
npm run test:regression        # T01-T10 & T12-T14 against real Postgres (dinkvision_test)
npm run test:e2e               # T11 + player-to-admin Playwright + axe-core AA + screenshots
npm run retention:run -- --dry-run  # Preview expired >30d customer records eligible for scrubbing
npm run retention:run          # Execute in-place customer PII anonymization sweep
npm run db:backup              # Encrypted pg_dump backup to backups/*.sql.enc
npm run db:restore             # Isolated restore + schema/constraint/auth verification
npm run db:seed:load           # 10 courts, 90 days, 10,800 bookings in dinkvision_load
npm run test:load -- --duration-sec=30 --clients=50
npm run test:soak -- --duration-sec=30
```

## Architecture Summary
- **Database & Concurrency (`supabase/migrations/0001_initial_schema.sql`):** Half-open `tstzrange(starts_at, ends_at, '[)')` intervals protected by PostgreSQL `btree_gist` exclusion constraint `EXCLUDE USING gist (court_id WITH =, interval_range WITH &&) WHERE (is_active = true)`, paired with deterministic sorted `SELECT ... FOR UPDATE` court locks (`src/lib/db/index.ts`) and inline expired-hold cleanup inside every write.
- **Private Booking Links (FR04):** High-entropy 256-bit tokens delivered via fragment URLs (`/booking/access#<token>`), stored SHA-256 hashed in `booking_private_tokens`, exchanged via `POST` into a booking-scoped `HttpOnly` cookie, and never exposed in server query logs or reference-only lookups.
- **Durable Worker (`src/worker/index.ts`):** Sweeps expired holds every 15s, processes transactional `notification_outbox` rows via `FOR UPDATE SKIP LOCKED` with bounded exponential backoff, suppresses stale confirmations after state transitions, and records heartbeats in `worker_heartbeats`.
- **Email Providers (`src/lib/email/provider.ts`):** Standard SMTP via Nodemailer (`SmtpEmailProvider`) configured for Gmail SMTP (`smtp.gmail.com` with App Password) in production or Mailpit (`localhost:1025`) locally.
