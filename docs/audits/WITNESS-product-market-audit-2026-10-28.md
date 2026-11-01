# WITNESS product and market audit — 2026-10-28

Independent product, market and decision audit. Analysis and recommendations, not execution evidence.

> **Limitations of this report**
> - Competitor research was based mostly on vendor pages (accessed 2026-10-28), not on trials of the products. Only the Quash backend-validation page was re-checked directly.
> - Live PR states could not be verified: the repository is private (the GitHub API returned 404) and `gh` is not installed. PR states come from the 2026-10-09 handoff.
> - Customer demand remains unproven. No problem interview, external validation or customer-confirmed outcome exists.

WITNESS should narrow its focus to one promise. That promise is direction A: catching cases where a critical workflow tells the user it worked, but the system of record disagrees, with evidence for each finding. The release gate (part of direction D) should be how teams use that check in CI.

This direction has the least competition I could find. But WITNESS has never shown it working on a real application, and nobody outside the project has said they want it. The current safety design also stops WITNESS from performing the very actions where these contradictions usually appear.

This was an audit only. I changed no code and made no commits.

## A. Executive verdict

**What looks promising**
- **An open space.** I found only one vendor, Quash, that markets "the UI shows success but the backend record is missing" as a shipped feature. Its article describes mobile apps only; web support isn't confirmed. Several tools test the API next to the UI, but none frames the result as a confirmed contradiction backed by tamper-evident evidence.
- **The core already exists in code.**
  - Read-only API checks after an action, with a finding when the UI claims success but the API disagrees (`BUSINESS-TRUTH-001`), plus checks on page load (`runInitialBusinessTruthChecks` in [src/scanner.js](../../src/scanner.js)).
  - A human-reviewed contract format, with a tool that drafts it (`witness truth-drafts init`).
  - A hash-chained evidence record.
  - A release gate.
- **Unusually strong safety and honesty.** Scans need an authorization grant, destructive controls are blocked, network writes are blocked (partly), and the docs avoid overclaiming.

**What is risky**
1. **No external evidence of value.**
   - The real-world corpus has 1 measured application: `velora-marketplace-local`, an app you control, where only "catalog re-entry" was measured. Another 10 are only planned ([docs/real-world-corpus.v1.json](../real-world-corpus.v1.json)).
   - None of the 5 saved real scans had a business-truth check configured (`businessTruthChecks: 0` in every `result.json`). So the headline capability has only ever run on test fixtures.
   - No customer has confirmed any outcome.
2. **The safety design blocks the core use case.** A checkout or booking contradiction only appears after "Place order" or "Confirm". WITNESS deliberately blocks those clicks, and its write guard blocks the POST requests behind them. The real scan only reached "Proceed to Review" and "Back". Today, direction A works only on read-only screens: a page showing a state that the API contradicts.
3. **No paying customer is possible today.** The set of built-in production license keys is empty, so no paid license verifies. Public websites can't be scanned, because the service that grants permission for them isn't deployed. Live payments aren't verified.
4. **Too much was built before anyone asked for it.** About 20,000 lines in `src` plus 5,000 in `services`, 141 test files, 75 docs, 825 tests. That covers process mining, deep causal analysis, an add-on product, billing, a license authority and a proof feed. It all predates the first external user.
5. **Branch sprawl.** The main clone has 188 remote branches. A large release-candidate line sits 100–178 commits ahead of `main`, unmerged. The integration branch is another 25 local commits ahead, not pushed.

**What is unproven**
- That the buyer exists and feels this pain strongly enough to pay. No interview has been done.
- That WITNESS beats the free alternative: hand-written API assertions inside the team's own Playwright tests.
- That per-repository pricing at $499 or $1,499 a month is acceptable.

## Repository state (step 1)

