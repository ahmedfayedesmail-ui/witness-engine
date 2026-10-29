# Investigation engine: operation safety, intervention attribution, bounded exploration

## Why

Most recent repairs had one of three root causes. Each was patched in a detector, one case at a time:

1. **Safety was decided by HTTP method alone.** A read sent as POST (Supabase/PostgREST RPC) was blocked, so
   Velora's catalog never loaded. GET with side effects was allowed (see the GET operation policy below).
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

Arguments are re-issued exactly or not at all. Numbers are forwarded as the text the page sent (exponent
forms and integers beyond 2^53 without source text are refused); arrays only hold elements without separators
and never the text `NULL`; duplicated keys and names PostgREST reads as modifiers (`select`, `order`, `limit`,
`offset`, `on_conflict`, `columns`, `and`, `or`) are refused. **Null arguments stay unobservable, by design.**
PostgREST reads GET arguments from the query string, where every value is text, and documents no form for SQL
NULL. Omitting the argument applies the function's `DEFAULT`, which the client cannot see. Sending the POST
instead runs `VOLATILE` functions in a read-write transaction, and `Prefer: tx=rollback` only works when the
server sets `db-tx-end` (otherwise it is ignored without error). No exact, verifiable form exists, so
`ADAPTER_CAPABILITIES['postgrest-rpc'].nullArguments` is `"unsupported"` and such a call is a coverage limit
(`read-only-argument-null`). An adapter for a protocol with a documented null form could declare it there.

**Backend observations ([business-truth.js](../src/business-truth.js)).** A business-truth check can read a
declared backend directly, with `api.path` as an absolute URL or `api.rpc: {backend, function, args}`. Both
need `observation.mode: "cross-origin"` with that origin in `allowedOrigins` (the operation grant) and the
origin in `readOnlyBackends` (the backend grant). On a declared backend only GET/HEAD on a declared function or
table (new `tables` field) is sent; anything else is not sent and the observation is `INCONCLUSIVE` with
`backend_operation_not_authorized`, `backend_method_not_read_only` or `backend_argument_not_representable`
(`api.sent: false`). A 405 answer is `INCONCLUSIVE` (`api_read_refused`): the backend refused to run the read,
so nothing was observed. Unavailable evidence is never a contradiction; a usable answer that disagrees with the
page still is. WITNESS's own reads are recorded in the ledger (kind `observation`) so they are not taken for
target traffic. Origins that are not declared backends keep the existing cross-origin rules.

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

**Readiness ([readiness.js](../src/readiness.js)).** A fixed 350 ms wait after load read Juice Shop's catalog
as "0 of 0" before its API answer arrived. Each page is now read when it is ready, bounded by
`--readiness-timeout` (default 6000 ms, at most 30000):
- `expectations-met`: every claim an applicable business-truth check looks for is visible.
- `settled`: no document/XHR/fetch request is in flight and the text has not changed for 500 ms (1500 ms when
  an expected claim is still absent). A request open longer than 2 s (long polling, streams) stops counting, so
  WITNESS never waits for the whole network to go idle.
- Otherwise `incomplete` (`requests-in-flight` or `still-changing`). A claim not seen on an incomplete page is
  `INCONCLUSIVE` with `browser_not_ready`, not `browser_claim_not_observed`. A visible claim is evaluated as before.
The record (`witness-readiness.v1`) is on each page as `readiness` and in the observation as `browser.readiness`.

**Rendered lines.** Page text is stored flattened (one space for any whitespace run), so a toolbar count "0" and
the product card below it read as one sentence. `snapshotPage` also records `lineBreaks`, the offsets where the
rendered text had a line break; business-truth negation is read per line, so a negation word on another line does
not negate a claim. A console error whose logged object names a URL WITNESS blocked is counted as WITNESS's
(`guardBlockedConsoleErrors`), not reported as `CONSOLE-001`.

**GET operation policy ([write-guard.js](../src/write-guard.js)).** A GET is a client expectation of safety, not a
server guarantee (RFC 9110 §9.2.1). `getOperationDecision` classifies each GET the guard sees:
- Sent: preflights, static assets (script, style, image, font, media), the operator's start URL, declared reads
  (`declaredReads` in the write-allowlist file, a business-truth read, or a declared backend read), and document
  navigation.
- Not sent (`get-suspected-state-change`): a GET whose path segments or query keys name a state-changing action
  as a whole word (`logout`, `delete`, `reset`, `save`, `add`, ...), for API calls and navigation alike. A
  declared read wins over this heuristic. Search values (`?q=delete`) and words inside other words
  (`confirmed`, `addresses`) do not match.
- Otherwise an undeclared API read. With `--get-policy observe` (default) it is sent and listed in
  `result.investigation.unverifiedReads`; with `--get-policy declared-only` it is not sent (`read-not-declared`)
  and the page renders with reduced fidelity.
`declaredReads` entries are `{method: "GET", path, reason}` with an absolute path (`*` for one segment). The
heuristic is generic: it has no target-specific routes, and a GET that changes state under a neutral name is
still reachable in `observe` mode. `writeGuard.blockedGets` counts GETs not sent.

**Replay ([finding-replay.js](../src/finding-replay.js)).** `witness replay --bundle <run> --grant <grant.json>`
re-runs one `BUSINESS-TRUTH-001` finding read on page load, and the finding's replay script calls it. The scan
records its checks and safe-mode policy in the hash chain (`scan.configured`); replay verifies the bundle and reads
only the chain, never `result.json`, so an edited check or a loosened policy cannot reach the target through it.
It opens the one recorded page as the recorded persona, under the recorded write and GET policy, with no
exploration and no route discovery, into a new bundle whose chain starts with `replay.of`. Same failing
assertions: `reproduced`. State agrees, or the settled page no longer shows the claim: `not-reproduced`. Page not
ready, read failed, other assertions failed: `undecided`. Action-scoped checks are refused. A persona scanned with a
saved session is replayed only with one (`--profile`); a sign-in page the original did not show is `undecided`.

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
- GET requests with side effects are blocked only when their URL names a state-changing action, or, with
  `--get-policy declared-only`, when they are undeclared API reads. A state-changing GET under a neutral name
  is sent in the default mode and recorded as an unverified read.
- Readiness is a bounded heuristic: a page that renders its claim after the timeout is recorded as
  `browser_not_ready`, not as a missing claim, and a page whose text settles before its data arrives can
  still be read early (mitigated by the longer absence period when a check expects a claim).
