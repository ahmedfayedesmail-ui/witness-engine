# Claim Check

A claim check compares what a page tells the user with what the application's own state holds. WITNESS opens the page under the write guard, reads the claim the page shows, sends one declared read-only request for the state, and records both in a hash-chained, optionally signed evidence bundle. `witness claims report` turns the bundle into a report for the application owner; `witness replay` runs one contradiction again later, to show that it still happens or that it is fixed.

This page is the operator workflow: setup, a walkthrough on the bundled demo, exit codes for CI, limits and recovery. The contract format is in [v0.8-business-truth.md](v0.8-business-truth.md), signing in [evidence-signing.md](evidence-signing.md).

**What is tested.** `tests/claim-check-e2e.test.js` runs the commands of the walkthrough, each as its own CLI process, against the demo in `examples/claim-check`, and checks their exit codes and output: a consistent run, a planted contradiction, a replay before and after the fix, the report and its refusal to overwrite an earlier one, a page and state that agree on a wrong value, an edited bundle, and the licence refusals. The demo's faults are planted, so this shows that the workflow behaves as documented, not how often it finds defects in a real application. Not run end to end: signing in and a real saved session, hosts other than loopback, the GitHub Actions example, a production licence, and any real application. `tests/commercial-scope.test.js` runs the licence boundary for saved sessions through the CLI, with an empty session file.

## Verdicts

| Verdict | Meaning |
|---|---|
| CONTRADICTION | The page showed the claim and the read-only state disagreed. The scan records `BUSINESS-TRUTH-001`. |
| CONSISTENT | The page showed the claim and the state agreed. It does not mean the value is right: a page and a state that hold the same wrong value agree. |
| NOT DECIDED | WITNESS could not observe enough to decide: the claim was not shown, the page was not ready, or the state read was not answered. It is not a pass. |

## Requirements

- Node.js 20 or later and a checkout of this repository: the published `@witness-engine/cli` 0.9.1 predates `claims report` and `replay`. Run `npm install`, then `npx playwright install chromium`.
- The application running where WITNESS can reach it (see Targets), and a git working copy of it for `--repo`: a local grant is bound to that working copy.
- A truth file (`witness-business-truth.v1`). Each check names the page (`when.pathPattern`), the personas, the claim the page shows (`browser.successPattern`), one GET for the state (`api`) and the assertions on its response (`state.assertions`; `equalsClaim` compares a value the page shows).
- A declared-reads file (`witness-write-allowlist.v1`, `declaredReads`) listing the GET requests the scan may send. With `--get-policy declared-only` no other API read is sent.
- A licence. The production Authority keys are not in the CLI yet, so today a claim check runs only in development mode: `WITNESS_UNLICENSED_DEV=1` and a licence from `witness license dev-create`. Every output is stamped UNLICENSED-DEV. `scan` and `replay` check the licence; `verify`, `claims report` and `gate --bundle` read evidence and need none. Signed-in personas (a saved session) need a Pro licence; with a Free licence they are refused (exit 13) before the target is contacted.
- Recommended: an Ed25519 key pair to sign the evidence. Unsigned, the hash chain shows that the evidence was not changed after it was written, not who wrote it.

## Targets

| Where the application runs | Status |
|---|---|
| Loopback (`127.0.0.1`, `localhost`, `::1`) on the machine that runs WITNESS, including inside a CI job | Supported; the end-to-end test runs here. |
| A private-network address (for example 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) or a `.test` or `.local` name | Accepted by `target authorize-local`; not run end to end. |
| A public host | Not supported yet: it needs a grant issued by the WITNESS Authority, which is not running in production. |

## Walkthrough on the demo

`examples/claim-check/demo-app.mjs` is a one-page account application on `127.0.0.1` with no authentication. The page shows a balance and a plan, and sends a tracking POST when it loads, which the write guard blocks. Its modes:

- `fault`: the page shows a balance of 125 while `GET /api/account` holds 120 (a planted display defect);
- `consistent`: the page shows the stored balance, 120;
- `both-wrong`: the page and `GET /api/account` both say 999; only `GET /internal/ledger`, which no check reads, holds 120.

`examples/claim-check/truth.json` checks the balance, the plan, and a credit limit the page never shows; `examples/claim-check/declared-reads.json` allows one read, `GET /api/account`. The commands are for bash, run from the repository root.

**1. Start the demo with the fault**, in a first terminal:

```bash
node examples/claim-check/demo-app.mjs fault
```