| Item | Verified fact | Limits of what I could check |
|---|---|---|
| Main branch | `main` at `9f022cc` (2026-10-21) "fix: remove misleading public repository claim". The main clone is clean | The last fetch was 2026-10-22. I didn't fetch again, to leave that clone untouched |
| Working branch | `feature/phase-e-process-mining` at `6f0a4e4`, 25 commits ahead of `main`, local only | — |
| PRs | Can't be listed live: the repo is private (the GitHub API returned 404) and `gh` isn't installed. The 2026-10-09 handoff records #179, #163, #205, #174, #175, #176 as open drafts and #158 as open; #146 merged into the release candidate; #38, #112, #114, #12 merged into main | Unverified since 2026-10-09 |
| Unmerged branches I may have duplicated | Remote branches `security/pin-ci-actions-and-service-images-2026-10-07`, `fix/audit-authority-schema-lineage-2026-10-07`, `security/authority-rls-rollout-gate-2026-10-08`, `security/authority-db-role-posture-2026-10-08`, `billing/refund-entitlement-policy`, `fix/api-openapi-server-precedence-and-path-resolution-2026-10-07` | My recent commits `46e88e2` (database permissions) and `23a5282` (CI action pinning) may overlap these. My earlier statement that there is no OpenAPI document may only hold for this branch. I should have checked these branches first |
| Known test failures | 7, all environment-related: 5 need symlink permission on Windows, 2 dashboard tests fail because of the local `file://` git origin. Confirmed to predate the recent work | Last full run: 825 tests, 817 pass, 7 fail, 1 skipped, at `e2483f7` |
| Release blockers | Empty production key set, Authority database privilege migration not applied, Lemon Squeezy, Resend and hosting unverified, COM-01, COM-02, no refund policy | See `COMMERCIAL_READINESS_GAP_REGISTER.md` |

**What exists only in documents or plans:**
- The Security Proof Ledger, standard and custom invariants, advisory matching, and Warn mode for the gate (marked "proposed" in `PRODUCT_PLAN_MATRIX.md`).
- Protection Engine as a separate value: no distinct value is proven, per `PROTECTION_ENGINE_DECISION.md`.
- 10 of the 11 corpus applications.
- Any customer-confirmed outcome.

## C. Strongest first use case and target customer

**The problem to focus on:** "A critical workflow shows the user that something happened, but the system of record says otherwise. Nobody notices until a customer complains."

**Directions compared** (competitor facts from vendor pages, accessed 2026-10-28):

