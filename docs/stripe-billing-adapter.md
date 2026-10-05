# WITNESS Stripe Billing Adapter v1 — Dormant Regression Adapter

> **Non-live provider adapter.** Stripe is not a WITNESS live billing provider. Egypt availability and the project's commercial decision mean this adapter is retained only for provider-contract regression testing and architecture reference.

The current live provider is **Lemon Squeezy**. See `docs/billing-contract.md` and `docs/live-billing-activation.md`.

This file documents the isolated Stripe adapter contract. It does **not** authorize:
- Stripe checkout;
- Stripe customer/subscription creation;
- production webhook registration;
- live Stripe credentials;
- customer-facing Stripe checkout.

No provider-specific adapter in this repository should be interpreted as live-provider configuration merely because its source or tests exist.


---

# WITNESS Stripe Billing Adapter v1

This layer is the first provider-specific implementation above the provider-neutral Billing Contract.

```text
Stripe Webhook
     |
raw-body signature verification
     |
Stripe event normalization
     |
witness-billing-event.v1
     |
provider-neutral idempotency
     |
Authority FSM
     |
optional atomic Lease Orchestration
```

## Contract

Schema: `witness-stripe-billing-adapter.v1`

Provider: `stripe`

Enabled Stripe snapshot events:

- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.deleted`

The adapter intentionally does not enable every Stripe event.

## Signature verification

Stripe signs webhook requests with the `Stripe-Signature` header. The signed payload uses the timestamp followed by a period and the exact raw request body.

The adapter performs HMAC-SHA256 verification, uses constant-time digest comparison, enforces a configurable timestamp tolerance, and supports multiple endpoint secrets during rotation.

Secrets are injected at runtime. No endpoint secret, API key, webhook credential, or private credential material is stored in source control.

## Event normalization

Stripe events are converted to `witness-billing-event.v1` only after raw-body verification.

Required Stripe metadata on the affected billing object:

- `witness_license_id`
- `witness_repository`
- optional `witness_plan`

The adapter verifies the referenced Authority license and checks:

- customer identity;
- repository binding;
- plan consistency;
- configured commercial currency;
- recurring unit amount, when Stripe supplies it in event line items.

The WITNESS commercial configuration remains the source of truth for plan identity and configured unit price. The invoice's final amount is not used as the plan-price assertion because invoices can contain other billing components.

## Authority mapping for invoice.paid

The adapter uses Stripe's stable `billing_reason` field rather than deriving the normalized event type only from current Authority state.

- `subscription_create` -> `payment.succeeded`, allowed only from Authority `pending` or `grace`.
- `subscription_cycle`, `subscription_threshold`, `subscription_update`, or legacy `subscription` -> `subscription.renewed`, allowed only from Authority `active`.

This keeps the same Stripe event mapped to the same billing event on retry, including after a prior transaction has moved the Authority record to `active`.

Stripe exposes `billing_reason` on Invoice objects, including `subscription_create`, `subscription_cycle`, `subscription_threshold`, and `subscription_update`.

## Other mappings

### invoice.payment_failed

Only an `active` Authority license is automatically mapped:

`payment.failed` -> Authority `payment-failed` -> `grace`

Other states fail closed.

### customer.subscription.deleted

Only `pending` or `active` licenses are automatically mapped:

`subscription.cancelled` -> Authority `cancel` -> `cancelled`

Other states fail closed.

## Idempotency

The Stripe event ID is used as the provider idempotency key.

After normalization, the event goes through the existing `createBillingAdapter()` and billing idempotency store. Exact replay of a processed event does not cause a second Authority mutation.

## Lease orchestration integration

The Stripe adapter accepts an optional `leaseOrchestrator`.

When supplied, successful billing events use the atomic Authority lease orchestration boundary. The Authority state transition, signed short-lived lease, lease generation update, audits, and orchestration record are committed in one Authority persistence transaction.

This closes the crash window between an Authority mutation and lease issuance without introducing a distributed transaction.

When the outer Billing idempotency record is left in `processing` because the process crashes after the Authority transaction commits, the retry can invoke the same operation key. The orchestration record returns the original lease, and the Authority does not increment `leaseGeneration` a second time.

Without the orchestrator, the existing provider-neutral Billing behavior remains available and stops after the Authority event transition.

## Scope deliberately excluded

This layer does not add:

- Stripe API calls;
- Stripe Customer/Subscription creation;
- customer portal;
- production webhook endpoint registration;
- Stripe secret provisioning;
- live credentials;
- tax/invoice accounting;
- settlement/payout logic;
- refund policy;
- KMS/HSM changes;
- production deployment changes.
