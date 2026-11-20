-- DinkVision Court Booking — Initial PostgreSQL / Supabase Migration
-- Enforces half-open interval exclusion at the database level and append-only audit logs.
-- Zero payment, pricing, billing, or receipt fields per PRD Section 1.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_status') THEN
    CREATE TYPE booking_status AS ENUM (
      'PENDING',
      'CONFIRMED',
      'DECLINED',
      'EXPIRED',
      'CANCELLED',
      'COMPLETED',
      'NO_SHOW'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_source') THEN
    CREATE TYPE booking_source AS ENUM (
      'GUEST_WEB',
      'ADMIN_MANUAL'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'allocation_kind') THEN
    CREATE TYPE allocation_kind AS ENUM (
      'BOOKING',
      'BLOCK'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_status') THEN
    CREATE TYPE notification_status AS ENUM (
      'PENDING',
      'RETRYING',
      'SENT',
      'FAILED',
      'SUPPRESSED'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_event_type') THEN
    CREATE TYPE notification_event_type AS ENUM (
      'BOOKING_SUBMITTED',
      'BOOKING_CONFIRMED',
      'BOOKING_DECLINED',
      'BOOKING_CANCELLED',
      'BOOKING_EXPIRED',
      'BOOKING_RESCHEDULED',
      'CANCELLATION_REQUESTED'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
  slot_interval_minutes INTEGER NOT NULL DEFAULT 60 CHECK (slot_interval_minutes > 0 AND 1440 % slot_interval_minutes = 0),
  min_duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (min_duration_minutes > 0),
  max_duration_minutes INTEGER NOT NULL DEFAULT 120 CHECK (max_duration_minutes >= min_duration_minutes),
  booking_window_days INTEGER NOT NULL DEFAULT 30 CHECK (booking_window_days >= 1 AND booking_window_days <= 365),
  min_notice_minutes INTEGER NOT NULL DEFAULT 60 CHECK (min_notice_minutes >= 0),
  hold_duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (hold_duration_minutes >= 1),
  approval_service_hours_note TEXT NOT NULL DEFAULT 'Requests are reviewed daily during venue operating hours (6:00 AM - 10:00 PM Asia/Manila).',
  admin_notification_email TEXT NOT NULL DEFAULT 'desk@dinkvision.local',
  retention_days INTEGER NULL CHECK (retention_days IS NULL OR retention_days >= 1),
  policy_version INTEGER NOT NULL DEFAULT 1,
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (min_duration_minutes % slot_interval_minutes = 0),
  CHECK (max_duration_minutes % slot_interval_minutes = 0)
);

CREATE TABLE IF NOT EXISTS venue_policy_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  policy_version INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (venue_id, policy_version)
);

CREATE TABLE IF NOT EXISTS admin_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_login_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  session_token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  user_agent TEXT NULL,
  ip_hash TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_active
  ON admin_sessions (admin_user_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS courts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  surface_label TEXT NOT NULL DEFAULT 'Indoor court',
  image_url TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (venue_id, name)
);

CREATE INDEX IF NOT EXISTS idx_courts_venue_order
  ON courts (venue_id, sort_order, name);

-- day_of_week follows JS/ISO convention: 0 = Sunday, 1 = Monday ... 6 = Saturday
CREATE TABLE IF NOT EXISTS court_weekly_hours (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  court_id UUID NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  is_open BOOLEAN NOT NULL DEFAULT true,
  open_time TIME NOT NULL DEFAULT '06:00:00',
  close_time TIME NOT NULL DEFAULT '22:00:00',
  CHECK (NOT is_open OR open_time < close_time),
  UNIQUE (court_id, day_of_week)
);

CREATE TABLE IF NOT EXISTS special_closures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  court_id UUID NULL REFERENCES courts(id) ON DELETE CASCADE,
  closure_date DATE NOT NULL,
  is_closed BOOLEAN NOT NULL DEFAULT true,
  open_time TIME NULL,
  close_time TIME NULL,
  reason TEXT NOT NULL,
  created_by_admin_id UUID NULL REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (is_closed = true AND open_time IS NULL AND close_time IS NULL)
    OR (is_closed = false AND open_time IS NOT NULL AND close_time IS NOT NULL AND open_time < close_time)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_special_closure_venue_date
  ON special_closures (venue_id, closure_date)
  WHERE court_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_special_closure_court_date
  ON special_closures (court_id, closure_date)
  WHERE court_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS court_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  court_id UUID NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by_admin_id UUID NULL REFERENCES admin_users(id) ON DELETE SET NULL,
  released_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (starts_at < ends_at)
);

CREATE INDEX IF NOT EXISTS idx_court_blocks_active_window
  ON court_blocks (court_id, starts_at, ends_at)
  WHERE is_active = true;

CREATE SEQUENCE IF NOT EXISTS booking_reference_seq START WITH 1001 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  court_id UUID NOT NULL REFERENCES courts(id) ON DELETE RESTRICT,
  reference TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status booking_status NOT NULL,
  source booking_source NOT NULL,
  expires_at TIMESTAMPTZ NULL,
  checked_in_at TIMESTAMPTZ NULL,
  cancellation_requested_at TIMESTAMPTZ NULL,
  cancellation_request_note TEXT NULL,
  decision_reason TEXT NULL,
  decided_by_admin_id UUID NULL REFERENCES admin_users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ NULL,
  policy_version INTEGER NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (starts_at < ends_at),
  CHECK (status <> 'PENDING' OR expires_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_bookings_court_window
  ON bookings (court_id, starts_at, ends_at);

CREATE INDEX IF NOT EXISTS idx_bookings_starts_status
  ON bookings (starts_at, status);

CREATE INDEX IF NOT EXISTS idx_bookings_pending_expiry
  ON bookings (expires_at)
  WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  court_id UUID NOT NULL REFERENCES courts(id) ON DELETE RESTRICT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  interval_range TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  kind allocation_kind NOT NULL,
  booking_id UUID NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  block_id UUID NULL REFERENCES court_blocks(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  released_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (starts_at < ends_at),
  CHECK (
    (kind = 'BOOKING' AND booking_id IS NOT NULL AND block_id IS NULL)
    OR (kind = 'BLOCK' AND block_id IS NOT NULL AND booking_id IS NULL)
  ),
  CONSTRAINT no_overlapping_active_allocations
    EXCLUDE USING gist (court_id WITH =, interval_range WITH &&)
    WHERE (is_active = true)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_allocation_per_booking
  ON allocations (booking_id)
  WHERE is_active = true AND booking_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_allocation_per_block
  ON allocations (block_id)
  WHERE is_active = true AND block_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_allocations_active_range
  ON allocations USING gist (court_id, interval_range)
  WHERE is_active = true;

CREATE TABLE IF NOT EXISTS booking_private_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_booking_private_tokens_booking
  ON booking_private_tokens (booking_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'GUEST_BOOKING_CREATE',
  payload_hash TEXT NOT NULL,
  booking_id UUID NULL REFERENCES bookings(id) ON DELETE SET NULL,
  response_status INTEGER NOT NULL,
  response_body JSONB NOT NULL,
  encrypted_token TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expires
  ON idempotency_keys (expires_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('GUEST', 'ADMIN', 'WORKER', 'SYSTEM')),
  actor_id UUID NULL,
  actor_label TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NULL,
  booking_id UUID NULL REFERENCES bookings(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  reason TEXT NULL,
  previous_value JSONB NULL,
  new_value JSONB NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_audit_events_occurred
  ON audit_events (occurred_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_events_booking
  ON audit_events (booking_id, occurred_at DESC, id DESC)
  WHERE booking_id IS NOT NULL;

CREATE OR REPLACE FUNCTION prevent_audit_events_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only; % is not permitted', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_events_immutable ON audit_events;
CREATE TRIGGER trg_audit_events_immutable
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_events_mutation();

CREATE TABLE IF NOT EXISTS notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  booking_version INTEGER NOT NULL,
  event_type notification_event_type NOT NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  payload JSONB NOT NULL,
  encrypted_private_url TEXT NULL,
  status notification_status NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ NULL,
  last_error TEXT NULL,
  provider_message_id TEXT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_due
  ON notification_outbox (next_attempt_at, created_at)
  WHERE status IN ('PENDING', 'RETRYING');

CREATE INDEX IF NOT EXISTS idx_notification_outbox_booking
  ON notification_outbox (booking_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_attempts (
  id BIGSERIAL PRIMARY KEY,
  outbox_id UUID NOT NULL REFERENCES notification_outbox(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SENT', 'FAILED', 'SUPPRESSED')),
  provider_message_id TEXT NULL,
  error_message TEXT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_attempts_outbox
  ON notification_attempts (outbox_id, attempt_number DESC);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket_key, window_start)
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_window
  ON rate_limit_buckets (window_start);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
  worker_name TEXT PRIMARY KEY,
  last_beat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'OK',
  details JSONB NOT NULL DEFAULT '{}'::jsonb
);
