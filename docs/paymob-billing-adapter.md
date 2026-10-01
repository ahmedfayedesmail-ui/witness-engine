# WITNESS Paymob Billing Adapter v1

Contract: `witness-paymob-billing-adapter.v1`

The adapter is the Egypt-specific provider implementation above the provider-neutral Billing Contract and the existing Lease Orchestration boundary.

## Callback source of truth

The first Paymob gate handles only the **Transaction Processed Callback**.

Paymob documents this callback as a server-to-server POST containing the transaction object under `obj`, and states that callbacks should be HMAC-authenticated before the data is trusted. The customer-facing redirect is not the source of truth for payment state. citeturn984349search1turn984349search0

## HMAC verification

Paymob's transaction HMAC uses SHA-512 over 20 fields in a documented fixed order:

`amount_cents, created_at, currency, error_occured, has_parent_transaction, id, integration_id, is_3d_secure, is_auth, is_capture, is_refunded, is_standalone_payment, is_voided, order.id, owner, pending, source_data.pan, source_data.sub_type, source_data.type, success`.

The values are concatenated with no separator and booleans are represented as lowercase `true` / `false`. The resulting lowercase hexadecimal SHA-512 HMAC is compared with the `hmac` query parameter using a timing-safe comparison. citeturn984349search0turn320666search0

The adapter accepts multiple runtime-injected HMAC secrets so rotation does not require source changes. No HMAC secret or other Paymob credential is stored in the repository.

## WITNESS correlation

The Paymob intention API supports merchant-supplied `extras`, which Paymob returns under the payment key claims object. This adapter requires these WITNESS extras:

- `witness_license_id`
- `witness_customer_id`
- `witness_repository`
- `witness_plan`
- `witness_billing_reason`

The last field must be either `initial` or `renewal`. It is deliberately explicit so that a replay cannot change the normalized event type merely because Authority state changed after the first attempt.

Paymob documents that intention `extras` are returned in callbacks under the payment key claims object, and that `special_reference` is returned as `merchant_order_id`. citeturn562201search0

## Payment mapping

The adapter rejects `pending=true` because it is not a final billing event.

Successful initial payment:

`initial` -> `payment.succeeded` -> Authority `payment-succeeded`

Successful renewal:

`renewal` -> `subscription.renewed` -> Authority `renew`

Failed transaction:

`payment.failed` -> Authority `payment-failed`

Automatic lease issuance is enabled only when the existing Lease Orchestrator is injected. Successful initial/renewal events can therefore perform the existing atomic Authority transition + lease issuance path without changing the Authority FSM.

## Commercial alignment

The adapter requires EGP and compares the callback amount to the selected plan's current `priceEgpApprox` value from `src/commercial-config.js`. It also checks plan, customer, and normalized repository correlation.

This is intentionally a strict current-configuration check. A different live EGP price policy or FX policy would require an explicit commercial configuration change; the adapter does not invent one.

## Idempotency

Paymob's transaction ID `obj.id` is used as the provider idempotency key. An exact replay therefore reaches the existing Billing idempotency store and cannot perform a second Authority mutation.

The Paymob transaction order ID remains correlation data, not the idempotency key, because a single order can be associated with multiple transaction attempts. citeturn320666search1turn562201search0

## Scope exclusions

No Paymob Secret Key, Public Key, API Key, API calls, production callback registration, settlement/accounting, refund policy, card-token callback handling, or production deployment is included.

Card Token callbacks are a separate Paymob HMAC contract and are intentionally not handled here. citeturn287478search1