| Direction | Crowding | Main alternatives | Verdict |
|---|---|---|---|
| A. UI vs system-of-record contradictions | **Low** | Quash Backend Validations (mobile; its own article says most teams with access "aren't using them yet"). Checksum, Mabl and Reflect test APIs, but not as UI-vs-API contradictions. Free option: hand-written Playwright API assertions | **Strongest differentiation.** A demand risk is real: Quash's own adoption note |
| B. AI browser testing / autonomous exploration | **Very high** | QA Wolf (~$1 per run), Momentic ($125/month plus usage), Autify ($99–$450), Functionize, BugBug, Rainforest, Replay QA. Free: Playwright Test Agents, browser-use, Stagehand. Octomind reportedly shut down in 2026 for lack of market validation (third-party reports; I couldn't reach its site) | Don't compete here |
| C. Deep diagnosis / replay / causal analysis | Split | Session replay is cheap (Sentry from $26/month, LogRocket from $176/month). Deep bad-state exploration belongs to Antithesis, on the backend. UI-driven causal analysis looks unoccupied | Hardest to sell; no buyer evidence found |
| D. Regression memory / release gate | High for visual baselines | Chromatic ($179–$399), Percy ($199–$599), Applitools (from $667/month), Meticulous, Signadot ($250), Keploy (open source) | Use as how teams run A, not as its own product |

**Most plausible first buyer (a hypothesis, not verified):** an engineering lead or QA lead at a SaaS, e-commerce, booking or fintech team of roughly 10–100 engineers. Two conditions:
- They have flows where a wrong state costs money or creates support tickets: orders, payments, bookings, subscriptions, payouts.
- They have a staging environment with a readable API.

The day-to-day user is the QA engineer or developer who writes the contract for one workflow.

**Why they might choose WITNESS:**
- Findings are framed as contradictions.
- It runs safely against staging.
- The evidence can be handed to someone else as proof.
- The contract is reviewed and versioned.

**What WITNESS must beat:** adding a few API assertions to the Playwright tests the team already has, which is free. If WITNESS isn't clearly faster to set up, or the evidence isn't clearly better, it loses.

## B. The five highest-impact decisions

| # | Decision | Label | Evidence | Customer impact | Technical impact | Cost / risk of changing | Confidence | Next validation step |
|---|---|---|---|---|---|---|---|---|
| 1 | Product scope: many capabilities at once | **CHANGE**: narrow to A, delivered through D's gate | 1 owner-run app measured; 0 real business-truth runs; least competition in A | One clear promise instead of a dozen | No deletion. Stop new work outside A | Low; work can resume later | Medium | 10 problem interviews |
| 2 | Driving the risky step of a workflow | **INVESTIGATE**, then likely CHANGE | Destructive clicks and write POSTs are blocked by design; the real scan never got past "Proceed to Review" | Without a fix, only read-only contradictions can be shown | Two options: (a) owner-authorized staging writes for sandbox data; (b) WITNESS runs alongside the customer's existing tests, which already perform the writes | (b) needs a new integration surface; (a) weakens a safety boundary | Medium | Ask interviewees how they test checkout today. One read-only pilot first |
| 3 | Positioning ("Behavioral Truth Layer", causal proof, process mining, Protection Engine in the README) | **CHANGE** | The README leads with causality and process features that are proven on fixtures only | Visitors can't tell what problem it solves | Docs only | Low | High | Rewrite only after interviews confirm the problem wording |
| 4 | Pricing ($499 / $1,499 / $999) | **INVESTIGATE**; keep the listed prices; don't sell yet | Above every public self-serve price I found; I found no vendor that prices per repository | High price, with no proof of value yet | None | Changing it now without data would be a guess | Low | Ask what the last incident cost and what they pay for QA tools today. Run pilots unpaid |
| 5 | Branches and unmerged work | **INVESTIGATE**, then CHANGE | 188 branches; a release-candidate line 100–178 commits ahead, unmerged; likely overlap with my recent commits | None directly; it slows everything | Risk of duplicated or conflicting fixes | One read-only inventory, no deletion | High | Read-only branch inventory against this branch |

**Other decisions**
- **Safety model** (grants, blocked actions, write guard): **KEEP**. It's a real differentiator for staging use.
- **Evidence chain and URL redaction:** **KEEP**.
- **Measured compatibility envelope** in [docs/compatibility-envelope.md](../compatibility-envelope.md): **KEEP**. It is careful and explicitly avoids universal claims.
- **Business-truth contracts and drafts:** **KEEP and prioritize**. This is the product.
- **AI and autonomous exploration as a selling point:** **CHANGE**. Keep exploration as a way to find screens, not as the product.
- **Deep behavioral / causal features (C):** **DEFER** for customers. Keep the code and tests. Make no causal claims in marketing, because they are proven on fixtures only.
- **Process mining** (engine-complete, accepted): **DEFER** as a customer feature. Keep it internally. It may later explain where contradictions cluster.
- **Protection Engine add-on:** **DEFER**. No distinct value is proven. Don't market it.
- **License authority, billing, Resend, admin control:** **KEEP the code, stop investing** until there is demand. This was built too early: substantial work before any customer.
- **Pro default personas (COM-01) and Free-plan limits (COM-02):** **DEFER** until pricing is validated.

## D. Features to keep, prioritize, defer or remove

- **Prioritize:**
  - Business-truth contracts: [docs/v0.8-business-truth.md](../v0.8-business-truth.md), `witness truth-drafts`, page-load checks.
  - The evidence bundle and its verification.
  - The report.
  - Release gate reporting mode.
- **Keep, not featured:**
  - Safe exploration, the write guard (`src/write-guard.js`) and the classifier.
  - Personas, baselines and state model.
  - The authorization flow.
- **Defer for customers, keep in code:**
  - Process mining: `src/process-*.js`, the largest module family.
  - Deep behavioral: `deep-behavior*`, `counterfactual`, archaeology.
  - The Protection Engine add-on and the public proof feed.
  - Multi-persona collision analysis.
- **Remove:** nothing. One candidate for later: one of each pair of duplicate branches, once the inventory shows which is current.

## E. Technical and security risks to trustworthy results

1. **Success is detected with keywords.** `snapshotPage` in [src/exploration.js](../../src/exploration.js) labels a page "success" when it contains words like *saved*, *completed*, *welcome*, *updated*. Any contradiction that depends on that label could be a false positive or a miss. Check this before showing any result to a customer.

   > **Correction (2026-10-28, after code review; the original finding above is kept for audit history).** The statement above is wrong about how BUSINESS-TRUTH-001 works. The `snapshotPage` keyword label (`page.state`) does not feed business-truth verdicts. It feeds TRUTH-003 and the state model only. A business-truth contradiction comes from the contract's own `browser.successPattern` or `browser.mustContain`, compared against a read-only API response. The real false-contradiction risks were in how the API response was judged: authentication failures (401/403/407), redirects (a same-origin 302 read with `redirect:'manual'` returns status 0, `opaqueredirect`, confirmed in a local Chromium probe), 429/5xx responses, non-JSON or truncated bodies, `mustNotContain` text next to the claim, and checks without `when.pathPattern`. Status 0 with no assertions was also a false pass. These now produce INCONCLUSIVE with a recorded reason (`src/business-truth.js`, regression tests in `tests/business-truth.test.js`; uncommitted). A remaining authoring risk: `successPattern` is a case-insensitive regex, so `success` also matches "unsuccessful"; contracts should exclude negated wording with `mustNotContain`.
2. **The core workflows can't be exercised** (decision 2).
3. **Every result is stamped UNLICENSED-DEV** until a production key exists. That's fine for unpaid pilots; it blocks sales.
4. **Public websites can't be scanned**, so pilots must run on local or private staging, usually on the customer's machine.
5. **The write guard is partial.** GET requests with side effects, WebRTC and WebTransport are not blocked. Under Playwright, the app's background workers are refused, so apps that rely on them are scanned less completely.
6. **Contracts are written by hand,** which adds friction. Quash's low-adoption note suggests this is where users stop.
7. **Branch drift** risks duplicated fixes and a release candidate nobody can merge.

## F. Step-by-step plan (dependency order, zero budget)

1. **Freeze new feature work** outside direction A. Done by not starting it.
2. **Read-only branch inventory.** I can do this: which unmerged branches overlap this branch, and which hold work worth keeping.
3. **Check the success detection** against business-truth findings, using the existing fixtures (`fixtures/business-truth-app`). Confirm whether keyword-based success can create a false contradiction.

   > **Correction (2026-10-28; original step kept above).** Keyword-based page labels do not drive business-truth contradictions (see the correction under risk E1). The check was redirected to API-evidence handling, and the confirmed cases now return INCONCLUSIVE.
4. **Problem interviews** with about 10 people. Ask about past behavior, not opinions of WITNESS:
   - "When did a flow last say it succeeded when it hadn't?"
   - "How did you find out? What did it cost?"
   - "How do you check that today?"
   - "Who would pay to stop that?"
5. **Decide the action model** (decision 2) from what interviewees say they already do.
6. **3–5 authorized validations** on staging apps:
   - One critical screen or workflow each.
   - A reviewed contract.
   - Run twice, so the result is shown to repeat.
   - Customer review of every finding.
   - Read-only first, under written authorization, with no production data.
   - Run locally or on private staging, by the customer or with them.
7. **Measure:** time to first useful result, true and false findings, writes reaching the server (should be 0 outside the allowlist), and the customer's own rating.
8. **Only then:** rewrite positioning, revisit pricing, add the production key, and verify Lemon Squeezy, Resend and hosting.

**Decision rules (proposed goals, not statistical proof):**
- **Continue:** at least 4 of 10 interviewees describe a real incident of this kind in the last year with a cost, at least 3 agree to a pilot, and at least 2 pilots produce a result the customer calls new and useful.
- **Change direction:** the pain is real but they want it inside their existing tests. Then WITNESS becomes a plugin for their test suite.
- **Stop this hypothesis:** fewer than 2 of 10 report the pain, or no pilot produces a useful result.

**Before selling vs later:**
- **Needed before selling:** a validated use case, the production key, verified payments and email, a refund policy, and the privilege migration applied with a backup.
- **Can wait:** the add-on, deep behavioral features, process mining for customers, the Free-plan limits, and the brand.

## G. First milestone

**"First external contradiction check":** on at least 1 (target 3) authorized, non-owner staging app, WITNESS runs a reviewed contract on one critical workflow or state screen. It counts only if all of these hold:
- the evidence bundle verifies;
- a rerun gives the same verdict;
- 0 writes reach the server outside the allowlist;
- time from install to first result is under 2 hours;
- the customer reviews every finding and confirms at least one as useful (a real contradiction, or a verified "consistent" that replaces manual checking);
- no finding is a false contradiction.

## H. What Ahmed needs to do personally

1. **Find about 10 people to interview** from your network and communities: engineering or QA leads at teams with order, payment or booking flows. You make the introductions; I can draft the interview script and outreach message.
2. **Get written authorization** from 3–5 of them to test their staging app. Agree on scope and confirm that no production data is involved.
3. **Approve the narrowed focus** (direction A through the gate) and the positioning direction once interviews are in. That's a business choice only you can make.
4. **Decide pilot terms:** unpaid, run under development mode and stamped UNLICENSED-DEV. Don't sell until the milestone is met.
5. **Later, only if the milestone passes:**
   - supply the production Authority public key;
   - check the Lemon Squeezy and Resend dashboards and your hosting plan;
   - decide a refund policy.

## Sources (accessed 2026-10-28)

**Direction A**
- Quash backend validations (updated 2026-04-24; checked myself): https://quashbugs.com/blog/backend-validation-mobile-testing
- Quash pricing: https://quashbugs.com/pricing
- Checksum: https://checksum.ai/
- Mabl pricing: https://www.mabl.com/pricing
- Reflect pricing: https://smartbear.com/product/reflect/pricing/
- Tracetest: https://tracetest.io/

**Direction B**
- QA Wolf: https://www.qawolf.com/pricing
- Momentic (updated 2026-10-01): https://momentic.ai/pricing
- Autify: https://autify.com/pricing
- Functionize: https://www.functionize.com/pricing
- BugBug: https://bugbug.io/pricing/
- Playwright Test Agents: https://playwright.dev/docs/test-agents
- Browserbase: https://www.browserbase.com/pricing
- browser-use: https://browser-use.com/
- Replay: https://www.replay.io/
- Octomind shutdown, third-party reports: https://rywalker.com/research/ai-qa-agents (2026-06-11) and https://qodex.ai/blog/octomind-alternatives (2026-10-03)

**Direction C**
- Antithesis: https://www.antithesis.com/
- LogRocket: https://logrocket.com/pricing
- Sentry: https://sentry.io/pricing/
- Meticulous: https://www.meticulous.ai/

**Direction D**
- Chromatic: https://www.chromatic.com/pricing
- Percy: https://www.browserstack.com/pricing?product=percy
- Applitools: https://applitools.com/pricing/
- Checkly: https://www.checklyhq.com/pricing/
- Datadog: https://www.datadoghq.com/pricing/list/
- Signadot: https://www.signadot.com/pricing
- Keploy: https://keploy.io/

**Buyer and pain**
- Stack Overflow 2025 Developer Survey: https://stackoverflow.blog/2025/08/01/diving-into-the-results-of-the-2025-developer-survey/
- Flaky-test survey of developers and testers: https://arxiv.org/pdf/2203.00483.pdf
- PractiTest State of Testing 2026 (vendor-sponsored): https://natlawreview.com/press-releases/state-testing-2026-senior-testers-face-20k-specialist-penalty-prioritizing
- No source quantified "UI says success but the backend failed" incidents. That pain is unmeasured.

Apart from the Quash page, competitor details come from a research pass over vendor pages, not from trials of the products.
