# WITNESS commercial packaging

2026-10-30. Evidence: [2026-10-30-master-product-audit.md](2026-10-30-master-product-audit.md) (section and R numbers below refer to it) and [2026-10-30-feature-evidence-matrix.csv](2026-10-30-feature-evidence-matrix.csv) (F numbers).

The prices are the owner's: Pro $499 per repository per month, Enterprise Shield $1,499 per repository per month, Protection Engine $999 one time (`src/commercial-config.js`, `site/index.html`). This document evaluates them and changes nothing. No market research, customer interviews or willingness-to-pay data exist, and none is assumed here.

## 1. What each plan contains today

| Plan | Features (`src/commercial-config.js`) | Proven on a real application | Present but unproven |
|---|---|---|---|
| Free, $0 | full-scan, auto-generation | The claim check, replay, signed bundles and signed-in personas (F01, F03 to F07, F19): L4 in the Juice Shop lab; audit H ran the claim check under a Free licence on the fixture | Drafting (F29). The declared limits (1 repository, 1 scan, 1 draft) are not enforced |
| Pro, $499 | Free's, plus behavioral-causality, behavioral-archaeology, counterfactual-basic, impossible-state-basic | Nothing beyond Free | The four deep features are fixture-level engines whose inputs no command produces (F23, F24). Historical replay, listed on the website, is unreachable (F25) |
| Enterprise Shield, $1,499 | full-scan, auto-generation, the full deep features, multi-persona-collision, evidence-dashboard, cross-origin-observation, strict-release-gate | Nothing beyond Free | Cross-origin reads (F21, fixtures, PostgREST only); strict gate (F14: blocking shown on the fixture only); collisions (F20) and dashboard (F22), L2 |
| Protection Engine add-on, $999 one time | protection-engine, critical-workflow-protection, signed-defense-proof; requires Enterprise Shield | Nothing | `witness protect` (F15, fixture) |

No plan can be bought or used today:

- no licence verifies outside development mode (SEC-01);
- there is no checkout;
- the published CLI predates the claims report.

## 2. The product to sell

Anchor every paid plan on the claim check. It is the one workflow with real-application evidence. Its customer is a team whose web application shows money or entitlement values (prices, balances, plans, statuses), where a wrong value costs revenue or trust.

Readiness rule: list a capability on a plan only when its matrix row is L4. L4 means it was executed end to end on an application WITNESS did not write, with the result recorded and the failure behaviour inspected. This trims claims, not code. A capability below L4 stays in the product and on the roadmap, and goes on the list once it is proven.

## 3. Pro, $499 per repository per month

For: a team with one critical web application and a CI pipeline.

What it must deliver:

| Capability | Rows | Level |
|---|---|---|
| Claim checks of declared claims against the application's state, under the write guard | F01, F03, F04 | L4 |
| Signed-in personas: claims a user sees after signing in | F19 | L4 |
| The claims report, and a CI exit code from it (`--fail-on`) | F05 | L4 report, L3 exit code |
| Replay of a contradiction, before and after a fix | F06 | L4 |
| Signed, hash-chained evidence bundles a reviewer verifies offline | F07 | L4 |
| Onboarding aids: capability preflight and truth-contract drafting | F30, F29 | L2; sold as aids |

Customer workflow:

1. Install the CLI.
2. Authorize the target. Today that needs a local grant, so the application runs inside the CI job or at a private address.
3. Draft and review a truth contract.
4. Save a signed-in session per persona (`witness auth`).
5. In CI, run the scan, then `witness claims report --fail-on contradiction`. The job fails on a contradiction.
6. Replay the finding after a fix.

Evidence the customer gets:

- `evidence.jsonl`;
- a signed `manifest.json` that binds `result.json`;
- the claims report;
- replay reports;
- `report.html` and `results.sarif`.

Limits to tell the customer:

- The state source is a read on the application's own origin. WITNESS shows that the page agrees with it, not that it is right: a value wrong in both the page and that read is CONSISTENT (audit C, both-wrong).
- Only declared claims are checked.
- The write guard is partial: under the default GET policy, a GET that changes state without saying so in its URL is sent.
- Public staging hosts cannot be authorized yet.
- NOT DECIDED is not a pass.

Setup:

- Node 20 or later, with Chromium.
- A git working copy.
- Test accounts for the personas.
- One reviewed truth contract.

Support terms were not reviewed in this audit.

### Pro and Free (owner decision)

Today both plans run the same claim check, so Pro sells nothing Free lacks. One boundary that follows the evidence:

- Free: local evaluation with the guest persona.
- Pro: signed-in personas and evidence signing.

That boundary needs:

- new plan gates in `src/commercial-config.js` and `src/entitlements.js`;
- tests;
- reissued development licences.

Nothing was changed in this audit.

Take these items off the Pro list until each is L4 (F23 to F25). Their code stays.

- Behavioral Causality / Time-Travel Diagnosis
- Behavioral Archaeology + historical replay
- Bounded Counterfactual Analysis
- Reachable Invalid-State Analysis

### Price

Potentially defensible after specific, achievable improvements (R1 to R11).

The deliverable above is achievable with that work. Whether $499 is the right number is unknown until a customer pays and renews. The evidence that would settle it:

- a design partner's CI claim check runs for a month without an unexplained false contradiction;
- the setup time is measured;
- the customer renews.

## 4. Enterprise Shield, $1,499 per repository per month

Nothing that only Enterprise Shield has is L4 today. To justify three times Pro, it has to deliver:

