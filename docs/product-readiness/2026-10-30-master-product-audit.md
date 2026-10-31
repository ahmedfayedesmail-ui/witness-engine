# WITNESS master product audit

2026-10-30.

- Repository: `D:\witness-workspace\phase-e-integration-review-20261023`.
- Branch: `feature/phase-e-process-mining`.
- Audited at `9f991b8`; fixes in `22c5959`, `989e6c2` and `fd178f2`.

Companion files:
- [2026-10-30-feature-evidence-matrix.csv](2026-10-30-feature-evidence-matrix.csv): 43 capabilities (F01 to F43). Each row gives the evidence, the maturity and a recommendation.
- [2026-10-30-commercial-packaging.md](2026-10-30-commercial-packaging.md): what each plan must deliver, the pricing and readiness decisions, and the owner decisions.
- [2026-10-31-closure-register.md](2026-10-31-closure-register.md) (2026-10-31): the integrations, the owner actions in order, and the closure register. Where it disagrees with this audit, it is current.

This audit builds on earlier records and does not repeat them:
- In `D:\witness-workspace\e2e-validation-20261023\`:
  - `MASTER_EXECUTION_STATUS.md`;
  - `PRODUCT_PLAN_MATRIX.md`;
  - `COMMERCIAL_READINESS_GAP_REGISTER.md`;
  - `PROTECTION_ENGINE_DECISION.md`;
  - `DEEP_BEHAVIOR_CAPABILITY_MATRIX.md`;
  - `PROCESS_MINING_ACCEPTANCE_MATRIX.md`.
- The pilot package, in `D:\witness-workspace\pilot-launch-20261029\`.

This audit changed nothing in:
- production;
- Lemon Squeezy;
- the billing configuration;
- prices;
- the website;
- the trust roots.

No CI run was triggered and no lab application was started.

## 1. Summary

One workflow works end to end on an application WITNESS did not write: the claim check.
- WITNESS loads an authorized page under a network write guard.
- It compares a value the page shows with the application's state.
- It records each declared claim as CONSISTENT, CONTRADICTION or NOT DECIDED in a hash-chained, signed evidence bundle.
- A contradiction can be replayed.

The check was run on OWASP Juice Shop v20.2.0 in an isolated lab on 2026-10-29 and 2026-10-30. The faults were planted, so the runs show detection of a known fault, not discovery of an unknown one.

Nothing can be bought or delivered today:
- The built-in production licence key set is empty (SEC-01). No licence verifies outside development mode, and every output is stamped `UNLICENSED-DEV`.
- No checkout path exists. Only tests have exercised the Lemon Squeezy integration, and its webhook refuses test-mode events, so no safe end-to-end rehearsal is possible yet. Since 2026-10-31 the owner console creates the checkout link and a test-mode rehearsal exists; neither has run against Lemon Squeezy (closure register).
- The published npm package (0.9.1) predates the claims report, replay and this audit's fixes.

The plans do not match the evidence:
- Free and Pro run the same claim check.
- Pro's listed extras are fixture-level engines whose inputs no command produces.
- Enterprise Shield's extras are shown only on fixtures or in unit tests. Its strict gate (on the Juice Shop results it was seen only to pass) signed a decision over a `result.json` it did not verify; since `989e6c2` it verifies the bundle first, and since `fd178f2` its decision names that bundle.
- The Protection Engine signs ALLOW or BLOCK and enforces nothing. Before this audit it signed ALLOW_RELEASE over a `result.json` from which a contradiction had been deleted.

Commit `22c5959`:
- binds `result.json` to the signed manifest;
- fixes the default Free and Pro scan, which exited 13;
- corrects the upgrade notices;
- adds a CI exit code for claim verdicts.

The full suite with the fixes ran 958 tests: 950 pass, 1 skip and 7 fail. The 7 are the same environment-only failures as before.

Commit `989e6c2` makes the strict gate verify the bundle and its `result.json` before it decides (S2), and tests the blocked-run path's `resultSha256` (R15). The full suite then ran 960 tests: 952 pass, 1 skip and 7 fail, the same 7.

Commit `fd178f2` makes the signed release decision name the bundle it was made over, by its `evidenceSha256` and `resultSha256` (part of R13). The full suite then ran 962 tests: 954 pass, 1 skip and 7 fail, the same 7. Six more tests would have failed from 2026-10-31, when their fixed-date test licences expire; `86e6da5` issues those licences from the real clock. Five other tests still fail from 2026-11-01 (section 7).

Decisions (prices and details in the packaging document, section 6):

| Offering | Decision |
|---|---|
| Pro | READY AFTER SPECIFIC FIXES |
| Enterprise Shield | NOT READY |
| Protection Engine | NOT READY |
| Free | READY AFTER SPECIFIC FIXES |

On 2026-10-31 the closure register (section 1) sets: Free and Pro READY AFTER SPECIFIC OWNER ACTIONS; Enterprise Shield and the Protection Engine DEFERRED / NOT PART OF THE INITIAL OFFERING.

## 2. Repository and environment

- HEAD at the start was `9f991b87fb914d574eeff7f38cca853cae38d260`. The tree was clean apart from two intentional untracked files (`docs/audits/` and `package-lock.json`), which this audit left alone.
- This audit adds two local commits: `22c5959` and the one that adds this directory. Nothing was pushed.
- `package.json` says 0.9.1. The npm registry has 0.9.0 and 0.9.1, both published on 2026-09-30, so the next release needs a new version number.
- Environment: Windows 10, Node 24, Git Bash, Playwright Chromium.
- The Juice Shop lab was down (Docker engine unreachable, port 3100 closed) and was not restarted.

## 3. What the product contains

Import graph at `9f991b8`, from `bin/witness.js` and the billing webhook:
- 128 modules, 106 of them under `src/` (22,265 lines).
- Reachability:
  - 107 are reachable from the CLI;
  - 11 are reachable only from the billing webhook;
  - 10 are reachable from neither:
    - `services/billing/adapter.js` and `services/billing/stripe-adapter.js`;
    - `services/target-grant-authority/http-handler.js` and `service.js`;
    - `src/historical-replay-executor.js`, `historical-replay-pipeline.js` and `historical-replay-window.js`;
    - `src/process-csv-mapping-benchmark.js` (used by scripts only);
    - `src/provider-webhook-defense.js`;
    - `src/replay.js`.
- These have no direct test:
  - `api/webhooks/lemonsqueezy.js`;
  - `services/billing/boundaries.js`;
  - `src/discovery.js`;
  - `src/personas.js`;
  - `src/sentinel.js`.
- Test files: 155 at `9f991b8` (29 spawn the CLI), 158 after this audit.

The CLI has 24 top-level commands: archaeology, auth, billing, capabilities, claims, collisions, contracts, deep, doctor, gate, license, onboarding, personas, process, proof, protect, replay, scan, serve, setup, target, truth-drafts, value, verify.

Licence gates:

| Command | Needs |
|---|---|
| `scan`, `replay` | full-scan and the plan's deep features. More than one persona adds multi-persona-collision; a cross-origin check adds cross-origin-observation (`requiredFeaturesForScan`, `src/entitlements.js`) |
| `deep`, `archaeology` | `authorizeDeepCapability` |
| `truth-drafts generate` | auto-generation |
| `collisions analyze` | multi-persona-collision |
| `serve` | evidence-dashboard |
| `gate --strict`, `scan --strict` | strict-release-gate |
| `protect` | Enterprise Shield, the protection-engine add-on (`authorizeAddOn`) and strict-release-gate |
| `verify`, `claims report`, `target authorize-local`, `proof decision-verify` | Ran without a licence in this audit |
| `process`, `proof workflow` | Not gated |

Implemented and easy to miss:
- capability preflight (F30);
- truth-contract drafting (F29);
- the declared-only GET policy (F03);
- a process-mining suite: 20 `src/process-*.js` modules and 31 test files (F26);
- the proof programme (F35);
- two unreachable services: a Stripe adapter (F13) and a Target-grant Authority service (F37).

Maturity, by the first level in each row's maturity cell:

| Level | Rows |
|---|---|
| L4, real-application verified | F01, F03, F04, F05, F06, F07, F19 |
| L3 | F08, F09, F14, F15, F18, F26, F40 |
| L2 | F02, F10, F11, F12, F16, F17, F20, F21, F22, F24, F27, F28, F29, F30, F31, F32, F33, F34, F35, F36 |
| L1 | F13, F23, F25, F37, F38, F39, F41 |
| L0 | F42, F43 |
| L5 | None: nothing has been sold |

Classification:

| Class | Rows |
|---|---|
| KEEP AND FINISH (20) | F01, F03 to F12, F18, F19, F21, F29, F30, F36, F40 to F42 |
| KEEP BUT DEFER (9) | F02, F17, F22, F26, F27, F31 to F33, F37 |
| COMBINE (5) | F14 to F16, F28, F34 |
| RESEARCH BEFORE INVESTING FURTHER (2) | F20, F43 |
| DO NOT SELL OR CLAIM YET (7) | F13, F23 to F25, F35, F38, F39 |

## 4. Capability assessment

The table answers three questions separately: is it built, what is shown, and is it worth paying for today. The matrix has the detail per row.

| Capability | Engineering: built and connected | Evidence: what is shown | Product: worth paying for today |
|---|---|---|---|
| Claim check (F01, F03, F04) | Yes, `scan --truth` | L4: Juice Shop lab (planted faults) and this audit's fixture | Yes, for revenue- or entitlement-critical displays. It is the product |
| Claims report and `--fail-on` (F05) | Yes; not licence-gated | L4 for the report (Juice Shop bundles); L3 for the exit code (fixture) | Yes: the artifact a customer reads, and the CI gate |
| Replay (F06) | Yes | L4 | Yes |
| Evidence bundles and verification (F07) | Yes; `result.json` bound since `22c5959` | L4: tamper cases refused; Juice Shop bundles verify | Yes, for audit. Signed with the operator's own key |
| Signed-in personas (F19) | Yes, with a manual sign-in | L4 (lab) | Yes |
| Automatic persona selection (F18) | Fixed in `22c5959` | L3 | Only one persona on Free and Pro |
| Target authorization (F08) | Local grants only | L3 | A gap: public staging hosts cannot be authorized |
| Licensing and entitlements (F09, F10) | Yes | L3 in development mode; L0 in production | A blocker: no licence verifies outside development mode |
| Payment to licence (F11, F12) | Webhook path only | L2: constructed events | A blocker: there is nothing to buy |
| Release gate and signed decision (F14) | Yes | L3 (fixture) | Not until it verifies its input |
| Protection Engine (F15, F16) | Yes | L3 (fixture) | Not as a separate product (section 9) |
| Independent source, cross-origin (F21) | PostgREST adapter only | L2 | The reason an Enterprise tier could exist; not there yet |
| Collisions and dashboard (F20, F22) | Yes | L2; 2 dashboard tests fail here | Unproven |
| Deep case, archaeology, historical replay (F23 to F25) | Engines tested; the executor is unreachable and the inputs cannot be produced | L1 as a customer workflow | No, yet the website lists them |
| Process mining (F26) | Engine complete, product partial, not gated | L3 | Not for the first customer; frozen |
| Drafting and preflight (F29, F30) | Yes | L2 | As onboarding aids |

## 5. Workflows executed

Setup:
- An isolated `WITNESS_HOME`, with `WITNESS_UNLICENSED_DEV=1` for licensed runs.
- Throwaway development licences: Free, Pro, Enterprise Shield, and Enterprise Shield with the Protection Engine add-on.
- Audit evidence and decision key pairs.
- The target: a fixture server written for this audit, on 127.0.0.1:9611, with a throwaway git repository (head `4b144685c91c`). Its modes:
  - consistent: the page shows balance 120 and `/api/account` stores 120;
  - fault: the page shows 125 and the API stores 120;
  - both-wrong: the page and the API both say 999, while `/internal/ledger` holds 120.
- The truth contract has three claims:
  - balance-shown-is-stored;
  - plan-shown-is-stored;
  - credit-limit-shown-is-stored, which the page never shows.
- The declared read is GET `/api/account`. Scans used `--get-policy declared-only` and `--max-pages 1`.
- Scripts, logs and raw outputs are in `D:\tmp\witness-master-audit-20261030\` (`postfix-w4.sh`, `postfix-w4.log`, `NOTES.md`).

### A. Offline checks of the Juice Shop bundles (A5 rehearsal, 2026-10-30)

| Check | Before `22c5959` | After |
|---|---|---|
| `witness verify` on catalog-scan, wallet-scan and catalog-replay | Exit 0, valid and authenticated | Exit 0, valid and authenticated; resultDigestValid null (the manifests predate the digest) |
| `claims report` regenerated and compared with the recorded report | 0 diff lines | 0 diff lines (catalog) |
| `evidence.jsonl` edited (severity high to low) | `verify` exit 11 (hash mismatch); `claims report` exit 11 | Not repeated |
| `result.json` edited (contradiction removed) | `verify` exit 0, valid and authenticated: the gap | Not repeated. These manifests name no digest, so an edit is still not detectable (inferred from resultDigestValid null) |

### B. Plan gating and licence trust

Before `22c5959`:
- Default scans:
  - Pro: exit 13 with "Collision detection is exclusive to the Enterprise Shield plan";
  - Free: the same;
  - Enterprise Shield: passed the licence check and stopped at target authorization (exit 2).
- Other scans:
  - Pro with `--personas guest`: passed the licence check and stopped at the loopback refusal (exit 2);
  - a Free `deep case`, and a Pro scan with a cross-origin check: exit 13 with the same wrong notice.
- Without development mode:
  - `license verify` exited 13, `LICENSE_KEY_NOT_TRUSTED`;
  - `doctor` reported productionLicenseKeys 0, productionVerification unconfirmed and publicSiteGrants unavailable.
- The gate on the Juice Shop results:
  - reporting mode, catalog: status FAIL, exit 0;
  - strict, wallet, Enterprise licence: PASS, exit 0 (refused since `989e6c2`, see F);
  - strict with a Pro licence: exit 13 (exit 2 since `989e6c2`, see F).

After `22c5959`:
- A Pro default scan runs guest (exit 0) and prints: "--personas auto proposed guest, mobile, rtl; this plan runs one persona without multi-persona collision analysis, so only "guest" runs."
- A Free default scan runs guest (exit 10 on the fault fixture; see H).
- `tests/persona-plan-fit.test.js`: Pro with `--personas guest,customer` exits 13 with the collision notice. Enterprise keeps every persona that auto proposes.
- `tests/entitlement-notice.test.js`: a refusal names the missing feature and the plans that include it.

### C. Claim check on the fixture

Scans used the Enterprise Shield + Protection Engine development licence and `--personas guest`, and were signed, unless the table says otherwise.

| Run | Exit | balance | plan | credit-limit | Finding |
|---|---|---|---|---|---|
| consistent | 0 | CONSISTENT | CONSISTENT | INCONCLUSIVE (`browser_claim_not_observed`) | None |
| pro-default (Pro, auto personas) | 0 | CONSISTENT | CONSISTENT | INCONCLUSIVE | None; `personaSelection` recorded |
| fault | 10 | CONTRADICTION | CONSISTENT | INCONCLUSIVE | BUSINESS-TRUTH-001, high, confirmed |
| both-wrong (Pro, guest) | 0 | CONSISTENT | CONSISTENT | INCONCLUSIVE | None |

Claims reports:

| Run | `--fail-on` | Exit | Summary line |
|---|---|---|---|
| fault | contradiction | 10 | "3 claim check(s): 1 contradiction(s), 1 consistent, 1 not decided." |
| consistent | contradiction | 0 | |
| consistent | not-decided | 21 | |
| both-wrong | contradiction | 0 | |

The both-wrong run shows the limit of checking a page against the application's own read. The page and `/api/account` both said 999. The audit's own read of `/internal/ledger` returned `{"balance":120}`. WITNESS reported CONSISTENT, because CONSISTENT means the page agrees with the declared state source, not that the value is right.

Write guard:
- Every scan blocked the page's POST beacon (blockedWrites 1).
- The fixture's request logs hold only GETs:
  - consistent: 24 (robots.txt 3, sitemap.xml 3, / 3, /api/account 15);
  - fault: 21;
  - both-wrong: 9, including the audit's ledger read.
- No write reached the fixture.

### D. Replay

- The fault finding replayed against the fault server: exit 0, reproduced (`same-assertions-failed`). The balance assertion failed again (state 120).
- Against the consistent server: exit 20, not reproduced (`state-agrees`). The balance assertion held (state 120).
- From a bundle whose `result.json` was edited: exit 11, `REPLAY_BUNDLE_INVALID`, "manifest resultSha256 mismatch".

### E. Tamper resistance

The fault run's `result.json` was edited:
- BUSINESS-TRUTH-001 was removed;
- the counts were zeroed;
- the contradiction verdict was set to CONSISTENT.

A second copy also had its manifest's `resultSha256` re-pointed at the edited file.

| Reader | Edited `result.json` | Edited, manifest re-pointed |
|---|---|---|
| `witness verify` | Exit 11, manifest resultSha256 mismatch | Exit 11, publisher-signature-invalid |
| `witness protect` | Exit 2, not publisher-authenticated (resultSha256 mismatch) | Exit 2, not publisher-authenticated (publisher-signature-invalid) |
| `witness claims report` | Exit 11, `REPORT_BUNDLE_INVALID` | Not run |
| `witness replay` | Exit 11, `REPLAY_BUNDLE_INVALID` | Not run |
| `witness gate --result --strict` | At `22c5959`: exit 0, PASS, ALLOW. Since `989e6c2`: exit 2, not publisher-authenticated (resultSha256 mismatch), no decision | Since `989e6c2`: exit 2, not publisher-authenticated (publisher-signature-invalid), no decision |
| `witness gate --bundle --strict` (since `989e6c2`) | Exit 2, resultSha256 mismatch, no decision | Exit 2, publisher-signature-invalid, no decision |

Before `22c5959`, a similar edit on the fixture (BUSINESS-TRUTH-001 removed from `result.json`) went through every check:
- `verify` passed the edited bundle (exit 0, valid and authenticated);
- `protect` signed ALLOW_RELEASE over it (exit 0);
- `gate --strict` allowed it (exit 0).

At `22c5959`, `witness gate --result` still read the file it was given without verifying a bundle, so a strict decision attested an edited result and its signed decision proof verified (`proof decision-verify` exit 0). This is S2. Since `989e6c2`, `gate --strict` and `gate --bundle` read `result.json` only from a publisher-authenticated bundle whose signed manifest names its digest: both edited copies are refused, through `--bundle` and through `--result`, and no decision is written.

### F. Protection Engine and strict gate on the fixture

After `22c5959`:

| Input | Command | Exit | Result |
|---|---|---|---|
| consistent | `protect` | 0 | ALLOW_RELEASE; gate PASS, workflow PASS; decision verified |
| fault | `protect` | 10 | BLOCK_RELEASE; gate FAIL, workflow PASS |
| edited or re-pointed | `protect` | 2 | Refused (see E) |
| fault | `gate --strict` | 10 | FAIL, BLOCK |

Seen before `22c5959` (not re-run after it):

| Case | Result |
|---|---|
| Pro licence | Exit 13, `LICENSE_ADDON_PLAN_INVALID` |
| Enterprise Shield without the add-on | Exit 13, `LICENSE_ADDON_NOT_ENTITLED` |
| No development mode | Exit 13, `LICENSE_KEY_NOT_TRUSTED` |
| A decision proof edited from BLOCK to ALLOW, or verified with another key | Signature invalid |
| The Juice Shop bundles | Exit 2, "Protection Engine source runId and repositoryHead are required" |

After `989e6c2`, `gate --bundle --strict`:

| Input | Licence | Exit | Result |
|---|---|---|---|
| consistent | Enterprise Shield, decision key | 0 | PASS, ALLOW; the signed decision verifies (`proof decision-verify` exit 0) |
| fault | Enterprise Shield, decision key | 10 | FAIL, BLOCK; the signed decision verifies |
| edited or re-pointed | Enterprise Shield, decision key | 2 | Refused (see E); no decision written |
| consistent | Pro | 13 | `LICENSE_FEATURE_NOT_ENTITLED` |
| Juice Shop catalog-scan | Pro | 2 | Refused: the manifest predates `resultSha256` ("does not bind result.json") |
| Juice Shop wallet-scan | Enterprise Shield | 2 | Refused, the same |

After `fd178f2`, the consistent (exit 0, PASS) and fault (exit 10, BLOCK) decisions name the bundle's `evidenceSha256` and `resultSha256`. Both equal the manifest's values and the SHA-256 of the bundle's `evidence.jsonl` and `result.json`, and both decisions verify. The `989e6c2` decisions, which name no digests, still verify. A copy re-pointed at the fault bundle's `resultSha256` fails verification (exit 11, `publisher-signature-invalid`), and so does a copy that names only one digest (exit 11, `schema-invalid`).

### G. The CI example's commands

The commands of `examples/github-actions-witness.yml` were run locally, in a copy of the fixture repository:
- with a Pro development licence;
- with `--license-public-key` and `--repo-url` added;
- producing unsigned bundles.

| Server | `authorize-local` | `scan` | `claims report --fail-on contradiction` |
|---|---|---|---|
| consistent | 0 | 0 | 0 ("0 contradiction(s), 2 consistent, 1 not decided") |
| fault | 0 | 10 | 10 ("1 contradiction(s), 1 consistent, 1 not decided") |

`verify` on the unsigned fault bundle reported it valid, not authenticated, with resultDigestValid true. The workflow file itself has not been run in GitHub Actions.

### H. Free licence on the fault fixture

- The scan exited 10. The auto personas were reduced to guest, and BUSINESS-TRUTH-001 was confirmed.
- `claims report --fail-on contradiction` exited 10.
- The bundle's `license.verified` entry: plan free, features full-scan and auto-generation, trust `UNLICENSED-DEV`.
- Only GETs reached the fixture.

The claim check is therefore not a Pro feature today.

### What A to H show, and what they do not

They show four things:
- WITNESS separates CONSISTENT, CONTRADICTION and NOT DECIDED on known targets;
- it ties them to signed evidence;
- it refuses tampered evidence;
- its CI exit codes follow the verdicts.

They do not show:
- that WITNESS finds a defect nobody planted;
- its false-contradiction rate on real pages;
- its behaviour on a customer's application or a public host.

### Evidence independence

- The fixture's verdicts were checked against values fixed when the fixture was written (fault: page 125, state 120), not against WITNESS output.
- The Juice Shop fault was planted (0.49 shown, 1.99 stored), so its expected verdict was known in advance. An earlier rescan cross-checked the state against a copy of the application's SQLite database. That result is recorded and was not repeated.
- On Free and Pro, the state WITNESS compares with is a read on the application's own origin. That read depends on the application it checks, which is why the both-wrong run is CONSISTENT. Only Enterprise's cross-origin path reads a separate system, and so far only on fixtures.
- NOT DECIDED is reported as its own verdict and is never counted as CONSISTENT. `--fail-on contradiction` passes a run whose claims were not decided; `--fail-on not-decided` fails it (exit 21).

## 6. Tests executed

| Run | Result |
|---|---|
| Full suite at `9f991b8` (08:31:10Z to 08:33:19Z) | 947 tests: 939 pass, 7 fail, 1 skip |
| Focused runs during the fixes | 42/42, 16/16, 32/32 |
| Full suite after the fixes (10:20:11Z to 10:22:14Z) | 958 tests: 950 pass, 7 fail, 1 skip; the 11 new tests pass |
| Full suite at `989e6c2` | 960 tests: 952 pass, 7 fail, 1 skip |
| Focused run at `fd178f2` (8 files) | 43/43 |
| Full suite at `fd178f2` (14:03:00Z to 14:06:15Z) | 962 tests: 954 pass, 7 fail, 1 skip |
| Full suite at `fd178f2`, clock moved to 2026-10-31T01:00Z (14:11:41Z to 14:15:00Z) | 962 tests: 948 pass, 13 fail, 1 skip: the same 7, and 6 whose test licence has expired (`LICENSE_EXPIRED`, section 7) |
| The three files `86e6da5` changes, at the real clock | 21/21 |
| Those three and the 10 other test files containing a fixed `2026-10-01T00:00:00`, at `86e6da5`, clock moved to 2027-10-31T01:00Z | 97 tests: 92 pass, 5 fail, the 5 that fail from 2026-11-01; none in the three files (section 7) |
| Full suite at `86e6da5`, clock moved to 2026-10-31T01:00Z (14:47:21Z to 14:50:44Z) | 962 tests: 954 pass, 7 fail, 1 skip: the same 7 |
| Full suite at `86e6da5`, clock moved to 2026-11-01T01:00Z (14:50:44Z to 14:54:00Z) | 962 tests: 949 pass, 12 fail, 1 skip: the same 7, and 5 in `tests/license.test.js` and `tests/owner-auth-manual-override.test.js` (section 7) |
| Full suite at `e2034b3` (2026-10-31, 06:42:59Z to 06:45:23Z) | 1020 tests: 1012 pass, 7 fail, 1 skip: the same 7 |
| The same, clock moved to 2026-11-01T01:00Z, 2026-12-05T01:00Z, 2027-06-01T00:00Z and 2028-01-01T00:00Z | Each 1020 tests: 1012 pass, 7 fail, 1 skip: the same 7 (closure register, section 5) |

The moved-clock runs shift `Date` in the test runner, in each test file and in the CLI processes the tests start (`gate-check/run-suite-at.mjs` and `gate-check/fake-clock.mjs` in the raw outputs). In the first run each process moved its clock from its own start; the later runs compute one offset when they start, so every process agrees on the time.

The 7 failures are the same in every full run:
- 2 dashboard tests fail with `LICENSE_REPO_BINDING_UNAVAILABLE`, because this checkout's origin is a `file://` URL;
- 5 symlink-rejection tests fail with EPERM, because this Windows account cannot create symlinks (PLAT-01).

