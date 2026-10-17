# Security model

WITNESS should be safe enough to point at a staging application without handing the tool a production skeleton key.

## Default boundaries

- Browser runs locally.
- Evidence is written locally.
- No default telemetry.
- No default source upload.
- Environment variables are not included in evidence.
- Cookies/local storage/session tokens are excluded from evidence by default.
- Destructive actions are denied by default.

## Optional credentials

For authenticated scans, accept a Playwright `storageState` file by path. Never print the file contents. Copy only safe, non-secret identity metadata into the report.

## Production guard

The scanner should reject production origins by default in future releases unless the user explicitly marks the run as read-only production observation.

## Causal evidence bridge trust boundary

WITNESS implements a fail-closed trust boundary for causal evidence bridges to prevent spoofed or unsupported causal claims from independently producing REFUTED outcomes.

When evaluating a caller-supplied causalBridge for refutation:
- Evidence references (evidenceRefs) are cryptographically verified against entries in the authenticated evidence bundle using SHA-256 hashes of canonical entry forms
- This verification ensures the causalBridge references actual evidence bundle entries but does not validate that the evidence supports the bridge's causal or historical claims
- Valid evidence references alone are insufficient to prove every claim in a causalBridge; unsupported or unverifiable claims must not independently produce REFUTED
- The system remains INCONCLUSIVE when evidence is insufficient to verify causal claims, failing closed as designed
- Legitimate REFUTED outcomes remain available through existing verified evidence paths (e.g., critical workflow proof, properly validated causal bridges from buildCausalEvidenceBridge) whose requirements are fully satisfied
- Full semantic verification of causal claims remains a known limitation; the system does not invent new verification contracts and fails closed when existing contracts cannot establish claim-evidence support
