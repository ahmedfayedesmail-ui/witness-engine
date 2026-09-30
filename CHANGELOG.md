# v0.8.0 — Business Truth Evidence

- Added read-only Browser → API/State business-truth contracts.
- Added same-origin and GET/HEAD-only API state reads using the active browser session.
- Added `BUSINESS-TRUTH-001` contradiction proof when visible success conflicts with observed API/application state.
- Added per-check evidence, state assertions, API body hashes, and replay/screenshots through the existing evidence chain.
- Added `--truth <file>` scan support and a reference business-truth contract.

# Changelog

## v0.7.0 — Truth Contracts

- Added repository-derived contract candidate generation.
- Added reviewed business-truth contract files and deterministic evaluation.
- Added document language/direction capture to browser evidence.
- Added `witness contracts init` and `scan --contracts`.
- Added contract evidence to scan artifacts and findings.


## v0.6.0 — Application Sentinel

- Added durable state model for observed application states and transitions.
- Added state diffing for behavior changes and new divergences.
- Added change-impact analysis from Git changes to application surfaces and personas.
- Added deterministic persona simulation objectives with an optional AI expansion hook.
- Added Application Sentinel with risk, unknowns, behavior memory and release gate synthesis.
- Added explicit `witness gate` command and `scan --gate` mode.
- Added optional persistent behavior memory via `--memory`.
- Added a GitHub Actions reference workflow for authorized staging/CI runs.
- Preserved target ownership authorization and destructive-action blocking as hard safety boundaries.

## v0.5.0

- Added explicit target control plane and origin-scoped authorization grants.
- Added manual authentication profiles without password collection.
- Added local control-plane dashboard and job tracking.
- Added bounded re-entry exploration and CI/SARIF output.
