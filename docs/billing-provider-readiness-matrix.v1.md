# WITNESS Billing Provider Readiness Matrix v1

This matrix records provider capability and WITNESS evidence without treating an adapter, sandbox object, or documentation claim as proof of live readiness.

## Gate

A provider may be selected as live only after all six gates are proven:

1. Checkout
2. Webhook authentication and delivery
3. Fulfillment into WITNESS
4. Authority / lease transition
5. Refund and cancellation behavior
6. Security and launch readiness

A provider that is merely documented or available in a sandbox remains a candidate.

## Lemon Squeezy — current implemented candidate

| Gate | Current state | Evidence boundary |
| --- | --- | --- |
| Checkout | IMPLEMENTED / LIVE UNPROVEN | WITNESS has the Lemon integration path, but no verified live checkout URL or real-money transaction evidence is recorded. |
| Webhook | IMPLEMENTED / LIVE UNPROVEN | Raw-body HMAC-SHA256, X-Signature, X-Event-Name binding, custom-data correlation, and supported subscription events are implemented. Lemon documents the same signing and webhook model. |
| Fulfillment | LOCAL PROVEN / LIVE UNPROVEN | Local WITNESS tests prove authenticated payment → fulfillment → signed license delivery and replay safety. No real-money customer fulfillment evidence is recorded. |
| Authority / lease | LOCAL PROVEN / LIVE UNPROVEN | Local tests prove payment/renewal/cancel mappings through the existing Authority and lease boundary. |
| Refund / cancellation | LOCAL PROVEN / LIVE UNPROVEN | subscription_cancelled maps to cancel. `subscription_payment_refunded` now applies the explicit neutral refund policy: full final refund -> Authority revoke; partial final refund -> durable observation-only; ambiguous/non-final/invalid refund evidence -> fail closed. Exact replay and conflicting authenticated content are covered by regression evidence. |
| Security / launch | INCOMPLETE | Security regression evidence exists locally; public legal surface is corrected on the release candidate, but production/domain verification and provider launch evidence remain open. |

Industry references:
- Lemon Squeezy webhook signing: https://docs.lemonsqueezy.com/help/webhooks/signing-requests
- Lemon Squeezy webhook requests: https://docs.lemonsqueezy.com/help/webhooks/webhook-requests
- Lemon Squeezy event types: https://docs.lemonsqueezy.com/help/webhooks/event-types
- Lemon Squeezy subscription object: https://docs.lemonsqueezy.com/api/subscriptions/the-subscription-object
- Lemon Squeezy refunds and chargebacks: https://docs.lemonsqueezy.com/help/payments/refunds-chargebacks

## Paddle — fallback provider candidate

| Gate | Current state | Evidence boundary |
| --- | --- | --- |
| Checkout | PROVIDER CAPABILITY VERIFIED / WITNESS UNIMPLEMENTED | Paddle documents Checkout and subscription billing, but the current WITNESS repository has no Paddle runtime adapter. |
| Webhook | PROVIDER CAPABILITY VERIFIED / WITNESS UNIMPLEMENTED | Paddle documents Paddle-Signature verification, notification destinations, retries, and subscription/transaction events. |
| Fulfillment | PROVIDER CAPABILITY VERIFIED / WITNESS UNIMPLEMENTED | Paddle documents transaction.paid / transaction.completed and subscription lifecycle provisioning. |
| Authority / lease | UNPROVEN | No Paddle adapter currently binds provider events into WITNESS Authority or lease orchestration. |
| Refund / cancellation | UNPROVEN | Provider APIs support subscription lifecycle management, but WITNESS has no Paddle-specific mapping or evidence. |
| Security / launch | UNPROVEN | No WITNESS Paddle integration test, real webhook evidence, verified live catalog, real-money fulfillment proof, or production/domain readiness evidence is recorded. |

Industry references:
- Paddle webhooks: https://developer.paddle.com/webhooks/
- Paddle webhook lifecycle: https://developer.paddle.com/webhooks/about/how-webhooks-work/
- Paddle transaction.completed: https://developer.paddle.com/webhooks/transactions/transaction-completed/
- Paddle subscription.created: https://developer.paddle.com/webhooks/subscriptions/subscription-created/
- Paddle provisioning: https://developer.paddle.com/build/subscriptions/provision-access-webhooks/

## Current decision

**No provider is readiness-complete.**

Lemon Squeezy is the current implemented candidate because the WITNESS runtime exists and has strong local evidence.

Paddle remains the fallback candidate because the provider capabilities are documented, but WITNESS implementation and real integration evidence are absent.

Selection remains evidence-based. The first provider to close every gate above with direct WITNESS evidence becomes the live provider; the other becomes Backup/Dormant.