Both were recorded as environment-only before this audit.

Not run:
- the PostgreSQL integration tests (`tests/postgres-*.integration.mjs`): they are outside `npm test`'s file patterns and need PostgreSQL;
- any CI run;
- the GitHub Actions workflow.

## 7. Known failures and open questions

- `witness gate --result` in reporting mode and `witness value proof` read `result.json` without verifying a bundle. The strict gate verifies its input since `989e6c2` (S2), and its signed decision names the bundle's digests since `fd178f2`. `proof decision-verify` checks the decision's signature, not that a bundle you hold is the one it names. The Protection Engine's proof names only the run id and repository head.
- `proof publish`, `proof workflow` and `proof repeatability` require an authenticated bundle, but still accept a manifest without `resultSha256`.
- The blocked-run path, which also writes `resultSha256`, had no test; `989e6c2` adds one (R15, done).
- EXP-01: an `--explore` crash or timeout on 2026-10-23 was never root-caused.
- Free's declared limits (1 repository, 1 scan, 1 draft) are not enforced. `repositoryVisibility` is never passed to `assertCommercialPolicy`, so the public-repository rule never fires (COM-02, R16).
- Licence expiry was not tested in this audit. The moved-clock runs in section 6 found tests that sign licences with fixed dates and check them against the real clock:
  - `tests/release-enforcement.test.js`, `tests/cli-commercial-contract.test.js` and `tests/deep-behavior-case.test.js` signed their test licences for 30 days from a fixed 2026-10-01, so from 2026-10-31T00:00Z, plus the 30-second clock skew, six tests would fail with `LICENSE_EXPIRED`. Fixed in `86e6da5`: the licences are issued at the current time.
  - Not fixed: `tests/license.test.js` signs a licence that expires on 2026-11-01 (three tests fail with `LICENSE_EXPIRED`), and two tests in `tests/owner-auth-manual-override.test.js` ask a `LicenseAuthority` on the real clock for a 2026-11-01 expiry, which the authority refuses once it is earlier than the issue time (`LICENSE_EXPIRY_INVALID`). From 2026-11-01 a full run shows 12 failures, not 7. Fixed in `22ac2a6` (2026-10-30), with five more of the same kind found at later clocks; at `e2034b3` the full suite shows the same 7 through 2028-01-01.
  - The full suite was run with the clock at 2026-10-31T01:00Z and 2026-11-01T01:00Z, and the files with a fixed 2026-10-01 date also at 2027-10-31T01:00Z. Later dates were not checked for the other files.
