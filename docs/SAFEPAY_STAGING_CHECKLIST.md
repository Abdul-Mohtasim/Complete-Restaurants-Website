# Safepay Staging Checklist

This checklist uses only behavior already implemented in the repository. Do not add undocumented Safepay fields, URLs, or signature rules until the official Safepay merchant contract confirms them.

## Private configuration

Set these values through the staging secret manager. Do not commit them or expose them to the browser:

- `PAYMENT_PROVIDER=safepay`
- `SAFEPAY_API_BASE_URL`
- `SAFEPAY_MERCHANT_API_KEY`
- `SAFEPAY_WEBHOOK_SECRET`
- `SAFEPAY_SUCCESS_URL`
- `SAFEPAY_CANCEL_URL`
- `DATABASE_URL`
- `REDIS_URL`
- `JWT_ACCESS_SECRET`
- `JWT_REFRESH_SECRET`

The return URLs must use the real staging HTTPS origin. The API validates that production configuration is not local, uses HTTPS, and includes the required Safepay settings.

## Provider-side setup

1. Confirm the official Safepay API base URL and hosted-checkout contract with the merchant dashboard or official documentation.
2. Register the public HTTPS endpoint `/api/v1/payments/webhooks/safepay` in the Safepay dashboard.
3. Confirm the exact webhook signature header and HMAC-SHA512 signing secret.
4. Confirm the tracker, token, amount, currency, state, and metadata fields used by the merchant account.
5. Confirm refund and cancellation behavior before enabling customer-facing refund workflows.

## Acceptance cases

Run these against the deployed HTTPS staging API. Never treat the browser redirect as payment confirmation.

- Create one card payment intent and confirm the response has a hosted checkout URL.
- Repeat the same idempotency key and confirm the same local payment is returned.
- Complete a successful hosted checkout and verify the signed webhook changes the payment to `PAID` and the order to `CONFIRMED`.
- Replay the same webhook and verify it is reported as a duplicate without creating a second event.
- Send an invalid signature and verify HTTP 400 with no payment state change.
- Send an amount mismatch and verify HTTP 400 with no order confirmation.
- Send a currency mismatch and verify HTTP 400 with no order confirmation.
- Send a successful event that has not reached the provider's completed state and verify it is rejected.
- Exercise the provider's failed-payment event and verify the order remains unconfirmed.
- Confirm webhook requests retain correlation IDs and security headers.

## Evidence to retain

- Staging deployment identifier and timestamp.
- Redacted request and response status records.
- Webhook event IDs and duplicate-event result.
- Payment and order status before and after each case.
- No secret values, raw card data, or full webhook payloads.
