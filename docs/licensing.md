# WITNESS — License Contract v1

## Scope

This PR introduces the local, cryptographically verifiable license contract only. Billing providers, subscription webhooks, license issuance, revocation services and short-lived lease refresh are deliberately outside this layer.

The client-side trust boundary is:

license file → parse/validate → Ed25519 signature → GitHub repo binding → validity window → entitlement checks → allow/deny

No network call is required to verify a license.

## Contract

A license file is a JSON envelope:

~~~
{
  "schema": "witness-license.v1",
  "kid": "authority-key-2026-01",
  "payload": {
    "licenseId": "lic_...",
    "customerId": "customer_...",
    "plan": "pro",
    "repoUrl": "https://github.com/example/acme-app",
    "issuedAt": "2026-10-01T00:00:00.000Z",
    "notBefore": "2026-10-01T00:00:00.000Z",
    "expiresAt": "2026-11-01T00:00:00.000Z",
    "features": ["scan", "evidence"],
    "status": "active"
  },
  "signature": "<base64url-ed25519-signature>"
}
~~~

The signature covers the canonical JSON representation of schema + kid + payload, so changing the key id, schema or any claim invalidates the signature.

The production authority holds the Ed25519 private key. The WITNESS CLI only needs the corresponding public key.

## Repository binding

WITNESS normalizes GitHub repository references to:

https://github.com/OWNER/REPO

Accepted local git remote shapes include HTTPS, git+https, SSH and git@github.com:OWNER/REPO.git. The normalized form is lower-cased and used for exact equality against payload.repoUrl.

The verifier does not call GitHub to resolve repository identity. In CI it reads git remote.origin.url, so verification remains local and fast. --repo-url can be supplied explicitly when the working copy has no origin remote.

## Public-key configuration

A single PEM public key can be passed with:

~~~
witness license verify \
  --license ./witness-license.json \
  --repo . \
  --public-key ./witness-license-public.pem
~~~

For key rotation, a JSON object keyed by kid can be supplied through --public-key:

~~~
{
  "authority-key-2026-01": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
}
~~~

The same key sets can be provided through WITNESS_LICENSE_PUBLIC_KEYS, while a single active key may use WITNESS_LICENSE_PUBLIC_KEY.

**Trust:** licenses are trusted only through the production Authority keys built into the CLI (`src/trust-roots.js`). A key supplied with `--public-key` or these variables is accepted only in development mode (`WITNESS_UNLICENSED_DEV=1`), and the result is stamped `UNLICENSED-DEV`. See [trust-roots.md](trust-roots.md).

## Verification semantics

The verifier fails closed when:

- the contract schema is unsupported or malformed;
- the signature is invalid or the key id is unknown;
- the repository binding does not match;
- the status is not active;
- the license is not yet valid or has expired;
- a required feature is not entitled;
- an expected plan does not match.

The CLI uses exit code 13 for license-gate failures so CI can distinguish them from generic CLI/usage failures.

## Security boundaries

The license verifier never contains or writes a private signing key. It does not encrypt the license as a substitute for authenticity; Ed25519 signing provides authenticity and tamper detection. Confidentiality, when ever needed, should be an authority-side transport/storage concern.

There is intentionally no pricing table in the engine. Plans and commercial amounts remain external configuration. A later License Authority will map billing state to signed license state and issue short-lived signed leases; the engine will continue to verify those leases locally.

## CI usage

The intended first integration after this PR is a single fast license guard immediately before scan execution:

~~~
License Guard
  ↓
local signed-license verification
  ↓
ALLOW / DENY
  ↓
WITNESS scan
~~~

That integration is intentionally kept separate so the contract can be tested and deployed before any billing dependency is introduced.

## Commercial entitlement enforcement (Gate 2)

The scanner and commercial feature entry points now use a single deterministic entitlement guard layered on top of the License Contract v1 verifier.

The current mapping is:

| Plan | Features |
| --- | --- |
| `pro` | `full-scan`, `auto-generation` |
| `enterprise-shield` | `full-scan`, `auto-generation`, `multi-persona-collision`, `evidence-dashboard`, `cross-origin-observation` |

A license payload must match the mapped feature set exactly. A Pro license is therefore denied when it claims an Enterprise-only feature. Manual JSON edits also fail the Ed25519 signature check before entitlement evaluation.

Feature enforcement:

- `full-scan` is checked before target exploration.
- `auto-generation` gates `contracts init` and `truth-drafts init`.
- `multi-persona-collision` gates the `collisions analyze` command and any scan whose deterministic persona plan contains more than one persona.
- `evidence-dashboard` gates the local dashboard before the server starts.
- `cross-origin-observation` is required when a scan uses a truth contract declaring `observation.mode=cross-origin`.

The guard is local-only: no billing provider or network request is consulted during feature authorization. Pricing, billing cadence and provider terms remain outside WITNESS Core.