- Lemon Squeezy: the adapter requires the webhook's customer id to equal the Authority licence's `customerId`. The documentation read does not say whether a checkout can be bound to a pre-created customer, so how a first purchase passes this check is open. R5 settles it. Answered in `eaa6347` (2026-10-31): the first authenticated event binds Lemon's customer and subscription to the activation, and every later event must carry the same pair.
- The setup-fee statement in `docs/protection-engine-addon.md` was not checked against Lemon Squeezy's documentation.
- The deployed website was not compared with `site/index.html`. On 2026-10-31 witness-engine.com (`Server: Vercel`, `Last-Modified` 2026-10-29) still served the old page: the Protection Engine Add-on and a $2,498 total.
- The Juice Shop lab is down, so nothing was re-run on a real application.

## 8. Security findings

| # | Finding | Status |
|---|---|---|
| S1 | `result.json` sat outside the hash chain, so an edited file could feed `protect` | Fixed in `22c5959` for new bundles; older manifests stay unbound |
| S2 | `gate --strict --result` signed a decision over a file it did not verify | Fixed in `989e6c2`: the strict gate verifies the bundle and its `result.json` first. Since `fd178f2` the signed decision names the bundle's digests |
| S3 | The production licence key sets are empty | Open (SEC-01, R1) |
| S4 | The write guard is partial: under the default GET policy, a GET that changes state without saying so in its URL is sent | Documented; use `--get-policy declared-only` for customer runs |
| S5 | `witness auth` storage-state files are session credentials | Handle them as secrets. Scans and replays record persona names, never the session file |
| S6 | Bundle and decision signatures use the operator's own keys | Not a third-party attestation; say so to customers |
| S7 | Refunds and chargebacks do not revoke a licence | Open (R6) |
| S8 | Least-privilege migration 003 is recorded as not applied in production; the webhook handler has no direct test | Migration: open (R8). Handler tests: done in `e558a9d` (R7) |
| S9 | Symlink rejection is unverified on Windows | Open (PLAT-01) |
| S10 | `witness serve` hosts the owner licence-issuance endpoint (`/api/owner/issue`) in the same server as the dashboard | Review before the dashboard is sold. The owner uses `witness-auth console` (`ccc54bd`); the `witness serve` panel cannot run in production |

