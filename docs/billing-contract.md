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

Accepted live webhook events:
- `subscription_created`
- `subscription_payment_success`
- `subscription_cancelled`

The adapter verifies Lemon Squeezy's raw-body HMAC signature before JSON parsing and verifies the `X-Event-Name` header against `meta.event_name`.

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

Refunds and other non-enabled events remain fail-closed.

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

Migration: `services/license-authority/migrations/003_billing_idempotency.sql`

Adapter: `services/billing/postgres-idempotency-store.js`

The Authority and billing stores share the same private PostgreSQL database. Apply the four migrations in `services/license-authority/migrations/` in lexical order; WITNESS does not apply database migrations automatically. The live runtime fails closed if required Authority or billing tables are missing.

The billing idempotency database is private deployment infrastructure and is not exposed by the WITNESS public site.

## Scope exclusions

This contract does not store:
- provider credentials;
- production secrets;
- customer passwords;
- raw payment card data;
- tax/accounting policy;
- settlement configuration;
- automatic refund policy without explicit business mapping.

Those are separate operational boundaries.
