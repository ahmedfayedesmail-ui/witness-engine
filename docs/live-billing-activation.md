# WITNESS Live Billing Activation Gate

This document defines the production activation boundary for WITNESS billing. It does not store provider credentials and it does not turn sandbox traffic into live traffic.

## Current implemented provider candidate

Lemon Squeezy is the current implemented billing provider candidate / Merchant of Record path for WITNESS. It is not represented here as the final or live provider until the provider-readiness gate proves checkout, webhook, fulfillment, Authority/lease, refund/cancel, security, and launch readiness. Paddle remains the fallback provider candidate under parallel evaluation.

The optional Protection Engine add-on is represented by a dedicated Enterprise + Protection Engine Lemon Squeezy variant and must be configured in the live activation gate before customer checkout can be enabled.

The runtime uses Lemon Squeezy webhooks as the provider-side billing signal and keeps the existing Authority, idempotency, lease-orchestration, and fail-closed boundaries.

Lemon Squeezy documents that it acts as merchant of record and handles sales tax/VAT, fraud, and chargeback responsibilities for sales made through its platform. This reduces the seller-side payment/tax operational burden, but WITNESS still must account for its own payout/income tax position.

## Required server-side environment

Set these values in the production deployment secret store. Do not commit populated secrets and do not paste them into source control or chat.

```text
WITNESS_BILLING_MODE=live
WITNESS_LIVE_ACTIVATION_CONFIRM=ENABLE_LIVE_BILLING

WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET=<Lemon Squeezy webhook signing secret>
WITNESS_LEMONSQUEEZY_API_KEY=<Lemon Squeezy live API key>
WITNESS_LEMONSQUEEZY_STORE_ID=<Lemon Squeezy store id>
WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID=<Lemon Squeezy Pro variant id>
WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID=<Lemon Squeezy Enterprise variant id>
WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID=<Lemon Squeezy Enterprise + Protection Engine variant id>

WITNESS_AUTHORITY_DATABASE_URL=<production Authority PostgreSQL URL>
WITNESS_AUTHORITY_KEY_FILE=<production Authority signing key file>
WITNESS_AUTHORITY_KEY_ID=<production Authority key id>
```

Lemon Squeezy's webhook contract uses `X-Signature` as an HMAC hex digest of the raw request body. The request also includes `X-Event-Name`, and webhook bodies are JSON:API resource objects. WITNESS verifies the raw-body signature before JSON parsing or Authority mutation.

Sources:
- https://docs.lemonsqueezy.com/help/webhooks/signing-requests
- https://docs.lemonsqueezy.com/help/webhooks/webhook-requests
- https://docs.lemonsqueezy.com/help/webhooks/event-types

## Enabled webhook events

The live adapter accepts only:

- `subscription_created` — authenticated subscription observation only; no entitlement activation occurs before payment confirmation.
- `subscription_payment_success` — `billing_reason=initial` maps to `payment-succeeded`; `billing_reason=renewal` maps to `renew`.
- `subscription_cancelled` — maps to the Authority `cancel` transition.

Lemon Squeezy documents that `subscription_created` accompanies an initial order, and successful subscription payment events can be used for billing history. A cancellation enters a grace period until the scheduled renewal date.

## Defense boundary

The live Lemon Squeezy adapter preserves the WITNESS defense order:

`raw body → HMAC verification → JSON parse → exact event-name check → resource/schema validation → store/plan/customer/repository binding → authoritative subscription enrichment → idempotency → fulfillment/Authority transition → signed license → audit`

Additional safety rules:

- exact replay is duplicate-safe;
- same idempotency identity with different authenticated content is rejected as a conflict;
- 16 concurrent identical deliveries must result in one lease generation;
- a crash after Authority commit but before billing acknowledgement must recover through the existing operation key / lease orchestration path;
- test-mode provider objects are rejected by the live boundary;
- unsupported events are denied;
- cancellation does not issue a new execution lease;
- destructive payment actions remain fail-closed.

## Persistence schema contract

Live billing and Authority share the same private PostgreSQL pool. Apply the Authority migration lineage in lexical order:

1. `services/license-authority/migrations/001_authority.sql`
2. `services/license-authority/migrations/002_lease_orchestration.sql`
3. `services/license-authority/migrations/003_billing_idempotency.sql`
4. `services/license-authority/migrations/004_license_fulfillment.sql`
5. `services/license-authority/migrations/005_private_authority_access.sql`

The live runtime checks that the required tables exist and fails closed with `AUTHORITY_SCHEMA_INCOMPLETE` if required tables are missing. It also requires the runtime database role to own all five private tables, requires RLS on all five, and rejects table/sequence privileges or public-function EXECUTE grants held by Supabase Data API roles; otherwise it fails closed with `AUTHORITY_API_ACCESS_INCOMPLETE`. These checks are read-only: they do not apply or repair migrations. Migration 005 is designed for an explicit owner-run operation after 001-004 are confirmed, and production rollout still requires verification of the actual runtime DB identity, table/sequence grants, schema, and default ACLs.

## Preflight

After the deployment secret store is configured:

```bash
witness ops:post-launch-preflight
```

The preflight returns only a safe configuration summary. Secret values are never printed.

A successful preflight is **not** proof that a provider webhook has been registered or that a real-money customer payment has completed. Those are separate operational/provider evidence gates.

## Operational limitation

Lemon Squeezy webhook delivery retries failed captures, so the application must return HTTP 200 only after the authenticated event has been safely accepted/recorded according to the runtime contract.

The current adapter does not use an undocumented provider timestamp freshness rule. Replay protection is grounded in authenticated event identity plus WITNESS idempotency rather than pretending Lemon Squeezy provides a signed timestamp field.

## What this change deliberately does not claim

This change does not claim that production Lemon Squeezy credentials, products, variants, or webhooks have already been registered. Those require the actual Lemon Squeezy store and deployment environment.


## Entitlement truth

A successful `subscription_payment_success` webhook is authenticated by its raw-body HMAC, but the subscription invoice object does not itself expose the subscription `renews_at` field. WITNESS therefore performs an authenticated Lemon Squeezy API lookup of the referenced subscription before issuing the WITNESS license. The lookup verifies the live store, customer, configured variant, active status, non-test mode and future `renews_at` value. Lemon Squeezy documents `renews_at` as the end of the current billing cycle and when the next invoice will be issued.

API authentication remains server-side with a live API key. The API key is never returned by the safe preflight summary and must not be stored in source control.

Sources:
- https://docs.lemonsqueezy.com/guides/developer-guide/getting-started
- https://docs.lemonsqueezy.com/api/subscriptions/the-subscription-object
- https://docs.lemonsqueezy.com/api/subscription-invoices/the-subscription-invoice-object
