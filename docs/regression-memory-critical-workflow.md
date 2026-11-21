# Regression Memory + Critical Workflow Proof

WITNESS now treats behavior history as a release-control input, not just a report attachment.

## Regression Memory

Pass a persistent memory file to a scan:

    witness scan \
      --url https://staging.example \
      --grant ./grant.json \
      --repo . \
      --personas auto \
      --explore \
      --memory ./.witness/regression-memory.json \
      --gate

The first run establishes memory. Later runs compare the current observation with the previous stored snapshot.

The comparison is deterministic and evidence-derived:

    previous route/action state
            ↓
    current route/action state
            ↓
    authorization boundary comparison
            ↓
    critical-workflow policy comparison
            ↓
    release gate

A previously observed forbidden or auth-required boundary becoming neutral, success, or empty for the same persona is emitted as a confirmed authorization regression and makes the release gate fail.

The gate status is then FAIL. The scan's exit code follows that status only with `--strict`, an Enterprise Shield feature; with `--gate` alone the scan reports the status and exits 0 unless the scan was blocked (see "Explicit CI/release gate" in the README).

The engine also records ordinary behavioral drift and new finding identities as review signals. It does not treat every behavior change as a security failure.

The memory file is scoped to one application origin. Keep separate memory files for separate applications.

## Critical workflow policy

A team can add a deterministic policy file based on a workflow that matters to its release process. The example file is:

    examples/critical-workflow.example.json

Example policy shape:

    {
      "schema": "witness-critical-workflows.v1",
      "workflows": [
        {
          "id": "refund-boundary",
          "label": "Refund access boundary",
          "steps": [
            {
              "id": "guest-refund",
              "label": "Guest remains blocked at refund",
              "persona": "guest",
              "route": "/refund",
              "expectedStates": ["forbidden", "auth-required"]
            }
          ]
        }
      ]
    }

The route, persona, and expected state are policy inputs, not facts invented by WITNESS. Replace the example with the application's reviewed contract.

Generate a signed single-workflow proof from a real scan:

    witness proof workflow \
      --bundle ./witness-run \
      --workflow ./critical-workflow.json \
      --output ./witness-critical-workflow-proof.json

Verify it independently:

    witness proof workflow-verify \
      --input ./witness-critical-workflow-proof.json \
      --evidence-public-key ./evidence-publisher-public.pem

The proof contains the source run id, a hash of the full workflow policy, public workflow identifiers, observed statuses, and an Ed25519 publisher signature. The full route/expected-state policy does not have to be exposed by the public sales surface.

## Vercel proof-of-control deployment

The existing Vercel build remains fail-closed on the main signed public proof:

    WITNESS_PUBLIC_PROOF_JSON
            +
    WITNESS_PUBLIC_PROOF_PUBLIC_KEY
            ↓
    Ed25519 verification
            ↓
    site/witness-public-proof.json

A second optional input can now be supplied:

    WITNESS_CRITICAL_WORKFLOW_JSON
            +
    WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY
            ↓
    Ed25519 verification
            +
    source run id must equal the public proof run id
            ↓
    site/witness-critical-workflow.json

This lets the sales page present a single critical workflow observation alongside the aggregate Velora proof without manufacturing a result. The critical workflow artifact is optional; a missing artifact does not weaken the core public-proof verification.

The Vercel build does not receive provider credentials, browser storage state, authorization grants, or raw evidence bundles.

## CI/CD meaning

For a release pipeline, the intended control is:

    scan current release
      ↓
    load previous Regression Memory
      ↓
    detect behavioral/authz regression
      ↓
    evaluate critical workflow policy
      ↓
    WITNESS release gate
      ↓
    PASS / REVIEW / FAIL / BLOCKED

A REGRESSION-AUTHZ-* or REGRESSION-CRITICAL-* event sets the gate status to FAIL by default; a pipeline step fails on it only under `--strict`.

This is not a claim that WITNESS proves every possible payment/refund property. Destructive actions remain blocked by default. The engine can prove observed boundaries and contradictions only where the application, authorization profiles, and reviewed contracts provide evidence.
