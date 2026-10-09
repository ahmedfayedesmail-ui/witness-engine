# Real-World Corpus Evidence v1

`witness-real-world-execution.v1` is the execution record for the Real-World Proof Program. It binds an existing Application Card, explicit authorization, one configured critical workflow, and an observed WITNESS run.

## Evidence classes
- `OWNER_CONTROLLED_VALIDATION`: product validation such as Velora; never customer ROI.
- `PUBLIC_SANDBOX_VALIDATION`: explicitly authorized public sandbox evidence.
- `CUSTOMER_CONFIRMED_VALUE`: only when customer outcome evidence actually exists.

## Recording rule
Every measured target starts with one critical workflow. The record keeps run identity, repository head, repeat linkage, observed summary, evidence-bundle reference and friction reference. Unknown, blocked, unsupported and deviation results remain explicit.

Architecture is observed data only. Intake may begin with `NOT_MEASURED`; the corpus record must not turn a guess into a measured fact.

## Commercial boundary
Corpus coverage and execution metrics are not ROI. Customer value requires customer-supplied or customer-confirmed evidence.

## Architecture evidence

Each execution record also carries `witness-architecture-evidence.v1`. Repository facts are recorded as `OBSERVED` only when directly present in source artifacts; architecture classifications are `INFERRED` only when explicit manifest signals support them; otherwise the field stays `UNKNOWN`. The record preserves the dependency/configuration signal used for each inference. No framework or infrastructure detail is guessed from silence.


Architecture evidence is derived across discovered `package.json` manifests, including nested application/frontend packages. The source path is preserved for every signal used. This matters for monorepos and full-stack applications where frontend and backend frameworks are intentionally declared in different package manifests.


## 2026-10-09 — Controlled Juice Shop proof, Run #17

### Provenance
- Workflow: WITNESS Real-World Corpus — Juice Shop Proof (PR #179)
- Workflow run: #17 / 37951243619
- Run result: SUCCESS
- Workflow source commit: ae4cbf0cc8723604c9773f7375360b7a4d424aa0
- WITNESS source commit (validated against current PR #179 head before checkout): b93751eabf0c3002ec25bf0dadc36816900e1a60
- Target: OWASP Juice Shop v20.2.0, evidence class OWNER_CONTROLLED_VALIDATION
- Target source commit: 5658473cf8814459bf89000ce373b20ed0b4eb37
- Image: bkimminich/juice-shop:v20.2.0@sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b
- Workflow: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619
- Artifact: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619/artifacts/11626267600
- Artifact ID: 11626267600; ZIP SHA-256: a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8

### Execution / evidence integrity
- WITNESS outcome: MEASURED.
- Record fingerprint: 15ad0ac099e1110ec7779961259ed2ddcb8d73b8c54f84070057ed4727db186a
- Record SHA-256: 19a2c312446015b2b037ec7c285efeb6eafa4a4e3b3e0868afa890d7809c7574
- Evidence SHA-256: 3250c05f07fbe052bce3c91664ba25014fe8b9472423c2f2589297237c48339f
- Evidence head hash: 56a98df1042ea39d5eb803cae44bc3db180885dac67b72bb6e9697679f5bb5a8
- Evidence entries: 20; manifest status: complete.
- Verification output: valid=true, chainValid=true, evidenceDigestValid=true, Ed25519 publisherSignature.valid=true.
- Credential artifact audit: PASS.
- Disposable target/executor/internal network teardown and ephemeral proof-material cleanup: PASS.

### Critical Workflow — observed and passed
Configured guest workflow: “Guest clears welcome banner and exercises cookie-consent control.”
1. “Dismiss welcome banner”: observed safe action “visibility_off dismiss”, destination /#/, status EXPECTED; observed states neutral → success.
2. “Exercise cookie-consent control”: observed safe action “me want it!”, destination /#/, status EXPECTED; observed states neutral → success.
- Overall criticalWorkflowObservation: PASS.
- Safe actions executed: 2.
- Target initialization was confirmed before scanning; read-only rendered-control preflight observed both expected controls on attempt 2/60. The preflight did not click controls.
- One cross-origin GitHub document redirect was blocked and recorded as navigation-redirect-origin-not-allowed, resourceType=document, at evidence sequence 13. No scan-blocking event was reported.

### Observed summary and limits
- Pages visited: 5.
- Routes discovered: 12.
- Explored unique URLs: 3.
- States observed: 7.
- Actions inventoried: 89.
- Contracts observed: 2.
- Personas executed: 1 (guest).
- Confirmed findings: 0; high=0, medium=0, low=0.
- UX-001 occurrences in this artifact: 0. This only means no visible unnamed button was found in this observed scope; it is not a global accessibility guarantee.
- Source-derived repository route candidates: 51; observed explored routes: 3; route coverage: 3/51 = 6.06%.
- Business Truth checks: 0; contradictions: 0.
- Scan outcome: MEASURED; commercial customer value: NOT_CLAIMED.

### Interpretation / next actions
This is a valid, signed, controlled technical proof for the exact WITNESS PR #179 commit and pinned Juice Shop target. It demonstrates two observed safe guest steps and the required cross-origin redirect block. It does not demonstrate broad route coverage, Business Truth, repeatability on a second independent current-SHA run, customer outcomes, ROI, production compatibility or willingness to pay.

Run #15 was a PASS for an older WITNESS SHA and Run #16 was a preserved fail-closed diagnostic because app initialization/rendered controls were not ready. Do not rerun #15, #16 or #17. For Issue #91, a second independent run using the same WITNESS and workflow commits may be planned as a deliberate repeatability test after review; preserve divergence honestly and do not claim REPEATABLE unless output supports it. Issue #91 remains open pending doc/repeatability gate and corpus registration decisions.