## 9. Protection Engine

What `witness protect` does (`bin/witness.js`, `src/protection-engine.js`):

1. It reads the bundle and verifies the hash chain, `resultSha256` (required since `22c5959`) and the publisher signature.
2. It checks the licence: Enterprise Shield, the protection-engine add-on (`authorizeAddOn`, `src/entitlements.js:168`) and strict-release-gate.
3. It runs the strict release gate over the bound `result.json`.
4. It builds a critical-workflow proof (`evaluateCriticalWorkflowRun`, `src/regression-memory.js:399`). Each step in the customer's workflow file is matched against the scan by persona, route, state, action and destination. A step that was not reached is NOT_OBSERVED, which makes the workflow REVIEW.
5. It decides ALLOW_RELEASE only when both the gate and the workflow PASS; otherwise the decision is BLOCK_RELEASE.
6. It signs the decision with the operator's decision key, binding the run id and the repository head. It writes the decision, then verifies it with `--decision-public-key`.
7. It exits 0 on ALLOW_RELEASE, 10 on BLOCK_RELEASE and 2 on an error or refusal.

Inputs:
- a signed scan bundle of a git working copy;
- a workflow file;
- an Enterprise Shield licence with the add-on;
- the evidence public key;
- a decision key pair.

What the $999 buys today: an entitlement for that command. It cannot be bought, because there is no checkout. Its licence cannot verify in production (SEC-01).

