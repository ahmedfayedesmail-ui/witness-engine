# Commercial Configuration + Owner Authorization v1

## Commercial configuration

Contract: `witness-commercial-config.v1`

Configured plans:

| Plan | Monthly price | Unit | Features |
|---|---:|---|---|
| Free | $0 | repository | full-scan, auto-generation |
| Pro | $499 | repository | full-scan, auto-generation; Deep Behavioral core (bounded counterfactuals, reachable invalid-state analysis, behavioral causality/archaeology evidence) |
| Enterprise Shield | $1,499 | repository | full-scan, auto-generation, multi-persona-collision, evidence-dashboard, cross-origin-observation, strict-release-gate; Deep Behavioral full proof depth |

The EGP values in code are display approximations supplied by product configuration. They are not an FX engine and are not billing authority.

The Free plan requires a signed license, which names one repository. Free runs signed-out personas only; a saved session (signed-in personas) needs Pro. Collision and Evidence Dashboard are disabled by entitlement. There is no automatic telemetry or hidden lead-collection path in the local engine.

Each plan and add-on also says whether it is on sale (`availability`): Free and Pro `available`, Enterprise Shield `deferred`, the Protection Engine add-on `withdrawn` (not sold separately; `witness protect` is part of Enterprise Shield). A purchase of an offer that is not on sale is refused before any license exists.

A signed license remains mandatory. Missing license is fail-closed.

Usage limits are commercial policy declarations; authoritative metering should be enforced by the control-plane/billing service rather than by mutable local files.

## Owner authorization

Contract: `witness-owner-authorization.v1`

Owner identity is represented by a separately signed, short-lived Ed25519 authorization assertion. It has:

- a key id;
- owner subject;
- authority audience;
- validity window;
- scopes;
- nonce;
- Ed25519 signature.

The owner authorization key is separate from the license-signing key. Possession of a license signing key is never treated as proof of Owner identity.

Owner authorization validity is capped at 15 minutes from `issuedAt` to `expiresAt`. Longer windows are rejected before Authority mutation.

Each Owner grant (`grantId`) is one-time-use. Authority serializes first use on the grant id, records a safe `owner.authorization.used` audit event, and rejects later reuse with `OWNER_AUTH_REPLAYED`. The replay marker is part of the same transaction as create ? activate ? sign ? audit, so signing failure rolls it back.

Required scopes for manual issuance are:

- `license:issue`
- `manual-override`

A perpetual developer Enterprise Shield license additionally requires:

- `perpetual-license`

The owner console (below) reads with a grant whose only scope is `owner:read`. A read grant cannot issue, and an issuance grant is refused for a read. A checkout link is created with a grant whose only scope is `checkout:create`, and a failed license email is retried with a grant whose only scope is `license:deliver`.

## Manual override

Manual issuance follows:

~~~text
Authenticated Owner
  |
signed owner authorization
  |
manual override guard
  |
Authority Core
  |
transactional persistence + signing provider
  |
witness-license.v1
~~~

The issued license records:

- `billingStatus: MANUAL_OVERRIDE`;
- issuance type `manual-override`;
- owner subject;
- authoritative commercial plan/features;
- authority generation and signing key id.

The owner grant itself is not copied into the license. Only safe identifiers are persisted in audit/license metadata.

Manual issuance is a single Authority transaction covering license creation, activation, signed license generation, and the associated audit events. A signing or validation failure rolls the whole issuance back rather than leaving an active partial record.

## CLI

The internal Authority control entrypoint is:

~~~bash
witness-auth issue   --customer <id>   --repo https://github.com/OWNER/REPO   --plan enterprise-shield   --expires +30d   --owner-auth ./owner-grant.json   --owner-public-key ./owner-public.pem   --output ./license.json
~~~

Free issuance uses `--free` and a validity window:

~~~bash
witness-auth issue   --customer <id>   --repo https://github.com/OWNER/REPO   --free   --expires +30d   --owner-auth ./owner-grant.json   --owner-public-key ./owner-public.pem   --output ./license.json
~~~

The developer perpetual path is intentionally restricted. When `--addon protection-engine` is present, the signed license carries the exact Protection Engine add-on entitlement:

~~~bash
witness-auth issue   --customer owner:ahmed   --repo https://github.com/OWNER/REPO   --plan enterprise-shield   --perpetual   --addon protection-engine   --owner-auth ./owner-grant.json   --owner-public-key ./owner-public.pem   --output ./license.json
~~~

The deployment must provide:

