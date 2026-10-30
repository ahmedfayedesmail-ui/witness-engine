# WITNESS Engine 0.9.1 — Quick Start Guide

This guide is the launch-facing CLI contract for WITNESS 0.9.1.

WITNESS is local-first. A URL is not permission: deep scanning requires an explicit authorization grant, and destructive/commercial actions remain denied by default.

## 0. First-run preflight

Before the first scan, run the deterministic onboarding check:

```bash
witness onboarding --url https://staging.example --repo .
```

The command checks the local runtime, repository and bounded target reachability, then gives the exact authorization step. It never treats URL reachability as permission.

## 0. Five-minute first scan path

For the fastest useful first run, follow this sequence:

1. Install: `npm install @witness-engine/cli`
2. Prove control of a staging target with an origin-scoped authorization grant.
3. Run a bounded safe scan with `witness scan`.
4. Open the generated `report.html` Behavioral Audit.
5. Verify the evidence chain with `witness verify`.

This is an onboarding target, not a universal timing guarantee; browser setup, target size and network conditions can change runtime.

## Requirements

Use Node.js 20 or newer.

From a checked-out repository:

```bash
npm install
npx witness doctor
```

To repair or provision the Playwright browser layer:

```bash
npx witness setup
```

## 1. Authorize a remote staging target

Generate an ownership challenge:

```bash
witness target challenge --url https://staging.example
```

Publish the challenge using the selected verification method, then verify the token and write an authorization grant:

```bash
witness target verify \
  --url https://staging.example \
  --challenge ./challenge.json \
  --output ./grant.json
```

The grant is origin-scoped and time-limited. Do not treat the grant as authentication credentials.

## 2. Authorize a local/private development target

For a repository and target that you control locally, create a local-repository grant:

```bash
witness target authorize-local \
  --url http://127.0.0.1:4173/ \
  --repo /path/to/your/repository \
  --output ./local-grant.json
```

Run the scan with `--local`:

```bash
witness scan \
  --url http://127.0.0.1:4173/ \
  --repo /path/to/your/repository \
  --grant ./local-grant.json \
  --local \
  --mode full \
  --personas auto \
  --explore \
  --output ./witness-run
```

`--local` is an explicit alias for `--allow-private-origin`. It never bypasses the authorization grant requirement.

## 3. Run a normal safe scan

A typical staging scan is:

```bash
witness scan \
  --url https://staging.example \
  --repo /path/to/repository \
  --grant ./grant.json \
  --mode full \
  --personas auto \
  --explore \
  --output ./witness-run
```

Authenticated personas require real Playwright storage-state profiles. WITNESS never fabricates authentication.

## 4. Verify evidence

A WITNESS run contains structured evidence, a result, coverage and release-gate artifacts.

For a hash-chain verification:

```bash
witness verify --bundle ./witness-run
```

For a publisher-authenticated bundle, configure the trusted Ed25519 public key and require the publisher signature:

```bash
witness verify \
  --bundle ./witness-run \
  --evidence-public-key ./evidence-public.pem \
  --require-evidence-signature
```

Publisher authentication establishes who signed the final manifest and detects later modification. It does **not** encrypt the evidence bundle.

## 5. Commercial feature contract

The commercial plan is deterministic and license-backed.

**Pro ($499/month per repository)** includes the core scan and auto-generation features, the Pro Deep Behavioral layer, and scans with a saved session (signed-in personas); Free runs signed-out personas only. Evidence Dashboard access, Multi-Persona Collision, Cross-Origin Observation and Strict Release Gate require **Enterprise Shield ($1,499/month per repository)**, which is not on sale yet. The **Protection Engine Add-on is not sold separately**: `witness protect` is part of Enterprise Shield release governance and needs its `strict-release-gate` entitlement.

When a valid Pro license attempts an Enterprise Shield-only operation, the CLI uses a customer-facing notice instead of exposing a raw entitlement error. While Enterprise Shield is not on sale, the notice offers no upgrade:

```text
[WITNESS NOTICE]: The Evidence Dashboard/Collision detection is exclusive to the Enterprise Shield plan, which is not on sale yet.
```

The underlying license audit remains recorded for support and diagnostics.

## 6. License lifecycle and renewal

A valid signed license is checked locally for signature, exact repository binding, active status, validity window and feature entitlements.

When the license lease is within seven days of expiry, the CLI emits a warning at the start of a scan:

```text
[WITNESS WARNING]: License lease expires in N days (...). Renew before expiry to avoid a fail-closed CLI stop (exit code 13).
```

After expiry, license validation remains fail-closed and returns exit code **13**.

Any short post-renewal grace period for live automatic-renewal failures is intentionally provider-backed. It is an activation/deployment gate rather than a local client-side clock bypass. Until live billing state is authoritative, WITNESS must not invent renewal success or silently continue after an expired license.

## 7. License validation failures and support

License validation failures use the dedicated exit code 13.

The CLI provides the owner support path without exposing signing material:

```text
[WITNESS ERROR]: License validation failure (Code 13). For urgent manual override or technical support, contact the owner at support@witness-engine.com.
```

A second diagnostic line identifies the safe license error code, and a structured support-audit tuple is emitted.

No private signing key, secret API key, webhook credential or customer credential should be pasted into chat, committed to the repository, or embedded in a license artifact.

## 8. Owner manual override

Exceptional license issuance is an operator action, not an ordinary customer flow.

The local Control Plane can expose Owner Commercial Control only when the server is configured with the Authority persistence/key boundary and a valid signed Owner authorization grant. The Owner authorization grant is checked separately from the license signing key.

The operator flow is intended for exceptional support cases only:

`support request → verify customer/repository → authorize manual override → issue signed exception license → customer re-runs validation`

The normal system remains fail-closed; manual override is the human exception gate.

## Launch scope for 0.9.1

This guide documents the combined 0.9.1 launch contract.

The evidence publisher-authenticity implementation is delivered separately from the docs/CLI hardening. Live Lemon Squeezy credentials, webhook registration, settlement and payout operations remain operational deployment gates and are not substituted with sandbox fixtures.

For the authoritative implementation details, also see:

- `docs/evidence-signing.md`
- `docs/evidence-dashboard.md`
- `docs/public-release.md`


The executable pricing source of truth is `src/commercial-config.js`. Customer-facing documentation must match it; marketing copy must not invent discounts or alternate list prices.
