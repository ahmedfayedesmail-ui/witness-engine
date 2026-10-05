# WITNESS Launch Readiness Reference — Historical Snapshot

> **Historical snapshot from 4 October 2026. Not current launch truth.** This file is retained for audit/history only.

The repository's current executable commercial source of truth is `src/commercial-config.js`, and current live billing is documented in `docs/live-billing-activation.md`. Current prices are Pro $499/month/repository, Enterprise Shield $1,499/month/repository, and Protection Engine $999 one-time/Enterprise-only.

Do not use the provider, pricing, CI, or release-state claims in this historical snapshot as current status. Current evidence must come from the latest main CI run, current launch-readiness documents, current provider configuration, and actual provider/account evidence.

Historical baseline retained below:



---

# WITNESS Launch Readiness Reference — 4 October 2026

> Owner-maintained operational snapshot. Evidence-first: verified state is separated from pending provider/account gates.

## Baseline

- Main baseline: `1b915b5856e6d17ff8e6b8f6433293546fad44ab`.
- Main CI Run #256: successful baseline.
- Current work is isolated in PR #49; `main` remains frozen.
- Package: `@witness-engine/cli` v0.9.1.

## Public positioning

- Core message: “WITNESS learns your application's behavior and catches dangerous changes before they ship.”
- Public product language avoids exposing internal “Temporal Behavioral Memory” terminology.
- Public solidarity statement: **FREE PALESTINE 🇵🇸**.
- First-scan path: install → prove control → bounded scan → audit → evidence.

## Public proof

- Current public landing proof: 3 pages explored.
- 3 business actions inventoried.
- 8 safe state transitions.
- 1 confirmed finding: 1 Medium, 0 Low, 0 High.
- 0 business-truth checks.
- 0 business-truth contradictions.
- The page must not describe zero business-truth checks as comprehensive business-truth verification.

## Commercial configuration

- Free: $0; public repositories; Full Scan + Auto-generation; 1 repository / 1 scan.
- Pro: $299 per repository / month; Full Scan + Auto-generation.
- Enterprise Shield: $999 per repository / month; Pro plus Multi-persona Collision, Evidence Dashboard, Cross-origin Observation, Strict Release Gate.
- Protection Engine Add-on: **$599 one-time per repository**, planned offer; not yet a live provider SKU or WITNESS entitlement.
- New Enterprise activation planning total when the Add-on is selected: $999 first month + $599 one-time = $1,598 initial payment; thereafter $999 per repository / month.

## Billing tracks

- Lemon Squeezy: primary live-billing target; current blocker is external verification/support.
- Paddle: backup track; Sandbox catalog has the WITNESS product, Pro monthly price, and Enterprise Shield monthly price. Paddle Live remains untouched.
- Do not claim a real provider payment without provider-side evidence.

## Fulfillment and licensing

- Signed `witness-license.v1` with Ed25519; CLI has no private signing key.
- License verification fails closed with dedicated exit code 13.
- Authority owns lifecycle states and lease orchestration.
- Owner Authorization v1 is separate from license signing and uses Ed25519 scopes including `license:issue`, `manual-override`, and `perpetual-license` for perpetual Enterprise issuance.
- Real Owner Perpetual Enterprise Shield license is not fabricated; it awaits secure real signing inputs outside the repository.
- Resend delivery boundary is implemented; production/provider credentials remain external.

## Provider safety

- Payment provider webhooks must verify the raw-body signature before parsing/mutation.
- Idempotency and concurrency protections must remain in place.
- Provider adapters may exist in dormant/non-primary form; adapter presence does not equal live provider status.
- Live checkout remains blocked until provider product/variant, webhook, fulfillment, and entitlement evidence are proven.

## Current public-site work in PR #49

- Legal pages: Terms, Privacy, Refund.
- Footer/legal/support navigation.
- Compact hamburger navigation.
- Enterprise Add-on UX.
- Visible Free Palestine statement.
- Documentation refreshed for current billing/proof truth.

## Owner-only gates

1. Review the PR #49 Vercel Preview visually.
2. Merge PR #49 only after GitHub CI and Vercel are green.
3. Verify the production `witness-engine.com` surface after deployment.
4. Submit `witness-engine.com` for Paddle Website Approval.
5. Complete Paddle identity verification only inside Paddle when requested; never send identity documents to the repository or chat.
6. Do not activate Paddle Live checkout until live product/price/domain/webhook and WITNESS entitlement boundaries are proven.

## Do-not-forget rules

- Do not unfreeze `main` for cosmetic drift unless evidence or a business gate requires it.
- Do not invent a live checkout, live payment, live provider approval, or real customer evidence.
- Do not put provider secrets, signing private keys, or identity documents in source control.
- Do not turn existing Enterprise-included features into paid add-ons without an explicit commercial contract.
- The $599 Protection Engine Add-on is a one-time charge, not a monthly recurring charge.