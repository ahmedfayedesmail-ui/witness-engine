# Customer-Friendly Proof Intake

`witness proof init` is the setup boundary for a proof engagement. It generates the existing WITNESS contracts without requiring a customer to write internal JSON.

## Human inputs
The intake requires only application name/domain, target URL/environment, an existing explicit WITNESS authorization grant, the authorization reference, and one critical workflow (name, persona, starting route). Safe action text and expected destination are optional.

Architecture and framework fields are emitted as `NOT_MEASURED` and are populated only after WITNESS inspects the repository/target.

## Security boundary
A URL is never treated as permission. The supplied grant is validated for signature, target scope, expiry, and read + safe-exploration scopes before artifacts are written.

The intake never writes passwords, cookies, private credentials, or WITNESS signing private keys. It also does not launch a scan or mutate the target application.

## Generated artifacts
The command generates the existing application-card, proof-engagement, critical-workflows, and proof-friction contracts. All fingerprints are deterministic SHA-256 values over canonical content. The friction artifact starts at `NOT_MEASURED`.

## Example

    witness proof init --name "Example Commerce" --domain ecommerce --target-url https://staging.example.test --environment staging --grant ./witness-grant.json --authorized-by security@example.test --authorization-reference AUTH-2026-10-05 --workflow-name "Guest opens catalog" --workflow-persona guest --workflow-route / --workflow-action "Categories" --workflow-destination /#shop --output-dir ./witness-proof-intake

Review comes before scanning.

## Commercial boundary
Proof Intake is setup/usability infrastructure. It does not claim customer ROI, willingness to pay, compatibility, or purchase readiness.