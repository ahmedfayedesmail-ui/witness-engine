# Phase E provenance / integration acceptance checklist

This checklist is intentionally not an acceptance declaration.

- [ ] Preserve and inspect every tracked and untracked file in the existing full WITNESS checkout.
- [ ] Confirm branch is `fix/generic-critical-workflow-observation-2026-10-11`; re-check HEAD before applying patches.
- [ ] Copy only missing source/test files; do not overwrite or delete any existing untracked Phase E implementation. Compare competing implementations before selecting/merging files.
- [ ] Run `git apply --check` on `patches/witness-phase-e-checkpoint-integration.patch` and inspect the patch before actual application.
- [ ] Add/merge focused tests for journey observedAt, scanner serialization, run-log derivation audit, CLI behavior, baseline integrity, and the Process Readiness Gate.
- [ ] Run targeted tests only for files changed; do not run CI from the assistant side.
- [ ] Inspect `git diff --check`, full tracked diff, and `git status --short --branch`, including untracked files.
- [ ] Confirm actual WITNESS `result.json` preserves observedAt/observedSequence for all normal and re-entry transitions, and serialized per-page arrays are re-sorted by unique observedSequence after re-entry records are appended.
- [ ] Confirm audit-run-log yields consistent only for an exact derivative; missing observation time stays incomplete and baseline-ineligible.
- [ ] Demonstrate with a controlled run that WITNESS exploration logs are not misreported as business-case event histories.
- [ ] Issue evidence-based acceptance report. Until every applicable check is passed, Phase E is NOT ACCEPTED.

## Working-copy integration status — 2026-10-22

A full source ZIP for `fix/generic-critical-workflow-observation-2026-10-11` was extracted into an isolated working copy. The ZIP contained no `.git` metadata, so the exact commit and Git status could not be independently verified from the archive. No GitHub repository, CI run, production service, commit, push, merge or deployment was changed/performed by this integration step.

The recovery implementation's missing files were added only at paths that were absent in the extracted source. The real WITNESS entry point now dispatches `witness process ...`; `src/journey.js` records `observedAt` and per-persona `observedSequence` for normal and re-entry transitions; `src/scanner.js` validates these fields and re-sorts each serialized page's mixed transition records by unique observation sequence. CLI regression tests were adapted to exercise `bin/witness.js process` rather than the standalone recovery-only executable. Two focused journey regression tests were added.

The targeted local suite passed **281/281 tests** across process-mining/CLI, observation metadata, journey metadata, scanner and related observation test files. This proves those checked paths pass in this extracted source working copy only. It does not establish that the canonical GitHub branch has been updated, nor does it establish production readiness.

Phase E remains **NOT ACCEPTED**. Still required: verify branch and HEAD in a real Git checkout; inspect complete diff/status; run a controlled, explicitly authorized WITNESS scan and audit the resulting `result.json`/derived log end to end; validate on representative authorized process data; and issue the final acceptance report. Rust4PM runtime availability/version/output remains unverified.
