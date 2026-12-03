# WITNESS Release Truth v1

Date: 2026-10-07

## Purpose

This document is the release-truth snapshot for the current WITNESS integration phase.

It separates:
- code that is already on `main`;
- code that has been implemented and locally verified but is still outside `main`;
- live/provider behavior that is structurally implemented but not yet proven in the real service;
- human approval or authorization gates that must remain human-controlled.

No section in this document converts local evidence into a hosted-CI, production, payment, customer-value, or live-delivery claim.

## Release baseline

Current `main`:

`26e5456f518b8013c017ce132642315b165616aa`

Current `main` is the source-of-truth branch. Production is not to be promoted from an unapproved branch.

## Already integrated on main

The current `main` contains the commercial/authority foundations required for later customer delivery work, including:

- commercial plans and pricing configuration:
  - Free: $0;
  - Pro: $499/month/repository;
  - Enterprise Shield: $1,499/month/repository;
  - Protection Engine: $999 one-time, Enterprise-only;
- Owner Authorization and manual license issuance contracts;
- Authority-backed manual override/exceptional issuance;
- fulfillment and signed-license generation;
- Resend delivery adapter and durable delivery concepts;
- current source Terms, Privacy, and Refund pages aligned to the current provider/pricing direction;
- real-world corpus program and controlled-target policy;
- evidence-first product/release contracts.

These are code/source capabilities. They are not, by themselves, proof of live payment, live email delivery, or public production deployment.

## Implemented but not integrated into main

### PR #130 — Expanded compatibility certification

Head:

`348800cc2bdf67b27276d4847ebef75db0951c56`

Local evidence recorded on the PR:
- compatibility matrix: 11/11 PASS;
- full serial Node suite: 434/434 PASS;
- human-auth boundary regression: 20/20 PASS;
- package safety: PASS;
- WITNESS doctor: READY.

Important boundary:
framework/protocol names are not universal compatibility claims. Only the measured envelope is claimable.

### PR #132 — Refund entitlement policy

Head:

`26994adf91bb8648c5f0306c797310495f7286d0`

Local evidence recorded on the PR:
- refund + billing + fulfillment focused regression: 34/34 PASS;
- full local Node suite: 413/413 PASS;
- compatibility matrix on the branch: 10/10 PASS;
- `git diff --check`: PASS.

Selected business policy:
- final full refund -> revoke future entitlement at Authority;
- final partial refund -> observe only, no Authority mutation;
- ambiguous/invalid/over-refunded input -> fail closed;
- exact authenticated replay -> duplicate-safe;
- conflicting authenticated reuse -> conflict;
- signed offline licenses remain historical/cryptographic artifacts and do not infer current revocation state.

Live Lemon Squeezy refund execution remains unproven.

### PR #133 — Controlled Juice Shop workflow on current main

Head:

`589ad024a4a3462cc7212856be3f9f2329dc4467`

This is the refreshed manual-only controlled workflow for OWASP Juice Shop v20.2.0.

Local evidence recorded on the PR:
- `npm test`: 405/405 PASS;
- compatibility matrix: 10/10 PASS;
- diff check: PASS.

The workflow is explicitly local/authorized, non-destructive, and does not claim customer value.

### PR #134 — Measured Juice Shop evidence registration

Head:

`6df373b7f9b4a71b5b23aceaf0bd6a76453945fa`

It registers the previously generated owner-controlled Juice Shop evidence and explicitly records that the evidence predates the current `main` SHA.

It must not be read as current-main release certification until the corresponding integration/release gates are satisfied.

## Hosted CI truth

The GitHub-hosted Actions gate is still blocked by the unresolved account/runner boundary tracked in issue #111.

The latest affected hosted runs have failed before a runner starts:
- `runner_id=0`;
- `steps=null`;
- no job logs.

Therefore:

**Hosted CI = UNPROVEN / BLOCKED**

A local PASS is not substituted for the missing hosted gate.

## Public deployment truth

The public domain `witness-engine.com` is reachable, but its live legal pages have previously been observed as stale relative to current source pricing/provider wording.

Source legal pages on current `main` are aligned; production deployment of that source has not been promoted as part of this phase.

Therefore:

**Public production release alignment = PENDING**

No blind Vercel mutation is allowed while project scope/access remains unresolved.

## Commercial delivery truth

The system already has the structural path for:
`Authority -> fulfillment -> signed license -> delivery adapter`

The Resend adapter is present and uses:
- sender: `WITNESS Engine <licensing@witness-engine.com>`;
- WITNESS delivery id as an idempotency key;
- exact signed `witness-license.json` as the attachment.

But the following are still separate evidence gates:
- verified sender/domain at Resend;
- real provider acceptance;
- actual mailbox receipt;
- real payment -> entitlement -> license -> email end-to-end proof.

Therefore:

**Live customer license email = UNPROVEN**

## Human-controlled gates

The following remain intentionally human-controlled and are not to be automated away:

- customer/target authorization;
- owner authorization for exceptional/manual license issuance;
- human identity controls such as CAPTCHA, OTP/MFA, passkeys/security keys;
- approval to perform production mutation;
- approval to promote a release to the public domain;
- customer confirmation of business outcome/value.

Automation should handle deterministic work after its authorization boundary has been satisfied; it must not fabricate or bypass the authorization itself.

## Phase-1 completion rule

This phase is considered complete only when release truth is explicit and machine/project work is routed to the correct next gate.

The next implementation phase is the professional customer commercial experience:
1. owner-facing manual issuance that is understandable and safe;
2. customer-facing license delivery that does not expose raw JSON as the primary UX;
3. professional email content and download/onboarding path;
4. support mailbox routing verification;
5. automated tests for the customer journey.

This phase does not authorize a production deployment.

## Operating rule

Never mark a feature DONE merely because its code exists.

Use this vocabulary:

- INTEGRATED = present on `main`;
- BRANCH-PROVEN = tested on a non-main branch;
- LIVE-PROVEN = verified against the real external service;
- HUMAN-GATE = intentionally requires human authorization/approval;
- BLOCKED = an external/infrastructure gate prevents truthful release certification.

