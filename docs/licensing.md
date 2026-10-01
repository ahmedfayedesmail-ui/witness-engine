# WITNESS — Licensing & Entitlement Enforcement

## License Contract v1

WITNESS uses a local, cryptographically verifiable `witness-license.v1` envelope. The signature covers the canonical JSON representation of `schema + kid + payload`.

The client trust boundary is:

license file → Ed25519 verification → GitHub repo binding → validity window → deterministic plan entitlements → feature guard → allow/deny

No network call is required in the scan hot path.

## Commercial entitlement contract

The engine currently enforces this exact signed mapping:

| Plan | Features |
| --- | --- |
| `pro` | `full-scan`, `auto-generation` |
| `enterprise-shield` | `full-scan`, `auto-generation`, `multi-persona-collision`, `evidence-dashboard`, `cross-origin-observation` |

The feature list in the signed payload must exactly match the mapped feature set for its plan. A signed Pro license that contains Enterprise features is denied by the deterministic entitlement engine. Editing the JSON manually also invalidates the Ed25519 signature.

Prices, billing intervals, payment providers and subscription terms are not embedded in WITNESS Core. Those remain Commercial Control Plane configuration.

## Feature gates

- `full-scan`: required before scanner execution.
- `auto-generation`: required by automatic contract/business-truth draft generation commands.
- `multi-persona-collision`: required for explicit collision analysis and scans that execute more than one persona.
- `evidence-dashboard`: required before the local Evidence Dashboard starts.
- `cross-origin-observation`: required when a scan loads a Browser → API truth contract that declares `observation.mode=cross-origin`.

The guard fails closed with exit code 13 for license failures.

## Configuration

The default license file can be supplied through `WITNESS_LICENSE_FILE`. The public verification keys use the existing `WITNESS_LICENSE_PUBLIC_KEYS` or `WITNESS_LICENSE_PUBLIC_KEY` environment variables.

CLI commands that expose commercial features also accept:

```
--license <file>
--license-public-key <pem|json-file>
```

The scanner verifies `full-scan` before target exploration and verifies any additional capabilities after deterministic scan planning resolves the persona and truth requirements.

## Security boundaries

The WITNESS CLI never contains or writes a private signing key. CI/test fixtures may create ephemeral in-memory signing keys solely to exercise the verification contract; those keys are never part of the runtime licensing boundary.

No license check makes a network request. Billing provider state, issuance, renewal, revocation and short-lived lease refresh remain outside this layer.
