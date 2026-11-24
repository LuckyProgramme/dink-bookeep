-- v1.1 Payment Receipt Upload Step (before Pending Approval) — Enum extensions
-- Separated into its own migration transaction so PostgreSQL commits new enum values
-- before 0003 references them in CHECK constraints and partial indexes.

ALTER TYPE booking_status ADD VALUE IF NOT EXISTS 'AWAITING_PAYMENT_PROOF' BEFORE 'PENDING';

ALTER TYPE notification_event_type ADD VALUE IF NOT EXISTS 'RECEIPT_UPLOADED';
ALTER TYPE notification_event_type ADD VALUE IF NOT EXISTS 'RECEIPT_UPLOADED_ADMIN';
ALTER TYPE notification_event_type ADD VALUE IF NOT EXISTS 'RECEIPT_REUPLOAD_REQUESTED';
