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
- checks the configured Stripe webhook health endpoint;
- checks the configured Paymob webhook health endpoint.

The strict mode requires all public/billing/webhook URLs and public-proof inputs needed to perform those checks.

## Important evidence boundary

A healthy HTTP endpoint proves reachability, not provider-delivered webhook evidence.

The final provider gate requires an actual provider-side event and application-side evidence of:

```text
provider event
→ signed callback received
→ Paymob HMAC verified
→ idempotency accepted
→ Authority transition applied
→ lease orchestration completed
```

The preflight intentionally does not create a charge or move real money.

## Current repository truth

The WITNESS repository currently contains Stripe and Paymob billing adapters plus Authority/lease orchestration, but the current live launch contract instantiates Paymob only. It does not contain a provider webhook HTTP server or an existing WITNESS Vercel sales project.

Therefore this preparation creates the contracts and checks without inventing a webhook endpoint or repurposing the Velora deployment.

## Public proof wording

The recorded Velora Monster #1 proof contains:

- 40 pages explored;
- 1,836 actions inventoried;
- 88 safe transitions;
- 29 confirmed findings;
- 20 medium, 9 low, 0 high;
- 0 business-truth checks;
- 0 business-truth contradictions observed.

Because business-truth checks were zero, the public page must not describe this as 100% consistent verification.
