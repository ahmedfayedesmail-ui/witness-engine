# Behavioral Impact Map

## Overview

The Behavioral Impact Map (BIM) links code changes to observed behavioral impacts in user journeys, critical workflows, and system behavior. It synthesizes change impact analysis, regression memory, journey exploration, and critical workflow verification to produce evidence-backed impact claims, including journey-specific impacts and critical workflow deviations.

## Artifact Schema

The BIM artifact follows the schema `witness-behavioral-impact-map.v1`:

```jsonc
{
  "schema": "witness-behavioral-impact-map.v1",
  "generatedAt": "ISO timestamp",
  "changeSet": {
    "files": ["string"], // list of changed files
    "count": number,
    "repository": { ... } // repository metadata or null
  },
  "baseline": { ... } // baseline regression memory or null,
  "currentResult": { ... } // current scan result or null,
  "changeImpact": { ... }, // output from buildChangeImpact
  "regressionDiff": { ... }, // output from compareRegressionRuns
  "impactClaims": [
    {
      "type": "string", // e.g., "authorization regression", "signal impact: auth", "journey impact", "critical workflow deviation"
      "component": "string", // e.g., "login journey", "admin dashboard", "Important Journey", "Critical Workflow.Step 1"
      "impact": "string", // human-readable impact description
      "evidence": { ... }, // supporting evidence (change impact, regression diff, etc.)
      "confidence": "confirmed" | "likely" | "unknown",
      "validationStatus": "passed" | "failed" | "pending"
    }
  ],
  "summary": {
    "totalClaims": number,
    "confirmed": number,
    "likely": number,
    "unknown": number,
    "validationPending": number
  },
  "missingCoverage": [string], // areas where impact could not be assessed
  "recommendedTests": [string], // suggested tests to improve coverage
  "designPrinciples": [
    "evidence before inference",
    "authorization before deep inspection",
    "safe exploration before destructive action",
    "deterministic gate before optional AI interpretation"
  ]
}
```

## CLI Usage

```bash
# Generate a Behavioral Impact Map from a changed files list and scan results
witness behavior impact \
  --changed-files <path-to-file-list> \
  --baseline <path-to-baseline-regression-memory.json> \
  --current-result <path-to-scan-result.json> \
  [--workflow-config <path-to-workflow-config.json>] \
  [--journey-config <path-to-journey-config.json>] \
  [--evidence-dir <path-to-evidence-bundle>] \
  [--output <path-to-output.json>] \
  [--help]
```

- `--changed-files`: Required. Path to a file containing newline-separated list of changed file paths.
- `--baseline`: Required. Path to a regression memory snapshot (v1) representing the pre-change state.
- `--current-result`: Required. Path to a scan result representing the post-change state.
- `--workflow-config`: Optional. Critical workflow configuration to assess workflow-specific impacts.
- `--journey-config`: Optional. Journey configuration to assess journey-specific impacts.
- `--evidence-dir`: Optional. Path to an evidence bundle for validation (if available).
- `--output`: Optional. Output file path (default: `./behavioral-impact-map.json`).

## Output

The command outputs a JSON success message to stdout and writes the BIM artifact to the specified output file.

## Evidence Requirements

- Confirmed impacts require verifiable evidence that includes:
  - Artifact integrity: Evidence bundle files are unaltered and complete.
  - Signature validity: Evidence bundle is signed by a trusted publisher.
  - Behavioral correlation: Observed changes correlate with the evidence (e.g., regression memory shows state/transition/findings changes, critical workflow proof validation shows deviations, journey exploration observations show impacts).
  - Causal support: Evidence must support a causal link between the code change and the behavioral impact (e.g., the change is in a component that the evidence shows is responsible for the observed impact).
- Only when all four elements are present and the evidence meets explicit, testable criteria should an impact be classified as confirmed.
- Likely impacts are plausible and have some supporting evidence (e.g., valid signature and artifact integrity, or behavioral correlation without full causal support) but lack sufficient evidence for confirmation.
- Unknown impacts lack evidence, have conflicting signals, or have evidence that only establishes artifact integrity and signature validity without behavioral correlation or causal support.

## Limitations

- Does not assert causal causality; only evidence-backed correlations.
- Requires baseline and current state snapshots for comparison.
- Impact confidence is limited by the quality and completeness of evidence.
- Safe exploration is used for evidence collection; destructive actions are never performed.

## Design Principles

- Evidence before inference: Impact claims require supporting evidence.
- Authorization before deep inspection: No bypassing of authentication or authorization.
- Safe exploration before destructive action: All evidence gathering is read-only and safe.
- Deterministic gate before optional AI interpretation: Core logic is deterministic; any AI/ML is optional and clearly separated.

## Related Systems

- Change Impact Analysis (`src/change-impact.js`)
- Application Sentinel (`src/sentinel.js`)
- Regression Memory (`src/regression-memory.js`)
- Journey Exploration (`src/journey.js`)
- Critical Workflow Proof (`src/critical-workflow-proof.js`)
- Evidence System (`src/evidence.js`, `src/evidence-signing.js`)

## Security

- Runs in the same sandbox as the WITNESS scanner.
- No network calls except to authorized targets (inherited from scanner).
- No modification of DOM, network, or storage beyond read-only inspection.
- Authorization checks inherited from scanner/target-guard.