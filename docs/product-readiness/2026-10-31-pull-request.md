# Pull request: `feature/phase-e-process-mining` → `main`

Base: `main` (`9f022cc`) · Head: `feature/phase-e-process-mining` (`61bff7b`) · 68 commits · 299 files · +35,450 / −941

---

## Summary

This branch has two halves, and it is large for that reason:

1. **The original branch work (process intelligence, Phases E–Q of the master handoff).** The Process Mining engine, investigation engine, claim checks, evidence and replay, and their tests and docs.
2. **The commercial-completion work done after that:** licensing, the owner console, Lemon Squeezy purchase-to-licence, refunds, the live activation gate, the site copy, and the closure records.

The commercial half is the part that changed most recently and the part that needs the closest review. The process-mining code is kept as before; the parts that are deferred or frozen are documented in `docs/product-readiness/2026-10-31-closure-register.md` rather than removed.

Start here:
- `docs/product-readiness/2026-10-31-closure-register.md` — what is ready, every remaining owner action (O1–O14) with its check, the smallest production setup, and the register.
- `CHANGELOG.md` (Unreleased) — the newest entries first, each with its gap, the change, and its tests.

## What is in it

**Licensing and the Authority**
- A production Authority runtime on PostgreSQL, with migrations 001–003 (including least-privilege), PEM key providers, leases and issuance bounds.
- The signing key can come from a file (`WITNESS_AUTHORITY_KEY_FILE`) or, for Vercel, a Secret environment variable (`WITNESS_AUTHORITY_KEY_PEM`). Exactly one; a malformed key stops the runtime before it connects to the database.
- Production trust-root verification; the built-in production key set is **empty** by design (the owner supplies the real key, O4).

**Billing and purchase-to-licence**
- Lemon Squeezy webhook over the raw body (HMAC), with direct HTTP tests: 400 refused, 409 retry-later, 502 upstream, 413 oversized, 500 otherwise.
- The first purchase binds Lemon's customer and subscription to the activation; later events must match.
- Fulfillment issues, signs and emails the licence; a failed email can be retried from the owner console.
- A test-mode rehearsal mode (`WITNESS_BILLING_MODE=rehearsal`) whose licences no production trust root accepts.
- **Refunds (new, last commit):** `subscription_payment_refunded` and `order_refunded` are verified and recorded on the activation. A full refund stops automatic renewal (400 `FULFILLMENT_RENEWAL_AFTER_REFUND`); a partial refund is recorded only. The licence already delivered stays valid until its `expiresAt`; the Authority record is unchanged.
- `package.json` now declares `pg` 8.23.1 (pinned). CI no longer installs it with `--no-save`.

**Owner console** (`witness-auth console`, loopback only)
- Server-side, one-time Ed25519 grants: `owner:read`, `checkout:create`, `license:deliver`, and issuance with `license:issue` + `manual-override`.
- Creates the Lemon Squeezy checkout link, shows licences, activations, refunds and the Authority audit, and retries a failed licence email.

**Claim checks and evidence**
- `witness claims report`, `equalsClaim`, replay before/after a fix, hash-chained evidence, release gate on a publisher-authenticated bundle, and the Claim Check operator workflow (`docs/claim-check.md`) with an end-to-end CLI test.

**Product scope and copy**
- Enterprise Shield is deferred and the Protection Engine add-on is withdrawn; both keep their code. Free is one repository, signed-out personas, licence issued on request (no self-service). Pro is $499 per repository per month, sold by request until checkout goes live.
- Site copy, terms and refund policy (v1.1) match that scope. **The site is not deployed by this PR.**

**Records**
- `docs/product-readiness/`: the master audit, the commercial packaging document, the feature evidence matrix, and the closure register.
- Ordinary docs and CHANGELOG entries for each change.

## Verification

Local, on this Windows machine, full suite (`node --test --import ./tests/support/isolated-home.mjs`):

**1036 tests: 1028 pass, 7 fail, 1 skip.**

### The 7 failures are environmental, and predate this branch

None of them touches this branch's changes. All 7 fail identically on `main`'s code on this machine.

