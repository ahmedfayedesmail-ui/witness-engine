# Process provenance audit

## Purpose

`audit-run-log` checks whether a saved `witness-process-event-log.v1` artifact is an exact deterministic derivative of its source `witness-scan.v5` run. It is a derivation-consistency check, not a digital signature verifier and not proof that a target application's behavior was truthful.

## Recommended flow

First create analysis and preserve its event-log input:

```sh
node bin/witness.js process analyze-run \
  --input ./runs/controlled/result.json \
  --output ./runs/controlled/process-analysis.json \
  --event-log-output ./runs/controlled/process-event-log.json
```

Then audit that exact pairing:

```sh
node bin/witness.js process audit-run-log \
  --input ./runs/controlled/result.json \
  --event-log ./runs/controlled/process-event-log.json \
  --output ./runs/controlled/process-provenance-audit.json
```

When the event log was generated with `--include-action-text`, pass the same option to `audit-run-log`. Action labels can contain personal or account information; the default activity policy deliberately excludes raw action text.

## Exit codes

- `0`: event log is a consistent derivative, complete, comparable, and baseline-eligible.
- `10`: the derivative is consistent, but it is incomplete, ambiguous, or otherwise not eligible for baseline evidence.
- `11`: source/event-log derivation mismatch or unsupported source run (report is written where possible).
- `2`: malformed arguments or unreadable/invalid JSON before an audit report can be completed.

## Interpreting the report

- `integrityStatus=CONSISTENT` establishes exact deterministic derivation from the supplied files only.
- `eligibleForBaseline=true` additionally requires complete observation timestamps, unique and monotonic source sequences when present, nonempty events, and a comparable analysis.
- `semantics.sourceScope=witness-exploration-session` means events describe WITNESS's exploration of application pages and actions. This is not automatically a real business-process case history.
- `businessProcessConformanceEligible=false` is intentional. Supply and validate explicit business-case correlation semantics before making business-process conformance claims.
- SHA-256 fingerprints identify object contents; they do not authenticate a publisher or provide signed evidence.

The audit never edits either input file. Output collisions with input paths are refused, even when `--force` is supplied.

The integration patch also restores array serialization order after re-entry probes are appended by sorting transitions on their validated `observedSequence`. Without this, the source might have timestamps and sequences but a derived log would read a storage-order trace, not observation order. The patch must still be applied and tested in a full WITNESS checkout before this behavior is claimed for the main product.