What it adds beyond Enterprise Shield: it combines two checks Enterprise already has into one signed decision. It adds:
- no detection;
- no enforcement: a pipeline has to act on the exit code;
- no CLI command to verify the decision. `verifyProtectionEngineProof` (`src/protection-engine.js:125`) is a library function only.

A workflow step behind a blocked write cannot reach its expected state, so a flow that depends on a real order or payment cannot be verified.

A defect was found and fixed. The decision was computed from `result.json`, which is outside the hash chain. Before `22c5959`, editing `result.json` to remove its contradiction produced a signed ALLOW_RELEASE (exit 0).

Conclusion: the $999 one-time price is not currently defensible. Fold the Protection Engine into Enterprise Shield as the authenticated release decision (R13). This is option B in `PROTECTION_ENGINE_DECISION.md`. A separate product needs a release-enforcement runtime (F43), sold on a term licence.

## 10. Pro

`src/commercial-config.js` gives Pro six features: full-scan, auto-generation, behavioral-causality, behavioral-archaeology, counterfactual-basic and impossible-state-basic. Free has the first two.
- The other four are deep features (F23, F24), and no command produces their inputs.
- The website also lists "Behavioral Archaeology + historical replay", but the historical replay executor is unreachable (F25).
- "Any repository visibility" is not a difference either: Free's public-repository rule never fires (COM-02).