**2. Set up**, in a second terminal: a git working copy for the grant (with a real application, its own checkout), a development licence, an evidence key pair, a local grant, and the arguments the later steps share.

```bash
export WITNESS_UNLICENSED_DEV=1
W=$(mktemp -d)
git init -q "$W/app"
node bin/witness.js license dev-create --plan pro --repo-url https://github.com/example/claim-check-demo --output "$W/licence"
openssl genpkey -algorithm ed25519 -out "$W/evidence.pem" && chmod 600 "$W/evidence.pem"
openssl pkey -in "$W/evidence.pem" -pubout -out "$W/evidence.pub.pem"
node bin/witness.js target authorize-local --url http://127.0.0.1:9611/ --repo "$W/app" --output "$W/grant.json"
LICENCE=(--license "$W/licence/license.json" --license-public-key "$W/licence/public.pem" --repo-url https://github.com/example/claim-check-demo)
SIGN=(--evidence-signing-key "$W/evidence.pem" --evidence-signing-key-id claim-check-demo)
KEY=(--evidence-public-key "$W/evidence.pub.pem")
SCAN=(scan --url http://127.0.0.1:9611/ --local --grant "$W/grant.json" --repo "$W/app" "${LICENCE[@]}" "${SIGN[@]}"
  --personas guest --max-pages 1 --truth examples/claim-check/truth.json
  --write-allowlist examples/claim-check/declared-reads.json --get-policy declared-only)
```

**3. Preflight** (optional; no browser and no network): what this configuration can confirm.

```bash
node bin/witness.js capabilities --truth examples/claim-check/truth.json --write-allowlist examples/claim-check/declared-reads.json --get-policy declared-only
```

**4. Scan, verify and report.**

```bash
node bin/witness.js "${SCAN[@]}" --output "$W/runs/fault"
node bin/witness.js verify --bundle "$W/runs/fault" "${KEY[@]}" --require-evidence-signature
node bin/witness.js claims report --bundle "$W/runs/fault" "${KEY[@]}" --fail-on contradiction
```

Exit codes: `10`, `0`, `10`.

The scan exits 10 because it recorded a finding. `verify` prints `"valid": true` and `"authenticated": true`. The report says `3 claim check(s): 1 contradiction(s), 1 consistent, 1 not decided`: the balance is CONTRADICTION (the page showed 125, the state read holds 120), the plan is CONSISTENT, and the credit limit is NOT DECIDED because the page does not show it.

**5. Replay the contradiction** under the policy the scan recorded. Replay verifies the bundle, runs the check again and writes a new signed bundle.

```bash
REPLAY=(replay --bundle "$W/runs/fault" --check balance-shown-is-stored --persona guest --grant "$W/grant.json" --local --repo "$W/app" "${LICENCE[@]}" "${KEY[@]}" "${SIGN[@]}")
node bin/witness.js "${REPLAY[@]}" --output "$W/runs/replay-before-fix"
```

Exit codes: `0`, `0`.

The replay prints `"status": "reproduced"`.

**6. Fix the application and replay again.** Stop the demo (Ctrl+C in the first terminal) and start it without the fault:

```bash
node examples/claim-check/demo-app.mjs consistent
```

Then, in the second terminal:

```bash
node bin/witness.js "${REPLAY[@]}" --output "$W/runs/replay-after-fix"
node bin/witness.js claims report --bundle "$W/runs/fault" "${KEY[@]}" --replay "$W/runs/replay-before-fix" --replay "$W/runs/replay-after-fix" --output "$W/claim-report.md"
```

Exit codes: `20`, `0`.

The replay prints `"status": "not-reproduced"`. `$W/claim-report.md` is the report for the application owner; its Replay column reads `REPRODUCED, NOT REPRODUCED`. Running the same report command again exits 22: a report is never written over an earlier one.

**7. Scan the fixed application.**

```bash
node bin/witness.js "${SCAN[@]}" --output "$W/runs/fixed"
node bin/witness.js claims report --bundle "$W/runs/fixed" "${KEY[@]}" --fail-on contradiction
node bin/witness.js claims report --bundle "$W/runs/fixed" "${KEY[@]}" --fail-on not-decided
```

Exit codes: `0`, `0`, `21`.

The report says `3 claim check(s): 0 contradiction(s), 2 consistent, 1 not decided`. `--fail-on contradiction` passes it; `--fail-on not-decided` fails it, because the credit limit was not decided.

**8. The limit: a value that is wrong everywhere.** Stop the demo and start it in `both-wrong` mode:

