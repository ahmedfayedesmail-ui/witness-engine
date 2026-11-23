# WITNESS Live Billing Activation Gate

This document defines the production activation boundary for WITNESS billing. It does not store provider credentials and it does not turn sandbox traffic into live traffic.

## Current implemented provider candidate

Lemon Squeezy is the current implemented billing provider candidate / Merchant of Record path for WITNESS. It is not represented here as the final or live provider until the provider-readiness gate proves checkout, webhook, fulfillment, Authority/lease, refund/cancel, security, and launch readiness. Paddle remains the fallback provider candidate under parallel evaluation.

The Protection Engine add-on is withdrawn as a standalone offer (commercial-config `availability: 'withdrawn'`); `witness protect` is part of Enterprise Shield release governance. Its Lemon Squeezy variant is not required for customer checkout, and a purchase that names it is refused (`FULFILLMENT_OFFER_UNAVAILABLE`).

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

WITNESS_EMAIL_PROVIDER=resend
WITNESS_RESEND_API_KEY=<Resend API key>
WITNESS_LICENSE_EMAIL_FROM=<From address of licence emails>

WITNESS_AUTHORITY_DATABASE_URL=<production Authority PostgreSQL URL>
WITNESS_AUTHORITY_KEY_PEM=<production Authority signing key, PEM text; a Vercel Secret>
WITNESS_AUTHORITY_KEY_ID=<production Authority key id>
```

The Authority signing key comes from exactly one of two variables:
- `WITNESS_AUTHORITY_KEY_PEM`: the PEM text of the Ed25519 private key, for a host with no private filesystem, such as Vercel. Its line breaks may be real newlines or written as `\n`.
- `WITNESS_AUTHORITY_KEY_FILE`: the path of a file only the runtime can read.

Both are refused (`LIVE_CONFIG_KEY_SOURCE_AMBIGUOUS`), and so is neither (`LIVE_CONFIG_MISSING`). The preflight summary says which source is set (`authority.keySource`), never the key.

Optional, because Enterprise Shield and its Protection Engine bundle are not on sale: `WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID` and `WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID`. When set they must be positive integers. A purchase that needs a variant that is not set is refused (`LIVE_VARIANT_NOT_CONFIGURED`).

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
- `subscription_payment_refunded` and `order_refunded` — the refund is recorded on the activation; a full refund stops automatic renewal (Refunds, below). No Authority transition.

Lemon Squeezy documents that `subscription_created` accompanies an initial order, and successful subscription payment events can be used for billing history. A cancellation enters a grace period until the scheduled renewal date.

## Events WITNESS does not act on

Enable only the five events above on the Lemon Squeezy webhook. Any other event is refused (400 `LEMON_EVENT_UNSUPPORTED`) and Lemon Squeezy retries it, then stops. A delivered license is an offline file, valid until its `expiresAt`: the subscription's `renews_at` when the payment was confirmed.

- `subscription_cancelled` (enabled): the license already delivered stays valid until its `expiresAt`, the end of the paid period, as Lemon's grace period does.
- `subscription_payment_failed`, `subscription_expired`: nothing to do; without a renewal payment the license ends at its `expiresAt`.
- `subscription_resumed`: not handled. A cancelled activation stays cancelled, so the next renewal payment is refused (400 `FULFILLMENT_ACTIVATION_CANCELLED`) and no license is issued; the owner issues one by manual override (owner console or `witness-auth issue`).

## Refunds

Owner decision O2, 2026-10-31. A license already delivered is an offline file, and nothing can withdraw it.
- **License:** a refund leaves the license valid until its `expiresAt`, the end of the paid period. The Authority record stays as it is.
- **Recording:** `subscription_payment_refunded` (a subscription invoice) and `order_refunded` (an order) are verified like any other event and recorded on the activation's fulfillment record. Each record holds the status (`refunded` or `partial_refund`), the amount, the time, and the Lemon resource and customer.
  - The status must agree with the amounts: `refunded` is a refund of the whole `total`, `partial_refund` less than it. Anything else is refused (400 `LEMON_REFUND_AMBIGUOUS`), and nothing is recorded.
  - Each refund amount has its own idempotency key, so a second partial refund of the same invoice is recorded too.
  - An order names no subscription, so an order refund must carry the WITNESS checkout data. Its customer must be the Lemon customer bound to the activation.
- **Renewal:** after a full refund (`refunded`), a renewal payment is refused (400 `FULFILLMENT_RENEWAL_AFTER_REFUND`), and nothing is issued. The owner then either cancels the subscription in Lemon Squeezy or issues a license by manual override. A partial refund is recorded only.
- **Earlier design:** the unmerged branch `billing/refund-entitlement-policy` (`26994ad`, 2026-10-07) revoked the Authority record on a full refund. O2 keeps the license valid instead, so that part is not taken. Its partial-refund rule and its status-and-amount checks are.
- **Order:** a refund that arrives before the payment it refunds is answered 409 (`FULFILLMENT_REFUND_BEFORE_PAYMENT`), and Lemon Squeezy retries it.
- **Console:** the owner console shows each refunded activation and the renewal it refuses.
- **What the buyer reads:** `site/refund-policy.html`, section 3, and `site/terms.html`, section 4.

When a refund is granted, cancel the subscription in Lemon Squeezy as well. The Lemon Squeezy documentation read does not say that a refund cancels it, and an uncancelled subscription is charged again at its renewal.

Source:
- https://docs.lemonsqueezy.com/help/webhooks/event-types

## Selling Pro

A purchase starts in the owner console (`docs/commercial-owner-control.md`):

1. The owner signs a grant whose only scope is `checkout:create` (`witness-auth grant --scope checkout:create ...`).
2. In `witness-auth console`, with `WITNESS_LEMONSQUEEZY_API_KEY`, `WITNESS_LEMONSQUEEZY_STORE_ID` and `WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID` set, the owner enters the buyer's email and repository. The console prepares the activation and creates a Lemon Squeezy checkout through the API (`POST /v1/checkouts`): the WITNESS checkout data in `checkout_data.custom`, the buyer's email, only the Pro variant (`product_options.enabled_variants`), an expiry 72 hours later.
3. The owner sends the checkout link to the buyer. When the buyer pays, the webhook binds Lemon's customer and subscription to the activation, and issues and emails the license.

The checkout data is set by the server through the API, not as custom parameters on a checkout URL, which the buyer can change. The license is emailed to the address the owner entered, even if the buyer changes the email at checkout. The repository is the one the owner entered, recorded as `owner-attested`: WITNESS does not check that the buyer controls it. If Lemon Squeezy does not create the checkout, the activation is cancelled; a link that is never paid leaves its activation prepared, with nothing signed.

Sources:
- https://docs.lemonsqueezy.com/api/checkouts/create-checkout
- https://docs.lemonsqueezy.com/help/checkout/passing-custom-data

## Rehearsal (Lemon Squeezy test mode)

Before the first real sale the owner can run a whole Pro sale on Lemon Squeezy test mode: the same checkout, webhook, license and email path, paid with a test card, with no charge. It needs its own deployment of the webhook with:

```text
WITNESS_BILLING_MODE=rehearsal
WITNESS_REHEARSAL_CONFIRM=ENABLE_TEST_MODE_REHEARSAL

WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET=<signing secret of the test-mode webhook>
WITNESS_LEMONSQUEEZY_API_KEY=<test-mode API key>
WITNESS_LEMONSQUEEZY_STORE_ID=<store id>
WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID=<test-mode Pro variant id>

WITNESS_EMAIL_PROVIDER=resend
WITNESS_RESEND_API_KEY=<Resend API key>
WITNESS_LICENSE_EMAIL_FROM=<From address of licence emails>

WITNESS_AUTHORITY_DATABASE_URL=<a rehearsal database, never the production one>
WITNESS_AUTHORITY_KEY_PEM=<a rehearsal signing key, never the production one>
WITNESS_AUTHORITY_KEY_ID=rehearsal-<id>
```

`WITNESS_LIVE_ACTIVATION_CONFIRM` stays unset: an environment with both confirmations is refused (`LIVE_CONFIG_MODE_AMBIGUOUS`). `witness-auth console` with the same `WITNESS_BILLING_MODE` and Authority settings creates test-mode checkout links.

- The webhook accepts only Lemon Squeezy objects with `test_mode: true` (`LEMON_TEST_MODE_REQUIRED`), and the subscription lookup only a test-mode subscription (`LEMON_SUBSCRIPTION_TEST_MODE_REQUIRED`). Live billing still refuses test-mode objects (`LEMON_TEST_MODE_UNSAFE`).
- The Authority key id must start with `rehearsal-`, and live billing refuses such a key (`LIVE_CONFIG_KEY_MODE_MISMATCH`). No production trust root (`src/trust-roots.js`) may hold one, so no customer CLI accepts a rehearsal license; it verifies only in development mode (`WITNESS_UNLICENSED_DEV=1`), stamped `UNLICENSED-DEV`.
- When checkout links are configured, the owner console does not start if their mode and its Authority key disagree. Its health check says when billing is a rehearsal.
- `witness billing live-preflight` and `npm run ops:post-launch-preflight` check live billing only and refuse a rehearsal.
- The license email is a real Resend send: use the owner's own address. WITNESS cannot tell a rehearsal database from the production one; keeping them apart is the owner's step.

Lemon Squeezy documents that test-mode API keys work with test-mode store data only, that test-mode products are not moved to live mode automatically (the product menu has "Copy to Live Mode"), and which test cards to use (for example 4242 4242 4242 4242); it warns that a real card in test mode may be treated as fraud. Live billing then needs the live API key, the live webhook's secret and the live Pro variant id.

Source:
- https://docs.lemonsqueezy.com/help/getting-started/test-mode

## Customer and subscription binding

WITNESS creates the activation, with its own customer id, before checkout. Lemon Squeezy assigns its own customer and subscription ids during checkout, so the two never match and are not compared. The first authenticated Lemon event for an activation binds Lemon's customer and subscription ids to it (`providerAccount` on the fulfillment record). Every later event for that activation must carry the same pair (`FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH`), and a subscription bound to one activation cannot be bound to another (`FULFILLMENT_PROVIDER_SUBSCRIPTION_CONFLICT`). The subscription lookup checks that the subscription belongs to the Lemon customer of the event.

Checkout data (`meta.custom_data`), when an event carries it, names the activation and must agree with it: plan, repository, add-ons and `witness_customer_id`. An event without it resolves its activation through the bound subscription. Until an event has bound that subscription, the webhook is refused (`LEMON_ACTIVATION_UNRESOLVED`) and Lemon Squeezy retries it: Lemon documents three further attempts after a failed delivery, after 5, 25 and 125 seconds.

The lookup by subscription reads the fulfillment record's JSON (`record->'providerAccount'`). No index covers it, which is acceptable at pilot volume. Without fulfillment (the direct Authority path) the adapter still compares `witness_customer_id` with Lemon's customer id, as before.

Source:
- https://docs.lemonsqueezy.com/help/webhooks/webhook-requests

## Defense boundary

The live Lemon Squeezy adapter preserves the WITNESS defense order:

`raw body → HMAC verification → JSON parse → exact event-name check → resource/schema validation → store/plan/customer/repository binding → authoritative subscription enrichment → idempotency → fulfillment/Authority transition → signed license → audit`

Additional safety rules:

- exact replay is duplicate-safe;
- same idempotency identity with different authenticated content is rejected as a conflict;
- 16 concurrent identical deliveries must result in one lease generation;
- a crash after Authority commit but before billing acknowledgement must recover through the existing operation key / lease orchestration path;
- test-mode provider objects are rejected by the live boundary, and live ones by a rehearsal;
- unsupported events are denied;
- cancellation does not issue a new execution lease;
- destructive payment actions remain fail-closed.

## Preflight

After the deployment secret store is configured:

```bash
npm run ops:post-launch-preflight
```

The preflight returns only a safe configuration summary. Secret values are never printed. It checks live billing only and refuses a rehearsal.

A successful preflight is **not** proof that a provider webhook has been registered or that a real-money customer payment has completed. Those are separate operational/provider evidence gates.

## Operational limitation

Lemon Squeezy webhook delivery retries failed captures, so the application must return HTTP 200 only after the authenticated event has been safely accepted/recorded according to the runtime contract.

The current adapter does not use an undocumented provider timestamp freshness rule. Replay protection is grounded in authenticated event identity plus WITNESS idempotency rather than pretending Lemon Squeezy provides a signed timestamp field.

## Webhook responses

`api/webhooks/lemonsqueezy.js` answers 200 only when the event was processed or is a duplicate. Lemon Squeezy retries any other answer:

- 400: the event is refused: signature, metadata, store, variant, test mode, a customer or subscription that does not match the activation, a cancelled activation, an idempotency conflict, an unknown licence;
- 409: a retry can pass: the subscription is not bound yet (`LEMON_ACTIVATION_UNRESOLVED`), or a licence email is in flight;
- 502: Lemon Squeezy's subscription lookup or the email provider failed;
- 413: the body is over 1 MiB; refused before any runtime starts;
- 500: anything else, answered without detail.

The answer carries only the refusal code. The server log records the code of a refusal, and the code and message of a failure.

When the license email fails, the license stays signed and recorded, with its delivery `failed`, and the webhook answers 502 so Lemon Squeezy retries. If it still fails, the owner console shows the failed delivery and the owner retries it there (`POST /api/owner/deliver`, `docs/commercial-owner-control.md`).

## Deployment on Vercel

The webhook runs on Vercel (owner decision O3, 2026-10-31, `docs/product-readiness/2026-10-31-closure-register.md`). None of this has been checked on a deployment.

- **Driver:** `package.json` declares `pg` 8.23.1, pinned. The Authority runtime loads it when it starts (`services/license-authority/runtime.js`). CI installs it from `package.json`.
- **Signing key:** the key is the Secret environment variable `WITNESS_AUTHORITY_KEY_PEM`. Vercel documents Secret values as write-only after saving.
  - To store it from the key file, without the key passing through the shell: `vercel env add WITNESS_AUTHORITY_KEY_PEM production --sensitive < <key file>`.
  - Derive the public key from the file first (`docs/trust-roots.md`), because the Secret cannot be read back.
  - The key never goes into the repository, `vercel.json` or a deployed file.
- **Bad key:** a value that is not an Ed25519 private key stops the runtime before it connects to the database (`AUTHORITY_SIGNING_KEY_INVALID`). The webhook then answers 500, and neither the error nor the log carries key text.
- **Raw body:** the handler reads it from the request stream and never reads `req.body`, which Vercel's Node.js runtime computes only when it is read. `config.api.bodyParser = false` stays.
- **Not checked:**
  - that Vercel's build puts `pg`, which the runtime loads with `import('pg')`, into the function;
  - how Vercel stores a multi-line value read from a file.

  An unsigned POST shows both (closure register, O10 step 2): 400 with a `LEMON_` code means the settings, the key and `pg` loaded.

Sources:
- https://vercel.com/docs/functions/runtimes/node-js
- https://vercel.com/docs/environment-variables/sensitive-environment-variables
- https://vercel.com/docs/cli/env

## What this change deliberately does not claim

This change does not claim that production Lemon Squeezy credentials, products, variants, or webhooks have already been registered. Those require the actual Lemon Squeezy store and deployment environment.


## Entitlement truth

A successful `subscription_payment_success` webhook is authenticated by its raw-body HMAC, but the subscription invoice object does not itself expose the subscription `renews_at` field. WITNESS therefore performs an authenticated Lemon Squeezy API lookup of the referenced subscription before issuing the WITNESS license. The lookup verifies the live store, the Lemon customer of the event, the configured variant, active status, the mode (`test_mode` false; true in a rehearsal) and future `renews_at` value. Lemon Squeezy documents `renews_at` as the end of the current billing cycle and when the next invoice will be issued.

API authentication remains server-side with a live API key. The API key is never returned by the safe preflight summary and must not be stored in source control.

Sources:
- https://docs.lemonsqueezy.com/guides/developer-guide/getting-started
- https://docs.lemonsqueezy.com/api/subscriptions/the-subscription-object
- https://docs.lemonsqueezy.com/api/subscription-invoices/the-subscription-invoice-object
