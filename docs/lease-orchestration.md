# WITNESS Lease Orchestration Contract v1

Contract: `witness-license-lease-orchestration.v1`

The Lease Orchestrator is the consistency boundary between a successful commercial Authority event and the short-lived signed lease required by WITNESS.

```text
Verified provider event
        |
Billing idempotency
        |
Authority event + operation key
        |
ONE Authority persistence transaction
   |                    |
state transition     signed lease
   |                    |
        + audit + orchestration record
                    |
                  commit
```

## Why this is a separate gate

The provider-neutral Billing layer intentionally stopped after Authority state mutation. That avoided pretending that two independent transactions were one atomic operation.

This contract now defines the missing consistency boundary without introducing a distributed transaction:

1. lock the orchestration operation key;
2. check the durable operation record;
3. apply the existing Authority FSM transition;
4. generate the short-lived signed lease;
5. advance `leaseGeneration`;
6. append the Authority transition audit and lease-issued audit;
7. persist the orchestration record;
8. commit all of the above in the same Authority persistence transaction.

If signing or persistence fails, the transaction rolls back. No partially applied Authority state or orchestration record is left behind.

## Eligible events

Automatic lease issuance is intentionally restricted to successful state-establishing events:

- `activate`
- `renew`
- `payment-succeeded`

Other Authority events remain outside this contract. In particular, cancellation and payment failure do not issue an active lease.

## Idempotency and crash recovery

The operation key is caller supplied and is expected to be the billing idempotency identity, such as a Stripe event ID.

An existing operation is returned as `duplicate` only when its license, Authority event, billing event ID and billing event hash match the retry. Different work under the same operation key fails closed.

This is important because the outer Billing idempotency record is committed separately. If a process crashes after the Authority transaction commits but before Billing marks its event `processed`, the retry can safely call the orchestrator again. The orchestration record returns the original signed lease and the Authority does not transition or increment `leaseGeneration` a second time.

## Authority Core

The public method is:

`authority.applyEventAndIssueLease(licenseId, authorityEvent, {operationKey, metadata})`

The Authority FSM transition rules themselves are unchanged. The method composes an existing transition with the existing lease-signing contract inside one persistence transaction.

The short-lived lease continues to use:

- the configured Authority key provider;
- the existing Ed25519 signing boundary;
- the commercial plan features already enforced by Authority Core;
- the existing lease TTL policy.

No private signing key crosses into orchestration records.

## Persistence

The PostgreSQL adapter adds:

`services/license-authority/migrations/002_lease_orchestration.sql`

and persists:

- operation key;
- license ID;
- eligible Authority event;
- issued status;
- resulting Authority state;
- signed lease envelope;
- provider/billing metadata;
- timestamps.

The operation table is private deployment infrastructure and is not exposed through the CLI HTTP surface.

The persistence adapter serializes the operation key with PostgreSQL transaction-scoped advisory locking. The existing per-license lock continues to serialize Authority record updates.

## Billing integration

The provider-neutral Billing Adapter accepts an optional `applyAuthorityEvent` handler. The Stripe Adapter injects the Lease Orchestrator when automatic lease issuance is enabled.

With the orchestrator injected:

`Stripe verified webhook → witness-billing-event.v1 → Billing idempotency → atomic Authority transition + lease → Billing processed`

Without the orchestrator, the existing Billing Adapter behavior remains available for provider integrations that intentionally stop at Authority state mutation.

## Commercial source of truth

Plan identity and configured unit price remain in `src/commercial-config.js`.

Current monthly USD configuration:

- Pro: $99 per repository
- Enterprise Shield: $499 per repository (deferred, not on sale)

The Lease Orchestrator does not duplicate pricing or calculate plan entitlements. It only issues the signed lease for the already-authorized Authority record.

## Explicit exclusions

This gate does not add:

- Stripe/Paymob credentials;
- payment-provider API calls;
- settlement or payouts;
- tax/invoice accounting;
- customer portal;
- refund policy;
- hosted Authority endpoints;
- KMS/HSM changes;
- Production database changes outside the migration contract;
- a distributed transaction spanning provider systems.

Provider webhook delivery remains outside the database transaction. Only the Authority state, lease, audit, and orchestration record share the same Authority persistence transaction.