`WITNESS_AUTHORITY_DATABASE_URL`
`WITNESS_AUTHORITY_KEY_PEM` (the signing key's PEM text) or `WITNESS_AUTHORITY_KEY_FILE` (its path), not both
`WITNESS_AUTHORITY_KEY_ID`

Owner public key configuration may use `WITNESS_OWNER_PUBLIC_KEY` or `WITNESS_OWNER_PUBLIC_KEYS`.

An Owner grant is signed on the owner's machine with the owner's private key:

~~~bash
witness-auth grant   --owner-key ./owner-private.pem   --kid owner-default   --subject owner:<id>   --scope owner:read   --ttl 300   --output ./read-grant.json
~~~

Issuance grants take `--scope license:issue --scope manual-override`; checkout grants take `--scope checkout:create` alone, and delivery grants `--scope license:deliver` alone. Validity is at most 900 seconds (default 300). The file is written once, mode 600, and never overwritten; the command prints the grant id, scopes and expiry, not the grant.

## Web Control Panel

The existing loopback-only WITNESS Control Plane exposes:

- `/api/commercial-config` — safe commercial configuration;
- Owner Commercial Control UI;
- `POST /api/owner/issue` — manual issuance guard.

The browser provides the signed Owner authorization grant. The server verifies it against its configured Owner public key and calls the Authority Core.

The license download contains only the signed license envelope. Private signing material never enters the response or browser bundle.

This panel does not run in production today. `witness serve` needs an Enterprise Shield license with `evidence-dashboard` before it starts; with no production license key pinned (`src/trust-roots.js`) such a license verifies only with `WITNESS_UNLICENSED_DEV=1`, and the production Authority runtime refuses to start beside that flag. With no license `witness serve` exits 13 (`LICENSE_REQUIRED`); with development mode and the Authority configured it exits 2. Use the owner console instead.

## Owner console

`witness-auth console [--host 127.0.0.1] [--port 4318]` starts a loopback-only page. It needs the production Authority configuration (`WITNESS_AUTHORITY_*`) and the Owner public key, and no customer license. It reads activations from the fulfillment table on the same database. Every request carries its own signed Owner grant, verified on the server:

- `POST /api/owner/overview` needs a grant whose only scope is `owner:read`. It returns the latest 100 licenses, activations and Authority audit entries, the last 50 console log entries, offer availability and health checks (production license key, development mode, live billing gate or test-mode rehearsal, offers not on sale, failed license deliveries, sources that could not be read). It returns identifiers, states, amounts and dates. It never returns a signed license, a lease, a key, a nonce, an event hash, a buyer's email or a provider secret; the server refuses to send an overview containing such a field.
- `POST /api/owner/issue` is the manual override above, bounded to at most 366 days. Open-ended licenses are issued only from the CLI with `perpetual-license`.
- `POST /api/owner/checkout` needs a grant whose only scope is `checkout:create`. It takes a buyer email, an exact GitHub repository URL, a plan on sale that has a checkout variant (today Pro) and an optional customer id. It prepares the activation and creates a Lemon Squeezy checkout for it through the API, and returns the checkout link. The repository binding is recorded as `owner-attested`, with the grant id as its proof: the owner vouches that the buyer controls the repository, and WITNESS does not check it. The route needs `WITNESS_LEMONSQUEEZY_API_KEY`, `WITNESS_LEMONSQUEEZY_STORE_ID` and `WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID` and answers 503 without them. With `WITNESS_BILLING_MODE=rehearsal` the links are Lemon Squeezy test-mode links and the Authority key id must start with `rehearsal-` (`docs/live-billing-activation.md`, Rehearsal). If Lemon Squeezy does not create the checkout, the activation is cancelled. The license is issued by the webhook once the payment is confirmed (`docs/live-billing-activation.md`, Selling Pro).
- `POST /api/owner/deliver` needs a grant whose only scope is `license:deliver`. It takes an activation id and sends the license already signed for it to the email given at checkout, through Resend, as the webhook does; use it when Health or the Activations table shows a failed delivery. Nothing is signed again, and a license already delivered is not sent twice (`duplicate`). It needs `WITNESS_EMAIL_PROVIDER=resend`, `WITNESS_RESEND_API_KEY` and `WITNESS_LICENSE_EMAIL_FROM` and answers 503 without them; 404 for an unknown activation, 409 when it has no license yet or a send is in flight, 502 when Resend refuses. The answer and the log name the activation and the license, never the email. A buyer who lost the email, or gave a wrong address, needs a manual override.

A read, checkout or delivery grant is spent the first time the console accepts it (a checkout or delivery grant after its input is checked, so a typo does not spend it), and a second use is refused with 409 `OWNER_AUTH_REPLAYED`; issuance grants are spent in the Authority as before. Every request to these routes is appended to `owner-console-log.jsonl` in the WITNESS home (mode 600), naming the grant only when it verified. Requests the loopback guard refuses (foreign Host or Origin, cross-site, not JSON) are not logged. Run one console process per log file; an unreadable log line stops grant checks rather than being skipped. There is no delete, refund or revoke control.

## Billing boundary

Lemon Squeezy is the current implemented billing-provider candidate / Merchant of Record path. Provider selection remains subject to the provider-readiness gate; no provider is final or live solely because an adapter exists.

The target architecture is:

~~~text
Lemon Squeezy
      |
verified billing adapter
      |
Authority State Machine
      |
transactional persistence
      +
key-management provider
      |
signed license/lease
      |
local WITNESS verifier
~~~

Billing state does not become scanner authorization logic.

## Auditability

Every manual issuance is associated with the Authority audit event chain for the created license. The audit records the issuing Owner subject and grant id, while the signed license exposes only safe identifiers. No Owner private key or authorization token is persisted.

## Security invariants

- Missing Owner authorization: fail closed.
- Invalid signature: fail closed.
- Unknown Owner key id: fail closed.
- Expired Owner grant: fail closed.
- Owner authorization TTL above 15 minutes: fail closed.
- Reused Owner grant id: fail closed with `OWNER_AUTH_REPLAYED`.
- Missing scope: fail closed.
- Perpetual issuance without `perpetual-license`: fail closed.
- Owner console read with any scope besides `owner:read`: fail closed.
- Reused owner console read grant: fail closed with `OWNER_AUTH_REPLAYED`.
- Owner console checkout with any scope besides `checkout:create`, or a reused checkout grant: fail closed.
- Owner console delivery retry with any scope besides `license:deliver`, or a reused delivery grant: fail closed.
- Owner console bound to anything but loopback: refused at startup.
- Owner console whose checkout links disagree with its Authority key (test-mode links with a production key, or the reverse): refused at startup.
- Pro/Free/Enterprise features are exact and deterministic.
- No production DB migration executes automatically.
- No provider credentials are committed.
- No private keys are included in the npm package.
