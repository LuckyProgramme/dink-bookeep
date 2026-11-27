-- v1.2 Customer Data Retention Job (30-day default in-place PII anonymization)

-- 1. Backfill unset venue retention_days to 30 and enforce positive bounds (1..3650 days)
UPDATE venues
SET retention_days = 30
WHERE retention_days IS NULL;

DO $$
DECLARE
  con_rec RECORD;
BEGIN
  FOR con_rec IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'venues'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%retention_days%'
  LOOP
    EXECUTE format('ALTER TABLE venues DROP CONSTRAINT %I', con_rec.conname);
  END LOOP;
END $$;

ALTER TABLE venues
  ALTER COLUMN retention_days SET DEFAULT 30,
  ALTER COLUMN retention_days SET NOT NULL;

ALTER TABLE venues
  ADD CONSTRAINT chk_venues_retention_days_bounds
  CHECK (retention_days >= 1 AND retention_days <= 3650);

-- 2. Track booking anonymization timestamp and index un-anonymized historical bookings
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS anonymized_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_bookings_retention_due
  ON bookings (venue_id, ends_at)
  WHERE anonymized_at IS NULL;

-- 3. Durable retention job execution history
CREATE TABLE IF NOT EXISTS retention_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  trigger_source TEXT NOT NULL CHECK (trigger_source IN ('WORKER', 'ADMIN', 'CLI')),
  triggered_by_label TEXT NOT NULL,
  retention_days INTEGER NOT NULL CHECK (retention_days >= 1),
  cutoff_at TIMESTAMPTZ NOT NULL,
  bookings_anonymized INTEGER NOT NULL DEFAULT 0 CHECK (bookings_anonymized >= 0),
  receipts_deleted INTEGER NOT NULL DEFAULT 0 CHECK (receipts_deleted >= 0),
  tokens_deleted INTEGER NOT NULL DEFAULT 0 CHECK (tokens_deleted >= 0),
  notifications_scrubbed INTEGER NOT NULL DEFAULT 0 CHECK (notifications_scrubbed >= 0),
  duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  ran_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_retention_runs_ran_at
  ON retention_runs (ran_at DESC);
