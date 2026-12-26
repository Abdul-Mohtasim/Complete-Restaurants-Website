# API conventions

All endpoints use the `/api/v1` prefix and return JSON. Error responses use this shape:

```json
{
  "error": "Readable summary",
  "details": {}
}
```

## Foundation endpoints

- `GET /api/v1/health` checks process health and verifies the PostgreSQL connection.
- `GET /api/v1/catalog` returns available products and restaurant metadata from PostgreSQL.
- `POST /api/v1/orders/preview` validates product IDs and quantities, reloads current prices from PostgreSQL, and recalculates a preview subtotal on the server.

## Local database commands

Run these commands from the repository root after PostgreSQL is available:

- `npm run db:generate` generates the Prisma client.
- `npm run db:push` applies the current schema to a development database.
- `npm run db:seed` inserts or updates the local restaurant catalog.
- `npm run db:migrate` creates a named migration for a shared environment.

## Authentication endpoints

- `POST /api/v1/auth/register` creates a customer account and returns a short-lived access token.
- `POST /api/v1/auth/login` validates credentials and rotates a secure refresh session cookie.
- `POST /api/v1/auth/refresh` rotates the refresh session and returns a new access token.
- `POST /api/v1/auth/logout` revokes the current refresh session.
- `POST /api/v1/auth/staff-invites/accept` consumes a one-time staff invite and creates the staff account with a new password.
- `GET /api/v1/auth/me` returns the authenticated customer and requires `Authorization: Bearer <access-token>`.

Refresh tokens are opaque, hashed before storage, rotated on use, and delivered through an HTTP-only cookie. Access tokens expire after fifteen minutes. Customer registration requires the seeded `CUSTOMER` role.

## Cart endpoints

- `GET /api/v1/cart` returns the current guest or customer cart and creates an HTTP-only guest session cookie when needed.
- `POST /api/v1/cart/items` adds an available product and recalculates the subtotal from PostgreSQL prices.
- `PATCH /api/v1/cart/items/:id` changes a cart item quantity. A quantity of zero removes the item.
- `DELETE /api/v1/cart/items/:id` removes an owned cart item.
- `POST /api/v1/cart/merge` requires authentication and merges the guest session into the customer cart transactionally.

## Checkout and order endpoints

The first checkout slice requires an authenticated customer. It recalculates prices from PostgreSQL and never trusts totals supplied by the browser.

- `GET /api/v1/addresses` returns the signed-in customer's saved addresses.
- `POST /api/v1/addresses` creates a saved address for the signed-in customer.
- `POST /api/v1/checkout/preview` validates delivery or pickup details and returns server-calculated subtotal, tax, delivery fee, and total without creating an order.
- `POST /api/v1/orders` creates a pending order and item price snapshots in one transaction, then clears the customer's cart only after the order is created.
- `GET /api/v1/orders` returns the signed-in customer's latest orders.
- `GET /api/v1/orders/:orderNumber` returns one owned order with item price snapshots, payment state, delivery state, and status events.

## Notifications

All notification endpoints require authentication and are scoped to the signed-in user:

- `GET /api/v1/notifications` returns the latest in-app notifications. Add `?unreadOnly=true` to filter unread records.
- `PATCH /api/v1/notifications/:notificationId/read` marks one owned notification as read.
- `POST /api/v1/notifications/read-all` marks all unread notifications for the signed-in user as read.

## Staff operations

Staff routes require an access token and one of the listed roles. Every query is scoped to the staff member's restaurant:

- `GET /api/v1/staff/orders` lists the operational order queue. `status` and `limit` filters are supported.
- `GET /api/v1/staff/orders/:orderId` returns one restaurant-scoped order with status history and delivery assignment.
- `PATCH /api/v1/staff/orders/:orderId/status` applies a server-validated order transition and writes an order event, customer notification, and audit log.
- `GET /api/v1/staff/delivery/assignments` lists delivery assignments. Delivery staff see only their own assignments.
- `POST /api/v1/staff/delivery/assignments` assigns an active delivery staff member to a delivery order.
- `PATCH /api/v1/staff/delivery/assignments/:assignmentId` applies a server-validated delivery transition and updates the related order when appropriate.
- `GET /api/v1/staff/team` lists operational team members for admin and support roles.
- `GET /api/v1/staff/invites` lists active, unaccepted invites for administrators without returning invite tokens.
- `POST /api/v1/staff/invites` creates an expiring, one-time invite for a kitchen, delivery, or support role. The raw invite URL is returned only in the creation response so the administrator can share it securely.
- `PATCH /api/v1/staff/team/:userId` replaces operational roles or suspends/reactivates a restaurant-scoped staff account. Administrator accounts cannot be changed through this route.
- `GET /api/v1/staff/catalog` lists restaurant categories and products for administrators.
- `POST /api/v1/staff/catalog/products` creates a restaurant-scoped product for administrators.
- `PATCH /api/v1/staff/catalog/products/:productId` updates product fields for administrators, including availability, pricing, preparation time, featured state, and popularity.

The web application uses authenticated Socket.IO event transport for operational updates. Access tokens are validated during the connection handshake. Customer sockets join a user room, while restaurant staff sockets join restaurant and staff rooms. The server emits `order.updated`, `delivery.updated`, and `notification.created` refresh events with separate staff and customer payloads. The web staff workspace retains a fifteen-second polling interval as a reconnect and server-restart fallback.

The current payment choices are cash on delivery, pay at restaurant, and card checkout. The provider is selected with `PAYMENT_PROVIDER`. The local `sandbox` provider is for development only. The `safepay` provider creates a hosted checkout in PKR and keeps card data outside this application.

- `POST /api/v1/payments/intents` creates an idempotent card payment intent for the authenticated customer. The request must include an `idempotencyKey` of at least sixteen characters. The response includes `checkoutUrl` when Safepay hosted checkout is configured.
- `GET /api/v1/payments/:paymentId` returns the authenticated customer's payment and order status. The customer redirect is not treated as proof of payment.
- `POST /api/v1/payments/:paymentId/sandbox/complete` simulates a successful sandbox provider event through the same signature verification and order-confirmation path. This route is disabled in production.
- `POST /api/v1/payments/webhooks/sandbox` accepts only HMAC-signed sandbox events through the `x-sandbox-signature` header. Provider event IDs are deduplicated in `PaymentEvent`.
- `POST /api/v1/payments/webhooks/safepay` accepts Safepay events through `x-sfpy-signature`. The server verifies the HMAC-SHA512 signature over the exact raw request body, validates the tracker, amount, currency, and order metadata, and deduplicates the event token.

Safepay setup uses `SAFEPAY_ENVIRONMENT`, `SAFEPAY_API_BASE_URL`, `SAFEPAY_MERCHANT_API_KEY`, `SAFEPAY_MERCHANT_SECRET`, `SAFEPAY_WEBHOOK_SECRET`, `SAFEPAY_SUCCESS_URL`, and `SAFEPAY_CANCEL_URL`. The official `@sfpy/node-core` package must be installed before hosted checkout can run. Register the public webhook URL as `/api/v1/payments/webhooks/safepay` in the Safepay merchant dashboard. A successful order is confirmed only after a verified Safepay webhook reports `payment.succeeded` with `TRACKER_ENDED`; failed, cancelled, or pending payments preserve the cart.

Every write endpoint validates input with Zod and enforces ownership authorization. Order creation uses the seeded `Old Town` delivery zone for local development. Refund API behavior remains unimplemented until Safepay's official refund contract is confirmed.