So no proven capability separates Pro from Free. A Pro customer also cannot:
- buy it;
- verify the licence in production;
- install a release with the claims report.

What would justify paying for Pro is claim checks in CI. On each pull request or release candidate, a job:
- starts the application;
- checks the declared revenue- and entitlement-critical claims against its state, including signed-in ones;
- fails on a contradiction;
- keeps a signed bundle;
- replays a finding to confirm a fix.

The commands work (audit G, F40). What is missing is R1 to R10 and the boundary between Free and Pro. The packaging document (section 3) defines Pro in full.

## 11. Enterprise Shield

| Differentiator | State | Worth paying for today |
|---|---|---|
| Cross-origin observation (F21) | PostgREST adapter only; fixtures; Velora could not be observed | Not yet. It is the strongest reason for the tier |
| Strict release gate (F14) | Works on fixtures (blocking shown there only); verifies its input since `989e6c2`, and its decision names the bundle it decided on since `fd178f2` | Not yet: Warn mode and audited exceptions are missing (R13) |
| Multi-persona collision (F20) | Fixture tests only | No |
| Evidence dashboard (F22) | Unit tests, 2 of which fail here; hosts the owner licence issuance | No |
| Full deep features (F23 to F25) | Inputs not producible; executor unreachable | No |
| Several personas per scan (F18) | Works | Only with role-specific claims (R14). A Pro customer can run one scan per persona |

