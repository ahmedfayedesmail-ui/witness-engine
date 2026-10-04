# WITNESS Billing Fulfillment v1

This document defines the provider-neutral boundary between authenticated billing events and customer delivery of a signed WITNESS license artifact.

## Boundary

~~~text
verified repository binding
        |
pending Authority license + activation record
        |
checkout correlation metadata
        |
provider-authenticated paid event
        |
Authority transition + short-lived lease
        |
signed witness-license.v1
        |
idempotent delivery provider
        |
customer
        |
local Ed25519 verification
~~~

The fulfillment layer is outside the scanner and outside Authority Core. It orchestrates existing Authority primitives. It never contains a signing private key.

## Repository binding

A paid activation must carry a verified witness-repository-binding.v1 assertion:

- status = verified;
- exact normalized GitHub repository URL;
- verification method;
- proof identifier;
- verification timestamp.

The fulfillment layer does not treat an arbitrary URL as proof of ownership. The assertion must come from a separate activation mechanism that verifies the repository binding.

## Activation preparation

prepareActivation creates a pending Authority license and returns only the correlation fields needed for the checkout flow:

~~~text
witness_activation_id
witness_license_id
witness_customer_id
witness_repository
witness_plan
~~~

No entitlement is activated during preparation.

The activation identifier is deterministic for the preparation request, so replaying the same activation does not create a second Authority license. Reusing the identifier with different customer, plan, repository or binding data fails closed.

## Payment fulfillment

fulfillPayment accepts only an explicitly authenticated payment context:

- provider;
- immutable event id;
- SHA-256 event hash;
- billing reason = initial or renewal;
- status = paid;
- exact customer, repository and plan correlation;
- configured commercial currency;
- provider variant id;
- future entitlement expiry;
- optional subscription id.

The provider adapter is responsible for provider-native signature verification. Fulfillment refuses a context unless the adapter marks it authenticated.

Initial payment maps to the existing Authority event payment-succeeded.

Renewal maps to the existing Authority event renew.

Both paths use a deterministic Authority operation key before issuing the full signed witness-license.v1 artifact.

## Variant correlation

Provider variant ids are intentionally injected through variantResolver rather than hard-coded into the provider-neutral layer.

For a paid plan, fulfillment fails closed when:

- no variant resolver is configured;
- the resolver has no variant for the provider/plan;
- the authenticated payment variant does not equal the configured variant.

This keeps Lemon Squeezy wiring outside the fulfillment contract while still preventing a paid event for the wrong product from activating a license.

## License artifact

The issued artifact is the WITNESS license contract, not a Lemon Squeezy license key.

The artifact remains:

- Ed25519 signed;
- repository bound;
- plan and entitlement bound;
- locally verifiable;
- fail-closed on invalid, expired or mismatched claims.

The fulfillment layer receives a signer only through the existing Authority abstraction. Private signing material never crosses into the fulfillment service.

The current Authority primitive can also issue a short-lived execution lease as part of the payment transition. This PR does not redesign that lease contract.

## Delivery

Delivery is an explicit boundary:

~~~js
await deliveryProvider.send({
  deliveryId,
  to,
  subject,
  text,
  license,
  activationId
})
~~~

The deliveryId is the provider idempotency key. A production delivery provider must treat repeated delivery requests with the same deliveryId as the same logical message.

The test suite includes a memory delivery sink that deduplicates by deliveryId and verifies that witness-license.json contains the signed WITNESS license.

No production SMTP or transactional-email dependency is added in this PR. Without a configured delivery provider, the service fails closed with FULFILLMENT_DELIVERY_PROVIDER_REQUIRED.

That is deliberate: a paid event must never be reported as emailed merely because the Authority license was created.

## Delivery recovery

Delivery state moves through:

~~~text
pending -> sending -> delivered
                   |
                   +-> failed -> retry
~~~

A delivery provider must therefore be idempotent because the external email call and the fulfillment-store write cannot share one database transaction.

The remaining distributed crash boundary is explicit:

~~~text
Authority commit
      |
signed license issuance
      |
fulfillment-store persistence
      |
delivery provider
~~~

Authority work is protected by its existing deterministic operation key. Email delivery is protected by deliveryId.

## Cancellation

A cancellation can move a prepared pending Authority record or an active Authority record to cancelled.

Cancelled activations cannot later be fulfilled or delivered.

The cancellation path never fabricates a refund or payment reversal. Refund policy remains a separate business/provider mapping.

## Adversarial guarantees in this gate

The regression suite covers:

- unverified repository binding;
- duplicate activation preparation;
- unauthenticated payment;
- malformed event hash;
- wrong plan correlation;
- wrong customer correlation;
- wrong repository correlation;
- wrong provider variant;
- duplicate payment replay;
- same event id with different event hash;
- 16 concurrent identical payment deliveries;
- signed license verification;
- idempotent delivery;
- missing delivery provider;
- cancellation before delivery;
- renewal into a new entitlement window.

## Explicitly not claimed

This gate does not claim:

- Lemon Squeezy store approval;
- live Lemon Squeezy product or variant registration;
- live webhook registration;
- production transactional-email credentials;
- a real-money purchase;
- customer email delivery in production;
- automatic delivery of a Lemon Squeezy license key;
- that a Lemon Squeezy license key is the WITNESS Ed25519 license.

Those remain external activation and provider-integration gates.

## Next live wiring

Once the Lemon Squeezy store is approved, the next integration should connect:

~~~text
Lemon Squeezy checkout custom data
        |
verified Lemon webhook
        |
normalized payment context
        |
WITNESS fulfillment service
        |
signed witness-license.v1
        |
real idempotent email provider
~~~

The final public launch gate remains a real end-to-end customer payment followed by successful WITNESS local verification and entitled CLI behavior.
