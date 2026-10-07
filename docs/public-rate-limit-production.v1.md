# WITNESS Production Distributed Rate-Limit Contract v1

## Purpose

This contract defines the production edge abuse-control boundary for the public commercial API.

It does not replace the endpoint-specific application limiter. It adds a distributed edge layer that executes before requests reach a Vercel function.

## Hosting and entitlement prerequisite

WITNESS is a paid commercial product, so the production sales deployment must run on a Vercel plan permitted for commercial usage.

For this project, treat **Pro or Enterprise as the minimum commercial hosting target** until the owner account's actual entitlement is directly recorded. Vercel staff guidance states commercial projects should not be hosted on the Hobby plan.

The Vercel WAF rate-limit capability must also be verified against the actual account/plan at activation time. Do not infer firewall entitlement from repository configuration or an old plan assumption.

## Selected enforcement once entitled

Provider: Vercel WAF rate limiting.

Policy:

- paths: /api/checkout, /api/checkout/challenge, /api/checkout/verify, /api/license/status, /api/license/download
- algorithm: fixed window
- window: 600 seconds
- limit: 60 requests
- key: client IP
- exceeded action: deny

## Why aggregate + application-specific

The edge rule provides distributed enforcement outside the Node.js process.

The existing application limiter remains active because it provides endpoint-specific limits:

- challenge: 10 / 10 min / IP
- verification: 20 / 10 min / IP + token prefix
- checkout: 5 / 10 min / IP + repository + customer email
- license status: 30 / 10 min / IP + token fingerprint
- license download: 10 / 10 min / IP + token fingerprint

The edge layer therefore bounds total public-commercial request volume while the application layer preserves finer per-endpoint semantics.

## Security properties

The edge rule must:

- match only the listed public commercial paths;
- use IP as the counting key;
- deny after the threshold;
- remain independent of customer credentials and provider secrets;
- operate before the request consumes application runtime;
- remain enabled before live public checkout is enabled.

No GitHub token, payment credential, Resend secret, signing key, or Authority credential belongs in rate-limit state.

## Verification gate

The rule is not considered DONE merely because this contract file exists.

Required external evidence before closing the gate:

1. Direct Vercel firewall configuration evidence showing the active rule.
2. Direct evidence of the actual Vercel commercial hosting entitlement.
3. A controlled burst proving requests are allowed below the threshold and denied above it.
4. Evidence that the decision is enforced outside a single function instance.
5. Cross-instance / region behavior recorded where the deployment architecture makes that applicable.
6. Evidence retained without customer secrets or provider credentials.

Until those artifacts exist:

**Distributed production rate limiting = IMPLEMENTED/PLANNED, NOT VERIFIED.**

## Current operational blocker

As of 2026-10-07, the connected Vercel API tooling can identify the witness-engine-sales project but cannot read or create its firewall configuration; it returns a Vercel not-found response.

The same tooling does not expose the team's current subscription/plan in the returned project metadata.

The local authorized development machine also does not currently have the Vercel CLI installed.

This is an external execution/configuration gate, not a reason to weaken WITNESS code or remove the existing application limiter.