| Test | Cause |
|---|---|
| `control plane serves dashboard and health endpoint` | This clone's `origin` is a `file://` URL, so `LICENSE_REPO_BINDING_UNAVAILABLE` |
| `evidence dashboard lists and verifies existing run artifacts without mutation` | Same: `file://` origin, `LICENSE_REPO_BINDING_UNAVAILABLE` |
| `JSON CLI inputs reject symlinks and files larger than the input budget before parsing` | `EPERM`: this Windows account cannot create symlinks |
| `file helper reads UTF-8 CSV from a concrete path` | `EPERM`: cannot create the symlink the test needs |
| `Rust4PM adapter rejects symlink inputs before invoking the engine` | `EPERM`: cannot create symlinks |
| `reads bounded OCEL JSON only from regular files and rejects oversized and symlink inputs` | `EPERM`: cannot create symlinks |
| `reads XES from a regular file and rejects symbolic-link inputs` | `EPERM`: cannot create symlinks |

5 are symlink `EPERM`; 2 are the dashboard's `file://` origin check. Both should pass on Linux and in CI, but **that has not been verified** — nothing on this branch has run on Linux or in CI.

### The 1 skip

`symlinked evidence artifact files are refused` — skipped with "file symlinks need elevated rights on this Windows account". It is the same Windows limitation as the 5 `EPERM` failures.

### Other local checks

- Document tests (`commercial-provider-truth`, `commercial-legal-surface`, `commercial-scope`): 8/8.
- `npm run pack:check`: passes; 264 files; no `node_modules` in the tarball.
- Focused runs for the latest changes: billing, console and site tests 125/125; key, gate, runtime and webhook tests 85/85.

### Not verified against real services

Every claim below rests on tests with stand-ins, not on a live service.

- **PostgreSQL:** the five `tests/postgres-*.integration.mjs` have not run. Every store, migration and least-privilege check has been exercised only against in-memory stores and stand-ins.
- **Lemon Squeezy:** no purchase of any kind, test mode or live. No store, product, variant, API key or webhook has been touched. The checkout, payment, binding, licence, email, renewal, cancellation and refund paths are tested through the real handler over HTTP against a stand-in Lemon Squeezy API.
- **Resend:** no real send. Licence delivery is tested with a stand-in `fetch` and a memory sink. The sending domain is not set up.
- **Vercel:** nothing is deployed from this branch. The signing key is not configured anywhere.
- **Vercel build (if merged):** whether the deployment puts `pg` into the function has not been checked.

**What CI needs, and what it has not run:**
- Every job in `.github/workflows/ci.yml` runs on `[self-hosted, linux, x64]`. No self-hosted runner means the jobs queue.
- The four PostgreSQL integration jobs need their databases as configured in the workflow. None of the `tests/postgres-*.integration.mjs` has run locally.
- Nothing on this branch has run on Linux, in CI or against PostgreSQL.

## Deployment impact

- **Merge may deploy production.** The live homepage is byte-for-byte `site/index.html` of GitHub `main`, so the Vercel project is served from `main`. If it is Git-connected, merging this PR publishes the new site copy and the new webhook handler. Review the PR's preview deployment before merging.
- The webhook answers 500 on any delivery until its environment is set; no checkout link exists yet, so nothing can be bought.
- Environment variables and the rehearsal/live procedure are in the closure register, section 2A. Nothing is deployed by this PR, and nothing was charged or sent.

## Reviewer focus

1. `services/billing/lemon-squeezy-adapter.js` — event dispatch, the refund path, idempotency keys, and the provider-account binding.
2. `services/billing/fulfillment.js` — the activation record gains `refunds` and `renewal`; both are new fields in a stored JSON document.
3. `services/billing/live-activation-gate.js` and `services/license-authority/runtime.js` — the key source rule (exactly one of PEM or file).
4. `package.json` — a new runtime dependency (`pg`), the first one.
5. The site and legal copy — it states a limitation (a delivered licence is not withdrawn on refund) that the owner's policy decision relies on.

## Not in this PR

- The production Authority key, the deployment, the release, and the first sale: owner actions O4 to O14.
- `docs/audits/` and `package-lock.json` are untracked and intentionally not included.

## Checklist

- [x] Tests added or updated for every change
- [x] `CHANGELOG.md` updated
- [x] Records updated (closure register, matrix, packaging document)
- [ ] CI green (needs a self-hosted runner)
- [x] No secrets, keys or credentials added
- [ ] Owner review of the legal text (refund policy, terms)

---

🤖 Generated with [[CC]](https://)
