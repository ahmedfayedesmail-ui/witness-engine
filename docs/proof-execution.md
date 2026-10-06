# Proof Execution Command v1

`witness proof execute` is the operator path from already-reviewed proof intake artifacts to one bounded WITNESS execution and one `witness-real-world-execution.v1` evidence record.

## Flow

`Application Card + Proof Engagement + Authorization + Critical Workflow → WITNESS scan → execution evidence record`

The command reuses the existing scanner and its configured critical-workflow safe-action path. It does not create a second browser engine.

## Usage

```
witness proof execute \
  --application-card ./witness-application-card.v1.json \
  --engagement ./witness-proof-engagement.v1.json \
  --grant ./witness-authorization.json \
  --workflow ./witness-critical-workflows.v1.json \
  --license ./witness-license.json \
  --license-public-key ./witness-license-public-key.pem \
  --evidence-signing-key ./witness-evidence-signing-key.pem \
  --evidence-signing-key-id operator-2026 \
  --repo /path/to/repository \
  --output-dir ./witness-proof-execution
```

The target URL is taken from the Application Card unless `--target-url` is explicitly supplied. Its origin must match the Application Card and authorization grant.

The command defaults to safe exploration for the configured critical workflow. Destructive actions remain denied by the existing safety policy. It never fabricates authentication.

For authenticated personas, pass the existing operator-supplied Playwright `storageState` file through `--profiles`. WITNESS stores only the profile path in runtime metadata; it does not write the cookies or credentials into evidence.

## Evidence output

The output directory contains the normal WITNESS run evidence plus:

`witness-real-world-execution.v1.json`

The execution record preserves:
- application and authorization binding;
- exactly one critical workflow reference;
- WITNESS run id and repository head;
- repeat linkage when `--repeat-of-run-id` is supplied;
- normalized execution summary;
- evidence-bundle reference;
- explicit MEASURED / REPEATABLE / DEVIATION / UNSUPPORTED / BLOCKED / UNKNOWN status.

Customer value is not inferred. ROI and purchase decisions remain separate customer-supplied evidence.

## Safety boundary

Do not run against a target without explicit authorization. A URL is a locator, not permission. Keep the engagement inside the authorized environment and workflow.

### Critical-workflow evidence binding

A proof execution now also produces a signed `witness-critical-workflow-proof.v1` from the same authenticated run before the real-world execution record is written.

The execution record stores the proof reference and observed step status. A workflow that is not observed is never silently promoted to a measured PASS:

- `EXPECTED` → normal measured/repeatable execution;
- `DEVIATION` → `DEVIATION`;
- `NOT_OBSERVED` → `UNKNOWN`.

This keeps the critical workflow itself inside the evidence chain rather than treating its configuration as proof that the workflow ran.


### Execution-record integrity

The same proof surface provides an independent integrity check for the emitted execution record:

```
witness proof execution-verify --input ./witness-real-world-execution.v1.json
```

This checks the execution record's schema/fingerprint only. It does not replace signed evidence-bundle verification.
