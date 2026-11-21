# WITNESS Target Control Plane

WITNESS must never treat a pasted URL as permission to deeply test an application.

## Why this exists

A URL tells us where an application is. It does **not** tell us who is authorized to test it.

Deep browser exploration, authenticated sessions, safe mutation testing and later destructive testing therefore require an authorization grant.

## Ownership verification

### HTTPS file
WITNESS generates a one-time token. The operator publishes it at:

`https://<domain>/.well-known/witness-verification.txt`

The verifier fetches the exact origin with redirects disabled and accepts the token only when it is present in the required file.

### DNS TXT
WITNESS generates a one-time token that must be published at:

`_witness-verification.<domain> TXT witness-site=<token>`

DNS verification is useful before a deployment exists or when the operator controls DNS but not the current web stack.

A scan grant for a public site is issued only by the WITNESS Authority, which repeats this check itself. `witness target verify` reports a local ownership check and does not issue a grant. See [trust-roots.md](trust-roots.md).

## Local development

For localhost/private staging, a local-repository authorization may be created only when a real Git repository is supplied. This is explicit local operator consent, not a claim that the network target is publicly owned. The grant is signed by this installation's key, is marked `assurance: operator-attested` and `ownershipVerified: false`, and verifies only on the installation that issued it.

## Browser credentials

WITNESS never asks for passwords. An operator logs in manually in a headed browser and stores a Playwright `storageState` file locally. The scan receives the path to that file. Credentials and cookies are not included in evidence output.

## Network write guard

The write guard is partial protection. It reduces what a scan can change; it does not make a scan write-free.

While WITNESS drives a browser, HTTP requests other than GET, HEAD and OPTIONS are aborted, from pages, workers, cross-site iframes and popups. WebSocket and WebSocketStream connections are refused in every page and worker realm the runtime can reach before page scripts run; in the Playwright runtime, workers are not started at all (the page sees a SecurityError), because that runtime cannot guard them; the native runtime guards and runs them. A site that needs read-style POSTs (search, GraphQL queries) can list them in a `--write-allowlist` file:

```json
{
  "schema": "witness-write-allowlist.v1",
  "entries": [
    {"method": "POST", "path": "/api/search", "reason": "search reads only"},
    {"method": "POST", "path": "/graphql", "graphql": "query-only", "reason": "GraphQL queries only"},
    {"method": "POST", "path": "/reports/*", "reason": "report previews"}
  ]
}
```

Entries apply only to the authorized origin and only to POST. A path ending in `/*` matches anything below it. Only allowlist endpoints you know do not change state: the guard trusts the entry. An allowlisted POST is still refused when it carries a method override, has an ambiguous path or an uninspectable body, and a 307/308 answer to it is not followed. Blocked requests, refused sockets and refused workers appear in the `network.writes-blocked` evidence entry and in `writeGuard` in the scan result.

Not blocked:

- GET, HEAD and OPTIONS requests (other than GraphQL mutations sent with GET). An endpoint that changes state on GET is reachable unless the safe-action classifier skips the control that leads there.
- Browser-initiated uploads such as Reporting/NEL were not tested. WebRTC (`RTCPeerConnection`) and WebTransport are refused at JavaScript level, like WebSockets, not at the network layer.
- WebSockets are refused in JavaScript, not at the network layer, because Chrome's DevTools URL blocking does not cover them.

The full list is in `writeGuard.coverage.limitations` of each scan result.

## Grant lifecycle

Every grant is:

- scoped to one origin;
- scoped to explicit capabilities;
- time-limited;
- recorded in the evidence bundle;
- rejected when expired or used against another origin.

## Preflight probe

Before authorization, WITNESS can perform a minimal read-only target probe (`witness target probe`). It checks reachability and basic response metadata only. It does not crawl the application, explore controls, load authenticated sessions, or execute actions.