```bash
node examples/claim-check/demo-app.mjs both-wrong
```

Then:

```bash
node bin/witness.js "${SCAN[@]}" --output "$W/runs/both-wrong"
node bin/witness.js claims report --bundle "$W/runs/both-wrong" "${KEY[@]}" --fail-on contradiction
curl -s http://127.0.0.1:9611/internal/ledger
```

Exit codes: `0`, `0`, `0`.

The report says `0 contradiction(s), 2 consistent`, and the ledger says `{"balance":120}`. The page and `GET /api/account` agree on 999, so the balance is CONSISTENT and wrong. A claim check shows a disagreement between the page and the state it reads; it cannot show a value that is wrong in both.

**9. Licence enforcement.** The development licence outside development mode, and no licence at all (with none configured in `WITNESS_LICENSE_FILE`):

```bash
WITNESS_UNLICENSED_DEV= node bin/witness.js "${SCAN[@]}" --output "$W/runs/dev-mode-off"
node bin/witness.js scan --url http://127.0.0.1:9611/ --local --grant "$W/grant.json" --repo "$W/app" --repo-url https://github.com/example/claim-check-demo --personas guest --max-pages 1 --output "$W/runs/no-licence"
```

Exit codes: `13`, `13`.

Both are refused before the target is scanned; stderr gives the reason on the `WITNESS LICENSE DETAIL` line.

**10. Clean up.** Stop the demo, then remove the working directory, which holds the demo evidence key:

```bash
rm -rf "$W"
```

## Exit codes

| Command | Exit | Meaning |
|---|---|---|
| `scan` | 0 | Finished with no confirmed or observed finding. |
| | 10 | Finished with at least one finding: a claim contradiction or another kind. |
| | 12 | The scan could not run; `summary.blocked` says why (for example `PLAYWRIGHT_NOT_INSTALLED`). |
| | 13 | Licence refused. |
| | 2 | Usage or setup error, for example a missing, expired or foreign grant (`WITNESS ERROR:` on stderr). |
| `verify` | 0 / 11 | The bundle verifies / does not. |
| `claims report` | 0 | Report written, to stdout or `--output`. |
| | 10 | With `--fail-on contradiction` or `not-decided`: a claim is CONTRADICTION. |
| | 21 | With `--fail-on not-decided`: no contradiction, but a claim is NOT DECIDED, a declared claim was not checked, or no claim was checked. |
| | 11 | The scan bundle or a replay bundle does not verify, or a replay does not belong to this scan. |
| | 22 | Refused, for example because `--output` exists. |
| `replay` | 0 | REPRODUCED. |
| | 20 | NOT REPRODUCED. |
| | 21 | UNDECIDED, or CHANGED (other assertions failed than in the scan). |
| | 11 | The original bundle does not verify. |
| | 22 | Refused, for example because `--output` is not empty or a saved session is required. |
| `gate --bundle` | 2 | The bundle is not publisher-authenticated or does not bind its `result.json`; no decision. |

`scan --gate` or `--strict` hands the exit code to the release gate (README, "Explicit CI/release gate"). The end-to-end test asserts `scan` 0, 10 and 13, `verify` 0 and 11, `claims report` 0, 10, 11, 21 and 22, `replay` 0 and 20, and `gate` 2. `replay` 11, 21 and 22 are covered by `tests/finding-replay.test.js` and `tests/finding-replay-scan.test.js`; `scan` 12 and 2 are not covered here.

## CI

