# Paddle Domain Review — WITNESS (Historical / Deprecated)

> **Deprecated provider track.** This document is retained as historical planning context only. It is **not** the current billing source of truth.

WITNESS selected **Lemon Squeezy as the sole live billing provider / Merchant of Record**. Paddle is not the live provider and must not be presented to customers as an active checkout path.

For current billing truth, use:
- `docs/billing-contract.md`
- `docs/live-billing-activation.md`
- `api/webhooks/lemonsqueezy.js`
- `services/billing/lemon-squeezy-adapter.js`
- `src/commercial-config.js`

Historical Paddle-domain-review material below is retained only to preserve decision history. Any old Paddle pricing, approval steps, or provider assumptions in this file are not executable launch instructions and must not be reused.

## Explicit boundary

- No Paddle Live checkout.
- No Paddle webhook activation.
- No Paddle provider secret in WITNESS.
- No customer-facing claim that Paddle is the current billing provider.
- Lemon Squeezy remains the sole live billing/Merchant-of-Record path.

Any future provider change requires a new explicit commercial/architecture decision and evidence-gated implementation; it must not be inferred from this historical document.


---

# Paddle Domain Review — WITNESS

This checklist prepares the public WITNESS domain for Paddle review without activating Paddle Live or changing the current production billing provider.

## Current boundary

- Paddle work in this branch is public-site/domain readiness only.
- Paddle Sandbox catalog setup is complete for the WITNESS product with Pro and Enterprise Shield monthly prices. The Protection Engine Add-on remains a planned $599 one-time offer and is not yet mapped to a live provider SKU or WITNESS entitlement.
- Paddle Live remains untouched.
- Lemon Squeezy remains the current primary live-billing target until its verification/support path is resolved.
- No provider secret, API key, webhook signing secret, or live credential is stored in this repository.

## Public domain surface

The following pages are published from `site/`:

- `/` — product description, pricing, feature scope, support path, and proof summary.
- `/terms.html` — WITNESS Terms & Conditions.
- `/privacy.html` — WITNESS Privacy Policy.
- `/refund-policy.html` — WITNESS Refund Policy.

The homepage footer links directly to all three legal pages and the support address.

## Paddle review readiness

Before submitting the domain in Paddle, confirm on the deployed site:

1. `https://witness-engine.com/` loads successfully over HTTPS.
2. Pricing is visible and matches the current WITNESS commercial configuration:
   - Free: $0
   - Pro: $299 / repository / month
   - Enterprise Shield: $999 / repository / month
   - Protection Engine Add-on: $599 one-time / repository (optional)
3. Product capabilities/deliverables are clearly described.
4. The optional Protection Engine Add-on is presented at $599 one-time per repository; for a new Enterprise activation the planning first payment is $1,598 ($999 first month + $599 one-time Add-on), then $999 / repository / month.
5. Terms, Privacy, and Refund pages are reachable from site navigation/footer.
6. Support contact is visible.
7. The public site only claims capabilities and payment flows that are actually implemented.
8. No checkout URL is presented as live until the provider and variant are actually verified.

Paddle's current domain-review guidance requires a clear product description, pricing, key features/deliverables, Terms & Conditions, Refund Policy, Privacy Policy, an identifiable company/sole-proprietor brand in the Terms, and a live HTTPS site. Manual review is estimated at 5–7 business days when required.

## Manual Paddle steps

These actions require the owner's Paddle account and should be completed in Paddle itself:

1. Open Paddle website approval for the live account.
2. Submit `witness-engine.com`.
3. Wait for domain approval before launching a live Paddle checkout from the domain.
4. Complete identity verification when Paddle requests it. For an individual/sole trader, business verification is not required, but identity verification may require a government-issued ID and proof of address.
5. Keep all identity documents inside Paddle's verification flow only; do not commit or send them to WITNESS.

## After domain approval

Do not wire Paddle Live checkout yet merely because the domain is approved.

The safe order is:

`Domain approval → identity/account verification → live product/price verification → live checkout integration → webhook configuration → fulfillment/entitlement proof → one controlled real-money transaction → evidence review`

Any step that lacks provider evidence remains pending.