Conclusion: $1,499 is not currently defensible. Nothing in the tier is L4. It needs R12 to R14.

## 12. Lemon Squeezy, stage by stage

| Stage | State |
|---|---|
| Checkout implemented | Partly. `prepareActivation` (`services/billing/fulfillment.js`) creates a pending Authority licence and the checkout custom data, but only tests call it. The website has no checkout link |
| Checkout verified in test mode | No: the adapter refuses `test_mode` events |
| Live checkout configured | Unverified. The owner reported store approval on 2026-10-24; this audit had no dashboard access |
| Payment creates the entitlement | In tests only: a constructed, signed `subscription_payment_success` creates and delivers an Authority licence |
| Licence validation enforced | Yes, against the production trust roots. They are empty, so no paid licence can verify |
| Expiry, cancellation and refunds | `subscription_cancelled` is handled. Refund, expiry, payment-failed and paused events are refused (400) and change nothing |
| Entitlements enforced | Yes, per feature: exit 13 with a notice naming the feature |
| Tested safely | Unit and adapter tests with constructed events; no rehearsal through the real handler |

Lemon Squeezy's documentation (read 2026-10-30): custom data set at checkout (`checkout_data.custom`) comes back in `meta.custom_data` for orders, subscriptions and licence keys.

The smallest path to a first genuine licence sale is R1 to R8 and R10 (section 15).

Since 2026-10-31, verified in tests only:
- the owner console creates the checkout (`43f6ed0`);
- a test-mode rehearsal exists (`20608c2`);
- a first purchase binds Lemon's customer and subscription (`eaa6347`);
- the handler has direct tests (`e558a9d`);
- a failed licence email can be retried from the console (`e2034b3`).

The path to a sale is now the owner actions in the closure register, section 2.

## 13. Recommended structure

One product, WITNESS Claim Check:
- Free: local evaluation.
- Pro: claim checks in CI, with signed-in personas and signed evidence.
- Enterprise Shield: checks against an independent system of record, and an authenticated release decision with the Protection Engine folded in.

The founder-operated pilot is a service and is invoiced as one. The decisions and prices are in the packaging document.

## 14. Changes made in this audit (`22c5959`)

| Change | Why | Verified by |
|---|---|---|
| `result.json` is written before the manifest is finalized, and its SHA-256 is recorded as `manifest.resultSha256` under the publisher signature. `verify` reports `resultDigestValid`. `protect` refuses an unbound or mismatched `result.json`; `claims report` and `replay` refuse a mismatched one | `protect` signed ALLOW_RELEASE over an edited `result.json` | `tests/result-binding.test.js`; audit E and F |
| `--personas auto` runs one persona on plans without multi-persona-collision. An explicit list is never reduced | Every default Free and Pro scan exited 13 (COM-01) | `tests/persona-plan-fit.test.js`; audit B, C and H |
| Entitlement notices name the missing feature and the plans that include it | The notice blamed collision detection for any missing feature | `tests/entitlement-notice.test.js`, `tests/cli-commercial-contract.test.js` |
| `claims report --fail-on contradiction` or `not-decided`: exit 10 or 21 | No CI exit code followed the claim verdicts | `tests/claims-report.test.js`; audit C and G |
| Docs: README, `docs/regression-memory-critical-workflow.md`, `docs/evidence-signing.md`, `docs/protection-engine-addon.md`, `examples/github-actions-witness.yml`, CHANGELOG | They said `--gate` fails a build. Without `--strict` it never does | Read against `bin/witness.js` and `src/release-enforcement.js`; the example's commands were run in audit G |

The commit changes 16 files (535 insertions, 38 deletions). Section 6 has the full-suite results. No price, billing setting, website file, trust root or production system was changed.

## 15. Prioritized work

Each item names the capability, the task, why it matters and when it is done.

P0, before any sale:

| ID | Capability | Task | Why | Done when |
|---|---|---|---|---|
| R1 | Licensing (F09) | The owner creates the production Authority licence key offline. Only its public key goes into `src/trust-roots.js` | No licence verifies outside development mode | `witness license verify` passes without development mode, and `witness doctor` shows productionLicenseKeys of at least 1 |
| R2 | Plans (F42) | Decide the first offer and the boundary between Free and Pro. Make `src/commercial-config.js`, the website and the Lemon Squeezy products agree | Free and Pro deliver the same thing today | Every listed feature maps to an L4 matrix row, and a test asserts the boundary |

P1, to sell Pro:

| ID | Capability | Task | Why | Done when |
|---|---|---|---|---|
| R3 | Distribution (F41) | Release a version after 0.9.1 with the claims report, replay, these fixes and R1's key | The published CLI lacks them | `npm install @witness-engine/cli` gives a CLI whose `claims report --fail-on` works |
| R4 | Activation (F11) | Add an owner-only command or dashboard action that calls `prepareActivation` and returns a checkout URL carrying the custom data | Nothing creates a checkout | In a rehearsal store, the URL's custom data arrives in the webhook's `meta.custom_data` |
| R5 | Rehearsal (F11) | Set up a rehearsal configuration with its own Authority key, database and Lemon Squeezy test-mode store. Accept test-mode events only there | Test-mode events are refused, so the path cannot be rehearsed | A test-mode purchase yields a licence that verifies against the rehearsal key and not against production. The live configuration still refuses test-mode events. The customer-id question (section 7) is answered |
| R6 | Refunds (F11) | The owner sets a policy; then map refund and chargeback events to suspension or revocation | A refunded customer keeps a valid licence | A test sends a refund event, and the Authority record is suspended or revoked as the policy says |
| R7 | Webhook (F11) | Write direct tests of `api/webhooks/lemonsqueezy.js`: a bad signature, a wrong store, a test event in live mode, a duplicate, and a success | The handler has no direct test | Those tests pass in the full suite |
| R8 | Operations (F10, F12) | The owner runs `witness billing live-preflight --confirm-live`, verifies the Resend domain, applies migration 003 and runs the PostgreSQL integration tests | None of these was run against real environments | Each has a recorded passing run |
| R9 | Authorization (F08) | Document the supported topologies (the application inside the CI job, or staging at a private address), and match the first customer to one | Local grants accept only local or private hosts | The first customer's target is authorized with a local grant |
| R10 | Website (F42) | Owner-approved copy: put claim checks under Pro; remove the four deep items and the Protection Engine until they are L4; say the signatures are the operator's own | The website sells what cannot be used | Every listed item maps to an L4 row |
| R11 | Claim check (F04) | Run a first design partner on an application WITNESS did not build. Register the claims before the run and obtain the expected values independently | Detection is shown only on planted faults | The verdicts are checked against the independent values, and false contradictions and NOT DECIDED results are recorded |