`examples/github-actions-witness.yml` starts the application inside the job, authorizes its loopback address, scans, lets `claims report --fail-on contradiction` decide the job (the scan's exit 10 is let through, since it also covers findings that are not claims), and keeps the bundle as an artifact. It has not been run in GitHub Actions. Until a release carries the production Authority keys, it also needs `WITNESS_UNLICENSED_DEV=1` with a development licence and `--license-public-key`, and `npx witness` must resolve to a build newer than 0.9.1, such as a checkout of this repository.

## Signed-in personas

Needs a Pro licence: with a Free licence, a scan given `--profiles` or a replay given `--profile` is refused (exit 13) before the target is contacted. Signing in is not run end to end through the CLI: `tests/commercial-scope.test.js` runs the licence boundary with an empty session file, and the replay of a signed-in finding is covered at library level by `tests/finding-replay-session.test.js`.

```bash
node bin/witness.js auth --url http://127.0.0.1:3000/ --grant ./grant.json --persona customer --output ./customer.storage.json
```

opens a visible browser: sign in, return to the terminal and press Enter. The file holds the session's cookies and storage (mode 600). It is a credential: keep it out of the repository, CI logs and anything you share. Scan with `--personas customer --profiles profiles.json`, where `profiles.json` maps each persona to its file (see `profiles.example.json`), and name the persona in the check's `personas`. Replaying a finding recorded under a saved session needs `--profile <file>`; without it the replay is refused (`REPLAY_PROFILE_REQUIRED`), because a signed-out page could read as fixed. If the session no longer holds, the replay is UNDECIDED (`session-not-authenticated`), not NOT REPRODUCED.

## Outputs

- Scan bundle (`--output`): `evidence.jsonl`, the hash chain (configuration, licence, write guard, observations, findings); `manifest.json`, with the chain's head hash, `evidenceSha256`, `resultSha256` and, when signed, the publisher signature; `result.json`, outside the chain but bound by `resultSha256`, so the commands that decide on it refuse an edited copy; `report.html`, `results.sarif` and the other `.json` files, working files outside the chain.
- Replay bundle: the same files without `report.html`, plus `replay.json`. Its `--output` must be new or empty.
- `claims report`: Markdown, to stdout or to a new `--output` file, built from the evidence chains rather than from `result.json` or `report.html`, and ending with what the report does not show. It names the WITNESS version in `package.json`, which in this checkout is 0.9.1 although the checkout is newer than the published 0.9.1.

## Limits

- Only the claims in the truth file, on the pages and personas the run visited, at the time of the run.
- CONSISTENT is agreement, not correctness (step 8). A state read from the page's own origin shows that the page and the application's API agree, not that the system of record does.
- NOT DECIDED is not a pass; `--fail-on not-decided` fails on it.
- The write guard blocks HTTP writes unless they are declared as read-style POSTs. It lets GET and HEAD through (page navigation, static files, declared reads) and trusts them not to change state; it cannot see what the server does with them.
- Replay covers checks read when the page loads, not checks that depend on an action (`REPLAY_ACTION_SCOPED`).
- The evidence signature is made with the operator's own key: it shows that the bundle was not changed after it was signed, and by which key, not an independent attestation.
- Development licences only until a release carries the production Authority keys; no public hosts.

## Recovery

| Symptom | Cause | What to do |
|---|---|---|
| Exit 13, `License validation failure` | No licence, an expired one, one bound to another repository, or a development licence without `WITNESS_UNLICENSED_DEV=1` | Read the `WITNESS LICENSE DETAIL` line. `witness license verify --license <file> --public-key <pem> --repo-url <url>` checks a licence on its own. |
| Exit 13, `Scanning with a saved session (signed-in personas) needs the Pro plan` | A Free licence given a saved session (`--profiles`, `--profile`) | Scan signed out, or use a Pro licence. |
| `Local-repository authorization is restricted to local/private development targets` | The URL is a public host | Run the application on loopback or a private address. |
| `Local authorization requires a git repository` | `--repo` is not a git working copy | Point `--repo` at the application's checkout. |
| `WITNESS authorization grant has expired`, or `This local grant was not issued by this WITNESS installation` | Local grants last 24 hours (`--ttl-hours`) and belong to the installation (`WITNESS_HOME`) that created them | Run `target authorize-local` again where the scan runs. |
| `scan` exit 12 | The scan could not run; `summary.blocked` says why | For `PLAYWRIGHT_NOT_INSTALLED`: `npx playwright install chromium`. |
| A claim is NOT DECIDED | The page did not show text matching `browser.successPattern`, did not settle in time, or the state read was not answered | The report's section for the claim shows what the page showed, its readiness and the read's status. Fix the pattern, raise `--readiness-timeout` (milliseconds, default 6000), or declare the read. |
| `Declared but not checked` in the report | No visited page and persona matched the check | Check `when.pathPattern` and `personas`; raise `--max-pages`. |
| Exit 11 from `verify`, `claims report` or `replay` | The bundle changed after the scan, the scan did not finish, or the key is not the signer's | Scan again. Never edit `result.json`. |
| Exit 22, `REPORT_OUTPUT_EXISTS` or `REPLAY_OUTPUT_EXISTS` | Evidence is never written over | Choose a new `--output`. |
| `REPLAY_FINDING_AMBIGUOUS` | More than one finding matches | Add `--check`, `--persona` and `--page`. |
| `REPLAY_PROFILE_REQUIRED` | The finding was recorded with a saved session | Pass the session file with `--profile`. |
