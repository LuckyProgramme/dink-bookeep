# DinkVision Court Booking — Operations, Monitoring & Recovery Runbook

## 1. Service Components & Health Checks
- **Web Application:** `GET /api/health` verifies database connectivity and reports worker heartbeat age.
- **Durable Background Worker:** `npm run worker` (`src/worker/index.ts`) sweeps expired holds every `WORKER_EXPIRY_INTERVAL_MS` (default 15s), polls `notification_outbox` every `WORKER_OUTBOX_INTERVAL_MS` (default 5s), cleans up expired idempotency tokens/rate buckets, and updates `worker_heartbeats`.
- **Fail-safe during worker outage:** Availability reads ignore holds with `expires_at <= now()`, and every booking/admin write executes `expireDuePendingBookingsForCourts` under lock so expired holds never block valid bookings even if the worker stops.

## 2. Alerting Thresholds (PRD Section 9)
Admin Overview (`/admin/overview`) surfaces live banners for:
1. **Worker Heartbeat Stale:** `now - last_beat_at > 90 seconds`. Action: inspect worker process logs and restart `npm run worker`.
2. **Oldest Pending Outbox Age > 5 Minutes:** `oldestPendingOutboxAgeSeconds > 300`. Action: inspect SMTP / Resend connectivity, credentials, and worker queue depth.
3. **Failed Notification Deliveries:** `notification_outbox.status = 'FAILED'` (`attempts >= max_attempts`). Action: verify email provider health, inspect `last_error` in `/admin/overview`, and trigger **Retry** per event.
4. **Retention Policy Unset:** `venues.retention_days IS NULL`. Action: venue owner sets retention days in `/admin/settings` prior to public launch.

## 3. Staff Provisioning & Emergency Password Recovery
Public admin signup does not exist. Use server/CLI access:
```bash
# Provision new staff account
npm run admin:provision -- --email manager@venue.com --name "Manager" --password "StrongPassword123!"

# Emergency password reset (automatically revokes all active sessions)
npm run admin:reset-password -- --email manager@venue.com --password "NewStrongPassword123!"
```

## 4. Database Migration Strategy (Forward-Fix & Rollback)
- Migrations in `supabase/migrations/` are numbered sequentially (`0001_...sql`), wrapped in transactions, and recorded in `schema_migrations`.
- **Preferred production recovery:** Forward-fix migration (`0002_...sql`) after validating against an isolated staging restore (`dinkvision_restore_test`).
- **Pre-migration rollback plan:** Always take an encrypted backup (`npm run db:backup`) immediately prior to any production schema deployment. If a breaking migration must be rolled back, restore the pre-deployment encrypted snapshot into a clean database and switch `DATABASE_URL` atomically.

## 5. Encrypted Backups & Restore Procedure (Target: RPO <= 24h, RTO <= 4h)
- **Create encrypted daily backup (AES-256-GCM + SHA-256):**
  ```bash
  npm run db:backup
  ```
  Writes `backups/dinkvision_<db>_<timestamp>.sql.enc` and `.sha256`. Store backups and `BACKUP_ENCRYPTION_KEY` in separate secret/object storage locations in production.
- **Rehearse / perform isolated restore:**
  ```bash
  npm run db:restore -- --file backups/<backup-file>.sql.enc
  ```
  Restores into an isolated database (`dinkvision_restore_test`), verifies `venues`, `courts`, `bookings`, `allocations`, `admin_users`, and `audit_events` counts, checks `no_overlapping_active_allocations` GiST exclusion constraint and `trg_audit_events_immutable` trigger, and verifies admin login credentials against restored `admin_users`.

## 6. Crash / Restart Recovery
- All multi-table mutations (`bookings`, `allocations`, `booking_private_tokens`, `audit_events`, `notification_outbox`) execute inside single ACID PostgreSQL transactions. Uncommitted writes roll back automatically on process crash.
- Client retries with the same `Idempotency-Key` safely return the original outcome without duplicating bookings or emails.
- Restarting `npm run worker` immediately resumes expired-hold sweeps and retries any in-flight leased `notification_outbox` items once their 60s lease elapses.