P2, to justify Enterprise Shield:

| ID | Capability | Task | Why | Done when |
|---|---|---|---|---|
| R12 | Independent source (F21) | Build a read-only adapter beyond PostgREST for a separate system of record | The both-wrong fixture is CONSISTENT | With the ledger on a separate origin read through the new adapter, the both-wrong fixture is a CONTRADICTION |
| R13 | Release decision (F14, F15) | Done in `989e6c2`: `witness gate --bundle`, and the strict gate whatever its input flag, verify the bundle and its `resultSha256` before deciding. Done in `fd178f2`: the signed decision records the bundle's `evidenceSha256` and `resultSha256`. Still to do: fold in the critical-workflow check, and add Warn mode and audited exceptions | The strict gate attested an unverified result, and its decision did not name its evidence (both fixed) | The edited fixture bundle is refused (met in `989e6c2`), the decision names the bundle's digests (met in `fd178f2`), Warn never blocks, and an exception records actor, reason, scope and expiry |
| R14 | Multi-role claims (F18, F19) | Run role-specific claim checks on a real application with two or more signed-in roles | The multi-persona value is unproven | Per-role verdicts on a real application are checked against independent values |

P3, hygiene:

| ID | Task | Done when |
|---|---|---|
| R15 | Test the blocked-run path's `resultSha256` | The test passes. Done in `989e6c2` |
| R16 | Free limits: enforce them, or remove them from the configuration and the copy. Wire up `repositoryVisibility`, or drop the rule | Configuration, copy and code agree |
| R17 | Root-cause EXP-01; test licence expiry | The cause is recorded, and a test shows an expired licence is refused |
| R18 | Review `src/replay.js`, `src/provider-webhook-defense.js` and the Stripe adapter for removal | An owner decision is recorded |

Status on 2026-10-31 (closure register, section 4):
- Done in code: R4 (`43f6ed0`), R5 (`20608c2`), R7 (`e558a9d`), R15, R16 (`a4ac86a`).
- In part: R9 (the topologies in `docs/claim-check.md`), R10 (copy approved, not deployed), R13 (binding and digests), R17 (the expiry test; EXP-01 not root-caused).
- The owner's: R1, R2, R3, R6, R8, R11.
- Deferred with Enterprise Shield: R12, R14 and the rest of R13.
- Open: R18.

## 16. Not verified

- A customer application, a public staging host, or any target outside loopback.
- Discovery of a defect nobody planted, and the false-contradiction rate on real pages.
- The GitHub Actions workflow, and SARIF upload to GitHub.
- The live Lemon Squeezy store: its products, payouts and webhooks.
- The Resend domain and the production Authority database.
- Licence expiry.
- Linux and macOS.
- The deployed website.
- Market demand, competitors and willingness to pay. None was researched in this audit.
- Since 2026-10-31: the closure register, section 6.

## 17. Environment changes

- Local commits on `feature/phase-e-process-mining`, none pushed: `22c5959`, `fa91764` (adds this directory), `989e6c2`, `d51bf50` (records `989e6c2` here), `fd178f2`, `5b8ab7c` (records `fd178f2` here), `86e6da5` (test licences from the real clock), and the commit that records `86e6da5` here.
- Outside the repository, in `D:\tmp\witness-master-audit-20261030\`:
  - throwaway development licences, each with its own key;
  - evidence and decision key pairs (key ids `audit-evidence-20261030` and `audit-decision-20261030`);
  - a throwaway fixture git repository and a copy of it. Its commit identity was set per command; the global git config is unchanged;
  - scripts, logs and scan outputs, among them `gate-check`, which holds the gate runs, decisions and test logs for `989e6c2`, `fd178f2` and `86e6da5`, and the moved-clock runs with their two scripts.
- A fixture server on 127.0.0.1:9611, stopped after each run.
- Read-only requests to registry.npmjs.org and docs.lemonsqueezy.com.
- Of the operator's keys, only the evidence public key was read, to verify the Juice Shop bundles.
- Nothing was changed in Docker, production, the Lemon Squeezy dashboard, billing, prices, the website or the trust roots.
- For 2026-10-31: the closure register, section 7.

## 18. Continuation

- Commits: `22c5959` (fixes), `fa91764` (adds this directory), `989e6c2` (the strict gate verifies its input; the blocked-run test), `d51bf50` (records it here), `fd178f2` (the signed decision names its bundle), `5b8ab7c` (records it here), `86e6da5` (test licences from the real clock) and the commit that records it here. None is pushed.
- Next: the owner actions O1 to O14, in order, in the closure register (section 2).
- Raw outputs are in `D:\tmp\witness-master-audit-20261030\` and, for the closure, `D:\tmp\witness-closure-20261030\`. The register is `MASTER_EXECUTION_STATUS.md`: entries 42 to 45 and, for the closure, 46 to 59.
