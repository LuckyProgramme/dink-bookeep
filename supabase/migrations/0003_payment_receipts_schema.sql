-- v1.1 Payment Receipt Upload Step — Schema, venue payment instructions/QR, and receipt storage

-- 1. Replace old PENDING expiry CHECK constraint so auto-expiry applies to AWAITING_PAYMENT_PROOF
--    while receipt-uploaded PENDING bookings remain safely held for manual admin review.
DO $$
DECLARE
  con_rec RECORD;
BEGIN
  FOR con_rec IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'bookings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%expires_at IS NOT NULL%'
  LOOP
    EXECUTE format('ALTER TABLE bookings DROP CONSTRAINT %I', con_rec.conname);
  END LOOP;
END $$;

ALTER TABLE bookings
  ADD CONSTRAINT chk_awaiting_payment_proof_has_expiry
  CHECK (status <> 'AWAITING_PAYMENT_PROOF' OR expires_at IS NOT NULL);

DROP INDEX IF EXISTS idx_bookings_pending_expiry;

CREATE INDEX IF NOT EXISTS idx_bookings_hold_expiry
  ON bookings (expires_at)
  WHERE status IN ('AWAITING_PAYMENT_PROOF', 'PENDING') AND expires_at IS NOT NULL;

-- 2. Venue payment instructions and optional custom QR image (defaults to /gcash-reference.jpeg)
ALTER TABLE venues
  ADD COLUMN IF NOT EXISTS payment_instructions TEXT NOT NULL
    DEFAULT 'Scan the GCash QR code below to send your court reservation payment. Include your booking reference (e.g. DV-01001) in the transfer note, then upload a clear screenshot of your receipt below to submit for admin approval.',
  ADD COLUMN IF NOT EXISTS payment_qr_url TEXT NULL DEFAULT '/gcash-reference.jpeg',
  ADD COLUMN IF NOT EXISTS payment_qr_mime TEXT NULL,
  ADD COLUMN IF NOT EXISTS payment_qr_data BYTEA NULL,
  ADD COLUMN IF NOT EXISTS payment_qr_updated_at TIMESTAMPTZ NULL;

UPDATE venues
SET payment_qr_url = '/gcash-reference.jpeg'
WHERE payment_qr_url IS NULL AND payment_qr_data IS NULL;

-- 3. Private payment receipt storage (PNG, JPEG, WEBP up to 5 MB) with full upload history
CREATE TABLE IF NOT EXISTS booking_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  is_current BOOLEAN NOT NULL DEFAULT true,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  sha256_hex TEXT NOT NULL,
  payment_reference TEXT NULL,
  file_data BYTEA NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_current_receipt_per_booking
  ON booking_receipts (booking_id)
  WHERE is_current = true;

CREATE INDEX IF NOT EXISTS idx_booking_receipts_booking
  ON booking_receipts (booking_id, uploaded_at DESC);