- An answer to "is the value correct?", not only "does the page agree with the application's own read?". That takes a check against an independent system of record (R12).
- A release decision that can be trusted. That takes an authenticated decision that verifies the bundle and its `result.json` and names them (the strict gate does both, since `989e6c2` and `fd178f2`), includes the critical-workflow check (the Protection Engine folded in), and offers Warn mode and audited exceptions (R13).
- Claim checks per role, on a real application with two or more signed-in roles (R14).

Defer these until each reaches L4 and a customer asks for it:

- collision analysis (F20);
- the dashboard (F22);
- the deep features (F23 to F25).

Price: not currently defensible. It can be judged once R12 to R14 reach L4 and a customer validates them.

## 5. Protection Engine, $999 one time

Today it is `witness protect`: a decision signed with the operator's own key, combining the strict gate and a critical-workflow check (audit section 9). It:

- detects nothing new;
- enforces nothing, because a pipeline has to act on its exit code;
- has no CLI command that verifies the decision.

Recommendation: do not sell it separately. Fold it into Enterprise Shield's release decision (R13). This is option B in `PROTECTION_ENGINE_DECISION.md`.

It becomes a product of its own only if a local release-enforcement runtime is built and proven (F43, option A), with:

- signed policy bundles;
- Observe, Warn and Gate modes;
- audited exceptions.

Sell that runtime as a term licence that funds updates and support, not as a one-time fee. Until it exists, take the Protection Engine off the website.

Price: not currently defensible.

## 6. Decisions

| Offering | Readiness | Price |
|---|---|---|
| Pro, $499 | READY AFTER SPECIFIC FIXES: R1 to R8 and R10, with the first customer matched to a supported topology (R9) | Potentially defensible after specific, achievable improvements (R1 to R11); the number needs customer validation |
| Enterprise Shield, $1,499 | NOT READY: needs R12 to R14 on top of Pro's fixes | Not currently defensible |
| Protection Engine, $999 one time | NOT READY: fold it into Enterprise Shield (R13) | Not currently defensible |
| Free | READY AFTER SPECIFIC FIXES: R1 to R3, R10 and R16 | Not applicable |
| Claim Check pilot (founder-operated service) | READY AFTER SPECIFIC FIXES (listed below) | Impossible to judge without customer validation |

The pilot's fixes:

- a legal review of the templates;
- a price decision;
- a target at a private address, or a customer build run locally;
- a disclosure that outputs carry `UNLICENSED-DEV` until R1.

The pilot price differs between documents: `OFFER.md` says $1,500, and `PRODUCT-REALITY-AUDIT-20261030.md` recommends $750 (both in `D:\witness-workspace\pilot-launch-20261029\`). The pilot is a service and is invoiced as one; it is not sold as software through the licence checkout. Whether Lemon Squeezy permits selling a service was not checked.

On 2026-10-31 the closure register (section 1) sets:
- Free and Pro: READY AFTER SPECIFIC OWNER ACTIONS.
- Enterprise Shield and the Protection Engine: DEFERRED / NOT PART OF THE INITIAL OFFERING.
- The pilot: READY AFTER SPECIFIC OWNER ACTIONS (O14).

Prices are unchanged.

## 7. Before the first genuine Lemon Squeezy licence sale

In this order:

1. R1, the production key.
2. R2, the offer and the plan boundary.
3. R3, a release.
4. R4, the activation path.
5. R5, a safe rehearsal.
6. R6, refunds.
7. R7, webhook tests.
8. R8, production operations.
9. R10, the site copy.

Then match the first customer to a supported topology (R9), and treat their first run as R11. The existing Lemon Squeezy account and integration stay. No new payment provider or account is needed.

On 2026-10-31: R4 (`43f6ed0`), R5 (`20608c2`) and R7 (`e558a9d`) are done in code, and R10's copy is approved but not deployed. The list above missed two steps:
- where the webhook runs and where its signing key lives (the key was read from a file, and `pg` was not declared). Decided on 2026-10-31: Vercel, with the key in a Secret environment variable and `pg` 8.23.1 declared (`8184d58`);
- the licence email's DNS (Resend's `send` MX beside Namecheap email forwarding).

The full order, with how to verify each step, is the closure register, section 2.

## 8. Owner decisions

- Create the production Authority key (R1).
- Set the first offer and the boundary between Free and Pro (R2).
- Take unproven items off the plan lists (R10).
- Fold the Protection Engine into Enterprise Shield (R13).
- Set the refund and chargeback policy (R6).
- Approve a test-mode rehearsal path (R5).
- Set the pilot price.
- Approve the site copy (R10).

On 2026-10-31:
- The Protection Engine is folded into Enterprise Shield (`a4ac86a`).
- The test-mode rehearsal path exists (`20608c2`).
- The owner approved the site copy in chat on 2026-10-30. It takes the unproven items off the site's plan lists.

Still the owner's:
- R1 (R2, the offer, and R6, refunds, were decided on 2026-10-31: closure register, O1 and O2);
- the pilot price;
- running the rehearsal;
- deploying the site;
- storing the signing key as a Vercel Secret and deploying the webhook (closure register, O10 and O11). Where it runs was decided on 2026-10-31: Vercel (O3).

## 9. Freeze, do not delete

Keep the code and tests of the areas below. Build nothing new on them until a paying customer asks. This matches the owner's expansion freeze of 2026-10-29.

- Process mining (F26).
- Deep behaviour, time travel, historical replay and archaeology (F23 to F25).
- Collision expansion (F20).
- The proof and value programmes (F35).
- The Protection Engine as a separate product (F15, F43).
- The Stripe adapter (F13).
- Dashboard features (F22).
- New heuristic detectors (F31).
