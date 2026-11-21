# WITNESS Compatibility Certification Program v1

## Purpose

WITNESS will prove compatibility by measurement, not by framework name recognition or a claim that it works with everything. The unit of proof is a compatibility case with a declared target, execution method, expected boundary, evidence, and regression test.

The same WITNESS core remains the center of the system. Frameworks, runtimes, identity providers, transports, and distributed topologies are treated as target shapes or observation adapters rather than separate WITNESS products.

## Industry prior art and the design rule

We reuse mature interoperability boundaries instead of rebuilding them. Playwright provides isolated browser contexts and reusable authenticated state for browser automation. OpenAPI is a language-agnostic description of HTTP APIs. Pact treats consumer/provider interactions as executable contracts. OpenTelemetry provides a vendor-neutral telemetry pipeline whose processors can transform and filter data for governance and security. OpenID Connect defines an identity layer over OAuth 2.0, while SAML defines standardized assertions and protocols for federated authentication and authorization. OWASP WSTG provides a broad security-testing taxonomy including identity, authentication, authorization, session, business logic, and client-side testing.

WITNESS should consume and correlate these kinds of evidence; it should not attempt to replace each underlying standard or tool.

## Target envelope

The certification backlog explicitly covers:

- React, Angular, Vue, Next.js, Node.js, NestJS, Spring Boot, ASP.NET Core, Django, and Rails;
- API-only applications;
- monoliths, SPA plus API, cross-origin systems, microservices, event-driven systems and distributed backends;
- OIDC/OAuth2 and SAML SSO boundaries;
- WebSocket and service-worker-heavy behavior;
- repository/monorepo shape and runtime variations.

The matrix contains these entries even when they are not yet measured. planned or unmeasured is a deliberate state, not a failure to document the target.

## Evidence levels

measured means the declared behavior was executed in a controlled target and the evidence is stored.

measured-existing-ci means an existing verified test or integration already establishes the declared behavior.

measured-eol means the declared runtime behavior was executed and evidence was stored, but the runtime is End-Of-Life and the measurement is explicitly non-claimable for production support.

contract-measured means a protocol/runtime boundary has been directly tested at the contract level, but the full application shape may still require a separate end-to-end case.

boundary-only means WITNESS can safely observe the boundary without fabricating credentials or claiming access to protected state.

Human-only authentication and anti-bot controls are a dedicated safe-action boundary: CAPTCHA/reCAPTCHA/hCaptcha, human-verification prompts, OTP/MFA/security-code prompts, passkeys and security-key prompts are classified as blocked-human-gate and are never selected for automatic execution.

planned and unmeasured are never customer-facing compatibility claims.

## Certification recipe

For each target, the lab must establish discovery, execution, state capture, safe negative paths, business-truth correlation where applicable, repeatability, and evidence minimization. For authenticated targets, credentials are always test-controlled and must never be committed to the repository. Browser authentication state is treated as sensitive because cookies, headers, storage and passkey state can be sufficient to impersonate a test account.

For distributed targets, the evidence model must correlate service-to-service behavior without dumping raw secrets or unrelated customer records. OpenTelemetry-style processing/filtering is a reference pattern for this boundary.

A compatibility regression is not allowed to be silently reclassified. The failing case remains failing until the implementation or declared boundary changes and a new regression result is recorded.

## Current rule

There is no universal compatibility claim. Only evidence-backed matrix categories may be promoted to a support statement. This rule is permanent unless a future governance decision explicitly changes it.
