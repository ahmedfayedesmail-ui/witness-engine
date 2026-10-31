# Operational Launch Gates

This layer separates repository readiness from production activation.

## Production secret boundary

The repository contains only `.env.production.example`. The populated `.env.production` file and `.witness-vault/` directory are Git-ignored.

Prepare the local layout with:

```bash
node scripts/prepare-production-vault.mjs
```

The local Authority private-key target is:

```text
.witness-vault/authority-private.pem
```

On Vercel the key is not deployed as a file. It is stored as the Secret environment variable `WITNESS_AUTHORITY_KEY_PEM` (`docs/live-billing-activation.md`, Deployment on Vercel).

Provider credentials should live in the production platform secret store. Do not paste live credentials into GitHub, pull requests, issues, or chat.

## Vercel public-proof pipeline

The repository contains a small static sales surface in `site/`.

Vercel uses:

```text
node scripts/build-vercel-public-proof.mjs
```

The build accepts an already-signed public proof from `WITNESS_PUBLIC_PROOF_JSON`, `WITNESS_PUBLIC_PROOF_FILE`, or an HTTPS `WITNESS_PUBLIC_PROOF_URL`.

Before copying the proof into the deployment output, the build verifies the Ed25519 publisher signature. A failed verification fails the build.

The landing page reads `/witness-public-proof.json` at runtime. Numeric metrics are never embedded in the landing-page source.

An optional signed single-workflow proof can also be supplied with `WITNESS_CRITICAL_WORKFLOW_JSON` plus `WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY_FILE` or `WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY`. The build verifies its Ed25519 signature and requires its source run id to match the main public proof run. When present, the landing page exposes the observed workflow status without publishing the full route/expected-state policy.

The public verification key is supplied with `WITNESS_PUBLIC_PROOF_PUBLIC_KEY_FILE` or `WITNESS_PUBLIC_PROOF_PUBLIC_KEY`.

This repository preparation does not create or modify the existing Velora Vercel project.

## Post-launch preflight

Run:

```bash
node scripts/post-launch-preflight.mjs
```

For the strict operational gate:

```bash
node scripts/post-launch-preflight.mjs --strict
```

The script:

- validates the existing fail-closed live billing gate;
- opens a real Authority PostgreSQL connection and runs `SELECT 1`;
- checks the public site over HTTPS when configured;
- verifies the signed public proof when configured;
- checks the configured billing health endpoint;
- checks the configured Lemon Squeezy webhook health endpoint.

The strict mode requires all public/billing/webhook URLs and public-proof inputs needed to perform those checks.

The live Lemon configuration also requires the Enterprise + Protection Engine variant when that add-on is part of the commercial activation contract.

## Important evidence boundary

A healthy HTTP endpoint proves reachability, not provider-delivered webhook evidence.

The final provider gate requires an actual provider-side event and application-side evidence of:

```text
Lemon Squeezy provider event
→ X-Signature HMAC verified over raw body
→ exact event/resource validation
→ store/plan/customer/repository binding
→ authoritative subscription enrichment
→ idempotency accepted
→ Authority transition applied
→ lease orchestration completed
→ signed entitlement/license delivery
```

The preflight intentionally does not create a charge or move real money.

## Current repository truth

The current provider state is **parallel evaluation**: Lemon Squeezy is the current implemented billing-provider candidate, while Paddle is the fallback provider candidate. No provider is treated as final or live until the provider-readiness gate proves checkout, webhook, fulfillment, Authority/lease, refund/cancel, security, and launch readiness.

The repository preserves dormant/non-primary provider code only where existing tests and provider-neutral boundaries depend on it. Provider selection is controlled by the verified activation state; no provider is treated as live merely because an adapter exists in source or a sandbox catalog exists.

The WITNESS sales surface is the Vercel project `witness-engine-sales`. Its public-proof build verifies the signed proof artifact before copying it into the deployment output.

## Public proof wording

The current public landing page is backed by the authenticated public proof feed and presently displays:

- 3 pages explored;
- 3 business actions inventoried;
- 8 safe transitions;
- 1 confirmed finding;
- 1 medium, 0 low, 0 high;
- 0 business-truth checks;
- 0 business-truth contradictions.

The page explicitly states that no business-truth checks were executed in that run. Because the check count is zero, the public page must not describe the run as comprehensive business-truth consistency verification.
