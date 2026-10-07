# WITNESS Provider-Neutral Billing Layer v1

The billing layer is deliberately outside Authority Core.

```text
Provider adapter
      |
verified provider event
      |
canonical event hash
      |
idempotency boundary
      |
Authority event
      |
Authority Core
```

## Billing event contract

Schema: `witness-billing-event.v1`

Every event has:
- immutable eventId;
- provider-owned or WITNESS-derived idempotencyKey;
- provider;
- explicit event type;
- customer and repository context;
- integer minor-unit amount;
- explicit currency;
- occurrence timestamp;
- provider-specific data.

The canonical event is recursively key-sorted before hashing/signing. The resulting SHA-256 `eventHash` is the content identity used by the idempotency layer.

No provider secret, webhook header, API credential, or provider SDK is part of this contract.

## Event verification

A provider adapter must authenticate the provider-native request before normalizing data or mutating Authority.

Verification fails closed when:
- schema is unsupported;
- provider is untrusted;
- signature is missing;
- canonical event hash does not match;
- provider signature verification returns anything other than true.

The current WITNESS implementation instantiates **Lemon Squeezy as the active provider adapter path**. Paddle remains a fallback provider candidate under parallel evaluation. No provider is treated as final/live until the provider-readiness gate proves checkout, webhook, fulfillment, Authority/lease, refund/cancel, security, and launch readiness.

## Lemon Squeezy live contract

The live adapter is `witness-lemonsqueezy-billing-adapter.v1`.

Accepted webhook events:
- `subscription_created`
- `subscription_payment_success`
- `subscription_cancelled`
- `subscription_payment_refunded`

The adapter verifies Lemon Squeezy's raw-body HMAC signature before JSON parsing and verifies the `X-Event-Name` header against `meta.event_name`. Refund handling uses the subscription-invoice `total`, `refunded_amount`, and final refund status as provider evidence.
`order_refunded` order-level events remain outside the automatic subscription entitlement mapping and therefore fail closed until a separate entitlement mapping is explicitly designed and proven.

It binds the authenticated event to:
- the configured Lemon Squeezy store;
- the configured WITNESS plan;
- the configured Lemon Squeezy variant for that plan;
- the WITNESS customer;
- the WITNESS repository;
- the WITNESS Authority license.

## Idempotency

Contract: `witness-billing-idempotency.v1`

Processing lifecycle: `processing -> processed`, or `processing -> failed`.

A duplicate of a processed event is returned without another Authority mutation.

The same idempotency identity with different canonical event content fails with `BILLING_IDEMPOTENCY_CONFLICT`.

The PostgreSQL adapter serializes the same key using a transaction-scoped advisory lock. Lease orchestration separately provides the operation-key boundary needed to prevent duplicate signed lease issuance under concurrent delivery.

## Authority boundary

Only verified events with an explicit Authority mapping may mutate Authority.

For Lemon Squeezy:
- `subscription_payment_success + billing_reason=initial -> payment-succeeded`
- `subscription_payment_success + billing_reason=renewal -> renew`
- `subscription_cancelled -> cancel`
- `subscription_created` is recorded as an observed event and does not activate an entitlement by itself.
- final full `subscription_payment_refunded -> revoke`
- final partial `subscription_payment_refunded` is recorded as an observed financial event with no Authority mutation

### Refund entitlement policy
Schema: `witness-refund-entitlement-policy.v1`

WITNESS uses **online Authority/lease as the current entitlement source of truth**. Offline-signed licenses remain cryptographically verifiable artifacts, but offline verification does not infer current refund revocation.

A final full refund revokes the associated future entitlement at Authority with event `revoke`. A final partial refund is observation-only. Missing, contradictory, non-final, or over-refunded values fail closed and do not mutate Authority. Historical evidence, issued licenses, and audit records are preserved rather than deleted or rewritten.

The fulfillment boundary marks the activation as stopped and records the revocation reason while retaining the existing signed license and payment history. Exact replay is duplicate-safe; the same event identity with different authenticated content is a conflict.

## Defense requirements

The live Lemon Squeezy path preserves:
- signature-before-parse;
- signature-before-Authority;
- exact event-name binding;
- store/plan/customer/repository/variant correlation;
- deterministic idempotency;
- exact replay safety;
- same-identity/different-content conflict detection;
- concurrent duplicate safety;
- crash/retry recovery through the existing Authority/lease operation boundary;
- test-mode rejection;
- destructive actions fail-closed.

## PostgreSQL persistence

Migration: `services/billing/migrations/001_billing_idempotency.sql`

Adapter: `services/billing/postgres-idempotency-store.js`

The billing idempotency database is private deployment infrastructure and is not exposed by the WITNESS public site.

## Scope exclusions

This contract does not store:
- provider credentials;
- production secrets;
- customer passwords;
- raw payment card data;
- tax/accounting policy;
- settlement configuration;
- provider-specific refund policy without the neutral refund entitlement contract;
- offline revocation inference from a signed license alone.

Those are separate operational boundaries.
