# Guest campaign requests and historical orders

Guest campaign requests are stored in the existing PostgreSQL
`GuestCampaignOrder` model. `POST /api/public/campaign-orders` validates and
records a request without creating a Razorpay order. Clients may send an
`Idempotency-Key` header to safely retry the same request. Checkout
verification at `POST /api/public/campaign-orders/verify` returns HTTP 410.

Historical paid records remain visible to authorized admins. A customer can
read an order or PDF receipt only with its existing receipt access token.
Receipt access remains limited to paid or fulfilled records.

The signed `POST /api/webhooks/razorpay` endpoint remains active for outstanding
payment reconciliation and uses PostgreSQL for event deduplication and order
updates. Keep its secret and delivery configured until Finance verifies that
there are no pending payment, refund, dispute, or delivery obligations. This
endpoint does not make guest campaign checkout available again.

Historical MongoDB data has not been asserted migrated. Export availability,
backup evidence and production reconciliation must be verified with the
utility and runbook in `docs/architecture/POSTGRESQL_CONSOLIDATION.md` before
removing the historical source.
