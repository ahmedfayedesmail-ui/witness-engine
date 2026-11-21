# Adding a read-only backend adapter

An adapter lets WITNESS observe a backend protocol safely: re-issue the page's read calls as reads, and let
business-truth checks read state. The core never branches on a protocol, so adding one is a bounded task.

## When an adapter is justified

Only when the protocol has a **server-side** read-only guarantee WITNESS can rely on (like PostgREST's READ
ONLY transaction for GET). An HTTP method, an owner's label or a schema annotation is not one (RFC 9110
§9.2.1). Without such a guarantee, the protocol stays blocked and its calls appear as coverage limits.

## The contract (`src/operation-safety.js`)

```js
export const MY_ADAPTER = Object.freeze({
  id: 'my-protocol', version: 1,
  // What the adapter can send exactly. A value it cannot represent is refused, never approximated.
  capabilities: { nullArguments: 'unsupported' /* or 'supported' with a documented form */, ... },
  // For each safety claim: level ('protocol-documented' | 'independently-verified' | 'owner-declared-unverified'),
  // basis, and source. Read-only enforcement must not rest on the owner alone.
  assurance: { readOnlyEnforcement: {...}, backendIdentity: {...}, operationSemantics: {...} },
  encodeArguments(args, {sources}) {},     // {params} or {reason, argument}
  rewrite(backend, targetUrl, request) {}, // {allowed:false, reason} or {allowed:true, rewrite:{method:'GET', url, headers}}
  authorizeRead(backend, targetUrl, method) {}, // only declared operations, only GET/HEAD
  readUrl(backend, {function, args}) {},   // URL of a declared read, or {reason, detail, argument}
  identityFromResponse(headers) {}         // optional, passive: never sends a request
});
```

Register it in `ADAPTERS`. `parseReadOnlyBackends` then accepts `adapter: 'my-protocol'` entries.

## Rules

- Refuse with a reason; every reason needs a message in `REQUIRED` (`src/interventions.js`) and, for
  observation refusals, an outcome class in `src/outcomes.js`. The conformance suite fails otherwise.
- Never omit, rename or add an argument. Never send a non-read method. Never follow a redirect for a read.
- Do not verify identity by calling an operation the owner did not declare. If identity cannot be verified
  passively, its assurance is `owner-declared-unverified` and the report says so.

## Verify

1. `tests/adapter-conformance.test.js` runs every adapter in `ADAPTERS` (seeded property and metamorphic
   checks). It must pass unchanged.
2. Add protocol-specific unit tests for exactness (see `tests/backend-observation.test.js`).
3. Add a cross-app scenario with a mock backend that logs every request, including a misdeclared write and
   an undeclared operation, and state its ground truth (`truth`) so the oracle scorer checks the verdicts.
4. Do not claim support for the protocol until 1–3 pass and the adapter has been run against a real,
   authorized instance whose identity was confirmed outside WITNESS.
