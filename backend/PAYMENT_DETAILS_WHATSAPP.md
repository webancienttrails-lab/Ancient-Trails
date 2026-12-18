# Admin booking payment details

The admin booking form labels its existing `razorpay` and `bank_transfer` choices **Send QR / UPI** and **Send Bank Details**. Both submit the approved MSG91 Utility template `ancient_trails_payment_details` after the booking has been saved. These admin actions do not open checkout, generate bank identifiers, record money, or confirm payment. Cash/Cheque processing and customer checkout/provider verification continue through their existing flows.

The template must have these approved text body variables, in order:

1. Customer name from the saved lead traveller.
2. Booking reference (database booking ID only if no reference exists).
3. Payable amount calculated from the saved booking's Advance/Full selection and outstanding balance.

Any QR artwork or static bank instructions must already be part of the approved template. This integration does not create a QR code or modify the approved template.

Use the existing backend environment configuration: `MSG91_AUTH_KEY`, `MSG91_WHATSAPP_INTEGRATED_NUMBER`, `MSG91_WHATSAPP_TEMPLATE_LANGUAGE`, and, when required by the account, `MSG91_WHATSAPP_TEMPLATE_NAMESPACE`. The existing optional `MSG91_WHATSAPP_BASE_URL` is reused. Keep credentials in backend environment variables; do not put them in frontend/admin bundles or commit them.

The admin must obtain explicit customer consent and check the form's transactional WhatsApp checkbox. Consent is stored on the booking as `whatsappTransactionalConsent` (default false), `whatsappTransactionalConsentAt`, and `whatsappTransactionalConsentSource`. Marketing consent is never used. Existing bookings are not retroactively opted in.

Saving an eligible admin booking attempts one automatic notification. An atomic claim prevents concurrent/repeated automatic sends. Failures/timeouts are recorded and are not automatically retried, because MSG91 may already have accepted an ambiguous request. The existing admin send CTAs permit explicit resends; neither choosing a payment method nor choosing Advance/Full sends a message by itself.

The existing booking POST/PATCH APIs return `paymentDetailsWhatsapp`. The existing `POST /api/admin/bookings/:id/final-payment-whatsapp` API also accepts `{ "paymentDetails": true, "whatsappTransactionalConsent": true, "paymentOption": "advance" }` for sending saved booking details. Requests without this discriminator retain the original final-payment-link behavior. No new endpoint is introduced.

`paymentDetailsWhatsapp` stores submission status, MSG91 request ID as `messageId`, attempt/success timestamps, and up to 50 sanitized failure records. A `sent` status means MSG91 accepted the submission; it does not assert handset delivery. Sending never changes paid amounts, payment status, receipt history, or seat reservations. Existing verification and receipt workflows remain responsible for payment settlement.

Run the focused notification tests without contacting live services:

```powershell
node --require ./tests/helpers/production-safety.cjs --import tsx --test tests/payment-details-whatsapp.test.cjs tests/payment-details-notifications.test.cjs
```
