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

The Free plan requires a signed license and declares a public-repository policy with configured usage limits of one repository, one scan and one generated draft. Collision and Evidence Dashboard are disabled by entitlement. There is no automatic telemetry or hidden lead-collection path in the local engine.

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
`WITNESS_AUTHORITY_KEY_FILE`
`WITNESS_AUTHORITY_KEY_ID`

Owner public key configuration may use `WITNESS_OWNER_PUBLIC_KEY` or `WITNESS_OWNER_PUBLIC_KEYS`.

## Web Control Panel

The existing loopback-only WITNESS Control Plane exposes:

- `/api/commercial-config` — safe commercial configuration;
- Owner Commercial Control UI;
- `POST /api/owner/issue` — manual issuance guard.

The browser provides the signed Owner authorization grant. The server verifies it against its configured Owner public key and calls the Authority Core.

The license download contains only the signed license envelope. Private signing material never enters the response or browser bundle.

## Professional customer delivery

The customer-facing message is defined by `witness-customer-license-delivery.v1` in `src/license-delivery.js`. The visible email presents plan, repository, license id, validity, onboarding steps and support contact. The signed `witness-license.json` remains an attachment rather than inline JSON.

Owner manual issuance can explicitly send the resulting signed license to the supplied customer email when an approved delivery provider is configured. Email delivery is preflighted before issuance when enabled so a missing provider does not create an active license while returning a misleading delivery failure.

The same delivery renderer is used by automatic fulfillment, so the manual and paid customer experiences do not diverge in wording or attachment format.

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
- Pro/Free/Enterprise features are exact and deterministic.
- No production DB migration executes automatically.
- No provider credentials are committed.
- No private keys are included in the npm package.
