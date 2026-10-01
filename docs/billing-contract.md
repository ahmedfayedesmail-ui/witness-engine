# WITNESS Provider-Neutral Billing Layer v1

The billing layer is deliberately outside Authority Core.

```text
Stripe / Paymob / future provider
            |
     provider adapter
            |
   verified billing event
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

Schema: witness-billing-event.v1

Every event has:
- immutable eventId;
- provider-owned idempotencyKey;
- provider;
- explicit event type;
- customer and repository context;
- integer minor-unit amount;
- explicit currency (USD or EGP);
- occurrence timestamp;
- provider-specific data.

The canonical event is recursively key-sorted before hashing/signing. The resulting SHA-256 eventHash is the content identity used by the idempotency layer.

No provider secret, webhook header, API credential, or provider SDK is part of this contract.

## Event verification

A provider adapter must supply a synchronous signature verifier to assertVerifiedBillingEvent().

Verification fails closed when:
- schema is unsupported;
- provider is untrusted;
- signature is missing;
- canonical event hash does not match;
- provider signature verification returns anything other than true.

The provider adapter owns the provider-specific cryptographic details and injects the trusted provider registry. The contract itself does not enumerate Stripe, Paymob, or any other provider.

## Idempotency

Contract: witness-billing-idempotency.v1

Processing lifecycle: processing -> processed, or processing -> failed.

A duplicate of a processed event is returned without another Authority mutation.
A retry of a processing/failed event can resume.
The same idempotency key with different canonical event content fails with BILLING_IDEMPOTENCY_CONFLICT.

The PostgreSQL adapter serializes the same key using a transaction-scoped advisory lock, preventing concurrent duplicate delivery from both entering Authority.

## Authority boundary

Only verified events with an explicit Authority mapping may mutate Authority.

Current automatic mappings:
- subscription.created -> activate
- subscription.renewed -> renew
- subscription.payment_failed -> payment-failed
- subscription.cancelled -> cancel
- payment.succeeded -> payment-succeeded
- payment.failed -> payment-failed

Refunds intentionally have no automatic Authority transition. Refund/accounting/return policy is a separate business decision and fails closed until an explicit policy exists.

The billing adapter never edits Authority records directly. It calls the existing LicenseAuthority.applyEvent(), preserving the existing FSM and transactional audit.

## PostgreSQL persistence

Migration: services/billing/migrations/001_billing_idempotency.sql
Adapter: services/billing/postgres-idempotency-store.js

The database schema is private deployment infrastructure. It is not exposed by the WITNESS CLI HTTP surface.

## Scope exclusions

This gate intentionally does not implement:
- Stripe webhooks;
- Paymob webhooks;
- provider credentials;
- provider SDKs;
- billing customer portals;
- tax/invoice logic;
- payment settlement/accounting;
- automatic refund policy;
- production deployment;
- changes to the Authority FSM.

Those belong to later, separately verified provider/business gates.
