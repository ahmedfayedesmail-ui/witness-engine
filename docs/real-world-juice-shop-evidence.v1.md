# OWASP Juice Shop real-world evidence — 2026-10-06

## Scope
This is owner-controlled local product/compatibility validation of OWASP Juice Shop v20.2.0. It is not customer ROI evidence, paid entitlement evidence, or production certification.

## Target binding
- Target: OWASP Juice Shop v20.2.0
- Target repository commit: `5658473cf8814459bf89000ce373b20ed0b4eb37`
- Origin: `http://127.0.0.1:3000`
- Authorization: local-repository; `read`, `safe-exploration`, `reproduction`
- No public demo probing, exploitation, destructive actions, or fabricated credentials.

## Measured customer-style workflow
- Application: `app-juice-search-real-20261006`
- Application fingerprint: `de596f485da0fcc493e8bf7cf7244feb948eabfbd570e8e3f50dfbed17e4f98e`
- Workflow: `workflow-f7640623359618a5b8d2`
- Workflow: Guest searches for Apple Juice and sees a consistent result
- WITNESS execution: `ca0104c3-492c-417e-9bd2-79c48e70d003`
- Execution record fingerprint: `21fb4d5ee32bac13f0f0c63f5901485f660a436ef2b2fab16c8fa57db9bc9902`
- Execution status: `MEASURED`
- Observed: 1 page, 8 routes, 3 states, 18 actions inventoried, 1 safe action, 1 confirmed low finding, 0 blocked.
- Critical workflow proof: PASS / EXPECTED; independently signed with the local Juice Shop evidence signing key.

## Business Truth
- Real Business Truth run: `85093f1e-c012-4f94-8fc6-445edf71bb7f`
- Verdict: `CONSISTENT`
- Read-only API: `GET /api/Products`
- HTTP status: 200
- Assertion: `data[0].name == Apple Juice (1000ml)`
- Signed evidence bundle was independently verified.

## Architecture evidence
- Angular frontend: inferred from `frontend/package.json` `@angular/core`.
- Express backend: inferred from `package.json` `express`.
- Node.js runtime: observed from the repository engine declaration.
- Angular CLI: inferred from `@angular/cli`.
- REST-like API style: inferred from Express.
- SQLite data layer: inferred from `sqlite3`.
- Multi-package repository shape: inferred from root + frontend manifests.
- Architecture execution record fingerprint: `d6583d9ea5b0ebea85ea55d4069c9554ec8501ebf717e671c4f959a974da6efe`.

## Repeatability boundary
A separate two-run Juice Shop proof sequence (`1c6b4817-b1d8-4e31-a27e-ac353b501a8c` -> `b7b45f93-2072-49ba-a21e-ff2fae07b51e`) is verified as `REPEATABLE_WITH_BOUNDED_VARIANCE` with equal stable finding sets. This repeatability evidence uses the same target and authorization but a different bounded workflow, so it is not represented as repeatability of the Apple Juice search workflow.

## Commercial boundary
- Customer-confirmed outcome: NOT_PROVEN
- Customer ROI/economics: NOT_PROVEN
- Live-money provider transaction: NOT_PROVEN
- Paid Protection Engine entitlement: NOT_PROVEN
- This evidence must not be converted into customer ROI or pricing claims.

## Current-main provenance boundary
The real target runs above were generated on 2026-10-06 before the current `main` tip `26e5456f518b8013c017ce132642315b165616aa`. They remain durable historical target-validation evidence, but they are **not** current-main release certification. Current-main changes must be revalidated before any release claim.


## Addendum — exact-PR controlled Run #17 (2026-10-09)

This additional measured entry is deliberately separate from the historical 2026-10-06 Apple Juice search workflow. It tests a different critical workflow and a specific scanner revision.

- GitHub Workflow Run #17: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619
- Artifact: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619/artifacts/11626267600
- WITNESS source commit: `b93751eabf0c3002ec25bf0dadc36816900e1a60` (PR #179 head, independently bound in provenance).
- Target: OWASP Juice Shop v20.2.0, repository commit `5658473cf8814459bf89000ce373b20ed0b4eb37`, image digest `sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b`.
- Manifest: 20 evidence entries; Ed25519 publisher signature, evidence chain and digest passed the workflow verifier before provenance generation.
- Scope observed: 5 pages, 12 discovered routes, 3 unique explored routes out of 51 repository route candidates (6.06%), 7 states, 89 inventoried actions, 2 safe actions executed, 1 guest persona.
- Critical workflow: both configured steps passed in order — dismiss welcome banner; exercise cookie-consent control.
- Policy boundary: one attempted cross-origin GitHub document redirect was blocked and recorded; no confirmed findings were emitted.
- Explicit limitations: Business Truth checks = 0; counterfactual plan execution = NOT_RUN; one persona only; repeatOfRunId = null; repeatability = NOT_MEASURED; customer value = NOT_CLAIMED.

This run demonstrates that the controlled proof path, signed evidence and fail-closed navigation boundary work for this two-step guest journey. It does not establish broad Juice Shop route coverage, the paid feature envelope, current-main release certification, or customer ROI. The next real-world step is a separate customer-authorized, bounded staging proof with one declared critical workflow, explicit forbidden actions and a baseline. No customer scan may begin before scope and authorization are recorded.
