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
```

## Contract

Schema: `witness-stripe-billing-adapter.v1`

Provider: `stripe`

Enabled Stripe snapshot events:

- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.deleted`

The adapter intentionally does not enable every Stripe event. Stripe recommends configuring webhook destinations to receive only the event types the integration requires. citeturn815984view0

## Signature verification

Stripe signs webhook requests with the `Stripe-Signature` header. The header contains a timestamp and one or more `v1` signatures. The signed payload is:

```text
timestamp + "." + raw HTTP request body
```

The adapter performs HMAC-SHA256 verification against one or more configured endpoint secrets, uses constant-time comparison, and enforces a configurable timestamp tolerance.

Stripe documents that webhook verification requires the raw request body and that manual verification must use the timestamp, raw payload, HMAC-SHA256, v1 signatures, and constant-time comparison. citeturn815984view0

Secrets are injected at runtime. No endpoint secret, API key, webhook credential, or credential material is stored in source control.

Multiple secrets are supported so endpoint-secret rotation can be handled without changing the adapter code. Stripe documents that multiple signatures can exist while an old endpoint secret remains active during rotation. citeturn815984view0

## Event normalization

Stripe events are converted to `witness-billing-event.v1` only after raw-body verification.

Required Stripe metadata on the affected billing object:

- `witness_license_id`
- `witness_repository`
- optional `witness_plan`

The adapter then verifies the referenced Authority license and checks:

- customer identity;
- repository binding;
- plan consistency;
- configured commercial currency;
- recurring unit amount, when Stripe supplies it in event line items.

The WITNESS commercial configuration remains the source of truth for plan identity and configured unit price. The invoice's final amount is not treated as a plan-price assertion because Stripe invoices can contain other billing components.

## Authority mapping

### invoice.paid

The adapter reads the current Authority state before mapping:

- `pending` -> `payment.succeeded` -> Authority `payment-succeeded` -> `active`
- `grace` -> `payment.succeeded` -> Authority `payment-succeeded` -> `active`
- `active` -> `subscription.renewed` -> Authority `renew` -> `active`

This avoids assuming webhook ordering. Stripe explicitly states that event delivery order is not guaranteed. citeturn815984view0

### invoice.payment_failed

Only an `active` Authority license is automatically mapped:

`payment.failed` -> Authority `payment-failed` -> `grace`

Other states fail closed.

### customer.subscription.deleted

Only `pending` or `active` licenses are automatically mapped:

`subscription.cancelled` -> Authority `cancel` -> `cancelled`

Other states fail closed rather than inventing a new cancellation policy.

## Idempotency

The Stripe event ID is used as the provider idempotency key.

After normalization, the event goes through the existing `createBillingAdapter()` and the existing billing idempotency store. Exact replay therefore returns `duplicate` without a second Authority mutation.

No second Stripe-specific idempotency database or control plane is introduced.

## Scope deliberately excluded

This gate does not add:

- Stripe API calls;
- Stripe Customer/Subscription creation;
- customer portal;
- production webhook endpoint registration;
- Stripe secret provisioning;
- live or sandbox credentials;
- tax/invoice accounting;
- settlement/payout logic;
- refund policy;
- automatic lease issuance inside the webhook transaction;
- changes to Authority FSM.

### Why lease issuance remains a separate consistency gate

Authority state mutation and `issueLease()` are currently separate Authority transactions. This adapter therefore does not pretend that a webhook can atomically perform both actions together.

The verified Stripe event reaches Authority and establishes the correct commercial state. A separate lease-orchestration gate can later define the exact retry/idempotency contract that couples an Authority transition to short-lived lease issuance without introducing a distributed-transaction illusion.
