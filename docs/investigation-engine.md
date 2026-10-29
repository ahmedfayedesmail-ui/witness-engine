# Investigation engine: operation safety, intervention attribution, bounded exploration

## Why

Most recent repairs had one of three root causes. Each was patched in a detector, one case at a time:

1. **Safety was decided by HTTP method alone.** A read sent as POST (Supabase/PostgREST RPC) was blocked, so
   Velora's catalog never loaded. GET with side effects was allowed, and still is.
2. **WITNESS read its own intervention as the target's behaviour.** Guard aborts became `CONSOLE-001`, refused
   workers became `RUNTIME-001`, and a business-truth check after a blocked payment was confirmed even though
   WITNESS had stopped the payment from happening.
3. **Exploration had no memory.** Controls that changed nothing were clicked again on every step, and any
   "safe-looking" control was clicked even when a critical workflow named only one.

## Design

**Operation safety ([operation-safety.js](../src/operation-safety.js)).** A write-allowlist file may declare
`readOnlyBackends`:

```json
{ "schema": "witness-write-allowlist.v1", "entries": [],
  "readOnlyBackends": [{ "adapter": "postgrest-rpc", "origin": "https://<ref>.supabase.co",
    "basePath": "/rest/v1", "functions": ["get_catalog"], "reason": "catalog reads" }] }
```

A POST to a declared function is never sent. WITNESS sends the same call as GET, with its arguments as query
parameters. PostgREST runs GET and HEAD in a `READ ONLY` transaction, so a function that writes fails with 405
and changes nothing, whatever volatility it declares. The owner's declaration only widens what WITNESS
observes; the backend's read-only transaction is what keeps it safe. Values without one exact GET form (null,
objects, arrays with separators), `Prefer: tx=`/`params=`, method overrides and undeclared functions are
refused. The native CDP runtime cannot read the rewritten answer, so it fails closed. Readers that only know
`entries` ignore the new field.

**Intervention ledger ([interventions.js](../src/interventions.js)).** Everything WITNESS blocks, rewrites or
causes is recorded: blocked requests, refused sockets and workers, and read-only rewrites (kind `rewritten`, or
`refused` when the backend answered 405).
- Detectors read the network through the ledger. Guard-caused console messages and page errors are counted on
  the page record instead of becoming findings.
- An outcome finding (`TRUTH-`, `CONTRADICTION-`, `BUSINESS-TRUTH-`, `BEHAVIOR-`, `CONTRACT-`) that depends on
  an operation WITNESS blocked becomes `confidence: "inconclusive"`, with `adjudication.reason:
  "witness-intervention"`. A finding backed by a genuine target failure keeps its confidence, and so does a
  finding after a rewritten read that the backend answered.
- A success or error claim after a blocked operation, with no finding covering it, is recorded in
  `result.investigation.unresolved` (kind `outcome-not-observed`).
- `result.investigation.coverageLimitations` groups everything the scan could not observe, with what would
  make it observable.

**Bounded exploration ([journey.js](../src/journey.js)).** Each attempted action is remembered per route
(`novel`, `no-effect`, `repeat`, `failed`). An action that produced no effect, led back to a known state, or
failed is not tried again from that route. When nothing untried is left, the journey records
`journey.stalled`. `--exploration-scope workflow` restricts clicks to the controls the critical workflow names.

## Confidence levels

| Level | Meaning | Release gate |
|---|---|---|
| `confirmed` / `reproduced` | Target behaviour shown by evidence WITNESS did not cause | counts |
| `observed` | An anomaly not proven wrong | review only |
| `inconclusive` | WITNESS prevented the outcome; it cannot say what the target would have done | review only |
| `investigation.unresolved` | A claim no evidence could check | not a finding |
| `investigation.coverageLimitations` | An operation not observed because of safe mode | not a finding |

`summary.observedFindings` still counts every finding that is not confirmed or reproduced, including
inconclusive ones. `summary.inconclusiveFindings` and `summary.unresolvedInvestigations` are new.

## Sources

- RFC 9110 §9.2.1: a safe method is a client expectation, not a server guarantee — https://www.rfc-editor.org/rfc/rfc9110#section-9.2.1
- PostgREST transactions, Access Mode: GET/HEAD run `READ ONLY`, and a writing function fails with 405 — https://docs.postgrest.org/en/stable/references/transactions.html
- PostgreSQL function volatility: `STABLE` and `IMMUTABLE` are only partially enforced, so a declared label alone is not proof — https://www.postgresql.org/docs/current/xfunc-volatility.html
- Fault detection and isolation (FDI) in control engineering: before attributing a symptom to the plant, account for the actuator. Here the actuator is WITNESS's guard.
- Crawljax (Mesbah, van Deursen, Lenselink): crawling with state abstraction, which motivates remembering transitions per state instead of re-clicking — https://github.com/crawljax/crawljax

## What this does not establish

- The scenarios in `tests/support/cross-app-scenarios.mjs` are synthetic and self-authored. They show the
  mechanisms work; they are not external validation.
- The PostgREST guarantee holds only if the declared origin really is PostgREST and runs GET read-only. WITNESS
  does not verify the backend's identity.
- GET requests with side effects are still not blocked.
