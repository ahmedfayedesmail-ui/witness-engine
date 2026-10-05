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
