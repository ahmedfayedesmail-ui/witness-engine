# WITNESS Compatibility Envelope v1

WITNESS is not presented as universally compatible with every website, operating system, browser, framework, network, authentication model, or infrastructure configuration in existence. Such a claim is not experimentally provable and would be misleading.

The compatibility target is a measured compatibility envelope: each supported category has an explicit fixture or evidence-producing test, an expected result, positive and negative coverage, repeatability checks, and a documented boundary.

## Current measured categories

| Category | Current expectation | Evidence |
|---|---|---|
| Static HTML | Supported | Compatibility Lab |
| Client-side SPA-style state transition | Supported | Compatibility Lab |
| Redirects | Observed read-only | Compatibility Lab |
| Same-origin read-only API | Supported where contract is configured | Compatibility Lab + Business Truth tests |
| HTTP error / degraded network response | Observed and evidence-backed | Compatibility Lab |
| Auth-required page without fabricated credentials | Supported as boundary observation | Compatibility Lab |
| Forbidden / authorization boundary | Supported as boundary observation | Compatibility Lab |
| RTL document metadata | Observed as locale/direction evidence | Compatibility Lab |
| Desktop, mobile and RTL personas | Supported when runtime is available | Compatibility Lab |
| Local/private development targets | Supported only with explicit local authorization | Authorization tests |
| Multi-persona analysis | Enterprise entitlement | Existing CI + browser evidence |
| Deep Behavioral proof | Bounded and evidence-first; depth depends on plan | Deep Behavioral CI |
| Chromium via Playwright | Supported when browser runtime is available | Browser smoke |
| Chromium via native CDP fallback | Supported when system Chromium is available | Runtime contract |
| Exact Node.js 20.20.2 runtime | Measured-EOL technical compatibility only; not production support | Node 20 runtime evidence |
| Reverse proxy + strict CSP | Measured for the recorded synthetic proxy/backend shape | Compatibility evidence registry |
| Human authentication / anti-bot controls | Boundary-only; actions requiring CAPTCHA, OTP, MFA, passkeys or similar human verification are never auto-executed | Safety policy + classifier regression tests |
| Authorized safe-exploration navigation | Same-origin to the authorized target by default; cross-origin navigation requires an explicit origin allowlist | Navigation boundary regression tests + browser proof |
| Unknown/unsafe network targets | Denied by default | Negative authorization tests |

## Compatibility boundary

The matrix does not establish compatibility with every:

- JavaScript framework/version combination;
- hosting provider;
- browser fork;
- operating system;
- identity provider;
- CSP/security policy;
- proxy or service-worker configuration;
- WebSocket/WebRTC environment;
- production topology.

Those require additional evidence.

## PASS rules

A matrix case is PASS only when its declared observation is present and the observed behavior matches the expected boundary. A case cannot become PASS merely because WITNESS did not crash.

A release claim must preserve:

- deterministic evidence where determinism is expected;
- explicit target authorization;
- safe execution boundaries;
- negative-path behavior;
- no fabricated authentication;
- no production mutation.

The automated matrix runner writes a compact machine-readable report to runs/compatibility-matrix.json.

## Expansion policy

New framework, runtime, browser, system, hosting, or application-shape coverage is added as a new matrix case. Existing cases are never used to imply unmeasured universal compatibility.

When the lab discovers a real compatibility defect, that defect becomes a separate GitHub issue with a regression test and a documented boundary until it is fixed.
