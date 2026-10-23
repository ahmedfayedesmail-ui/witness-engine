# Process Mining integration — working-copy status

**Status date:** 2026-10-22
**Target repository:** `ahmedfayedesmail-ui/witness-engine`
**Target branch:** `fix/generic-critical-workflow-observation-2026-10-11`
**Live branch HEAD independently checked:** `ced8381f4a402f7041ff7c67262f616408993cf6`

## Integrated in this source working copy

- Added the missing Process Mining adapters, analyzers, baseline/drift/conformance/insights/readiness layers, OCEL 2.0 object-centric analysis, examples, documentation and focused tests without overwriting existing target paths.
- Routed the feature through the actual WITNESS CLI: `node ./bin/witness.js process ...`.
- Added `observedAt` and per-persona `observedSequence` to ordinary journey transitions and navigation re-entry probes. The scanner rejects missing/invalid metadata and restores mixed transition order by the recorded sequence before per-page serialization.
- Added journey regression tests and adapted subprocess CLI tests to call the actual WITNESS entry point, not the standalone recovery-only runner.
- Updated runtime capability wording so the manifest accurately describes this source working copy while keeping `productionReady: false` and Rust4PM `not-probed`.
- Added `witness process auto` as a guarded one-command path: source fingerprint, conservative mapping, full-file validation, analysis, readiness, and localized findings. Ambiguous fields stop before analysis; malformed timestamps beyond the mapping sample block the log.
- Added optional `--summary-output <file.txt>` for an accessible English/Spanish/Arabic plain-language report with aggregate coverage, findings, next steps and explicit limitations; it excludes case-level event rows and avoids overwriting source/JSON output.
- Fixed small-sample insight action wording to respect the selected locale, and added a synthetic 40-case/200-event exploratory-readiness acceptance test.

## Verification evidence

- Focused local test suite: **277 passed, 0 failed**. It covered Process Mining CLI/integration, auto workflow safeguards, observation-metadata, journey, scanner and related observation tests.
- Dedicated guarded-auto tests: **5 passed, 0 failed**, including ambiguous mapping, late invalid timestamp, source/output collision, localized text, and exploratory-only status.
- CLI smoke on the included 3-case/15-event CSV: high-confidence mapping worked, but status correctly remained `REVIEW_REQUIRED` due to sample size; Arabic JSON and text summary were emitted, with `productionReady: false`.
- Synthetic CLI smoke on 40 cases/200 events: status reached `READY_FOR_EXPLORATORY_ANALYSIS`; the decision still explicitly kept operational pattern insights disallowed and `productionReady: false`. This is a synthetic contract check, not real-world accuracy evidence.
- `npm run pack:check`: passed; 261 package files, 479 KiB reported package size, `safePublishSet: true`.
- Syntax checks passed for changed CLI, insights and auto-test modules.

## Explicitly not verified / not done

- The downloaded ZIP has no `.git` metadata. The live branch HEAD was checked separately, but this copy has no native Git history or `git status`/`git diff` to inspect. Review the generated patch against a genuine checkout before applying or committing it.
- No controlled browser scan was run to create a fresh real `result.json`, and the exact audit of a newly generated browser trace was not completed end to end.
- No representative customer process corpus or production dataset was evaluated. Synthetic mapping benchmarks are not real-world accuracy estimates.
- The Rust4PM runtime was not installed, version-pinned, or invoked; upstream-engine output remains unverified.
- No GitHub files, branches, pull requests, CI runs, production services, or deployments were changed by this work. Nothing was committed, pushed, or merged.

## Acceptance decision

**Phase E remains NOT ACCEPTED.** This artifact is a tested integration working copy, not a release/merge approval or proof of Celonis parity. Remaining work is to apply/review the diff inside a real checkout of the exact branch, run the authorized browser-to-event-log audit, validate representative process data, and then make a separate evidence-based acceptance decision.
