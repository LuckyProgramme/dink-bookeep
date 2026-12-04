# Future Improvement: SMTP & Email Provider Migration

## Overview

DinkVision Court Booking currently supports two email delivery adapters in [`src/lib/email/provider.ts`](../src/lib/email/provider.ts):

- **`resend`** (`ResendEmailProvider`, recommended default in [`.env.example`](../.env.example))
- **`smtp`** (`SmtpEmailProvider` via `nodemailer`)

---

## Resend.com Free Tier Limits

When running on **Resend.com's Free Tier**, the following sending quotas apply:

| Quota | Limit |
|---|---|
| **Daily limit** | **100 emails / day** |
| **Monthly threshold** | **3,000 emails / month** |

---

## Operational Impact on DinkBooking

A single court reservation can trigger multiple transactional emails across its lifecycle:

1. `BOOKING_SUBMITTED` (player acknowledgment + private status link)
2. `RECEIPT_UPLOADED` (player confirmation of receipt upload)
3. `RECEIPT_UPLOADED_ADMIN` (staff alert)
4. `BOOKING_CONFIRMED` / `BOOKING_DECLINED` / `BOOKING_CANCELLED` / `BOOKING_EXPIRED` / `BOOKING_RESCHEDULED` (player status update)
5. `CANCELLATION_REQUESTED` (staff alert, if requested)

At roughly **3–4 emails per booking**, the **100 emails/day** limit caps normal operations at approximately **25–33 bookings per day**. Once exceeded:

- Resend API calls will fail with rate/quota errors.
- [`runOutboxCycle`](../src/worker/processor.ts) will retry failed items with exponential backoff up to `WORKER_MAX_ATTEMPTS` (default `5`) and then mark them `FAILED` in `notification_outbox`.
- Players will not receive email updates until quota resets or an admin manually retries them from `/admin`.

---

## Recommended Future Improvements

1. **Switch to a dedicated SMTP provider or paid tier before scaling:**
   - Update `.env` / deployment environment variables to use `EMAIL_PROVIDER=smtp` with a higher-volume transactional email service (e.g., Amazon SES, Postmark, SendGrid, or Mailgun), or upgrade the Resend plan.
   - No code changes are required to switch to SMTP—configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`.
2. **Quota & Failure Alerting:**
   - Monitor `failedNotifications` and `outboxBacklogAlert` (`> 5 minutes`) in [`getAdminOverview`](../src/lib/booking/admin-service.ts) so staff are alerted immediately if daily/monthly thresholds are hit.
