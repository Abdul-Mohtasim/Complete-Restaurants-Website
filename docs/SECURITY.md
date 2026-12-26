# Security baseline

The platform is not production-ready until the controls below are implemented and tested.

## Required controls

- Hash passwords with Argon2id or a reviewed bcrypt configuration.
- Use short-lived access tokens and rotating, hashed refresh sessions.
- Validate every request with Zod and cap request body sizes.
- Apply Helmet, strict CORS, rate limits, and safe error responses.
- Enforce ownership checks for customer data and permission checks for staff actions.
- Scope every staff query and mutation to the authenticated user's restaurant.
- Require delivery staff to own an assignment before they can change its order status.
- Validate order and delivery status transitions server-side and record status events, notifications, and audit logs.
- Keep payment collection hosted or tokenized. Never store card numbers or CVV data.
- Verify provider webhook signatures and deduplicate provider event IDs.
- Use idempotency keys for order creation, payment creation, and refunds.
- Keep the sandbox payment provider disabled in production and require a configured webhook secret.
- Keep Safepay merchant credentials and webhook secrets server-side. Never expose them to the browser or commit them to source control.
- Use Safepay hosted checkout so raw card numbers and CVV data never enter this application.
- Verify `x-sfpy-signature` with HMAC-SHA512 over the exact raw request body before parsing or processing an event.
- Confirm Safepay payments only from a verified webhook or a trusted server-side status lookup. Never trust the browser redirect.
- Bind the Safepay tracker to the local payment, order metadata, PKR amount, and currency before confirmation.
- Deduplicate provider events and make payment intent creation idempotent.
- Restrict logs to operational data and redact addresses, phone numbers, tokens, and payment payloads.
- Record refunds, role changes, status overrides, and settings changes in audit logs.
- Store only a SHA-256 hash of each staff invite token. Invites expire, are single-use, and are revoked when a newer invite is created for the same address.
- Allow only administrators to create invites or change staff roles and status. Staff activation creates a fresh bcrypt password hash and revokes no existing customer account.
- Validate uploaded file type, size, dimensions, and storage destination.
- Test unauthorized access, token replay, role escalation, malformed input, webhook forgery, amount mismatch, currency mismatch, duplicate events, and rate limits.

The catalog, authentication, cart, checkout, staff invite and activation flow, staff operations, notification records, sandbox payment flow, and Safepay adapter are development foundations. Socket.IO connections require the same short-lived access token used by the HTTP API, and inactive users are rejected. User, restaurant, and staff rooms are scoped separately, and customer events exclude staff-only customer and assignment data. The fifteen-second staff polling interval remains as a reconnect and server-restart fallback. Safepay is not production-ready until merchant credentials, dashboard webhook registration, provider contract confirmation, refund behavior, rate limiting, audit coverage, deployment controls, and full security acceptance tests are complete.
