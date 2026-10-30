# Protection Engine

The Protection Engine is `witness protect`: a signed release decision over a completed scan. It is part of Enterprise Shield release governance and needs that plan's `strict-release-gate` entitlement. It is not sold separately, and Enterprise Shield is not on sale yet (`availability` in `src/commercial-config.js`).

## Commercial contract

Contract: `witness-commercial-config.v1`

Add-on id: `protection-engine`, availability **withdrawn**. The entry keeps its earlier terms ($999 one-time, Enterprise Shield only) unchanged, so a licence that carries the add-on still verifies and still authorizes `witness protect`. `prepareActivation` refuses a purchase of the add-on, or of Enterprise Shield, before any licence or checkout metadata exists.

## Technical capability

`witness protect` exposes one deterministic protection surface:

~~~text
publisher-authenticated evidence bundle
        |
        +--> strict release enforcement
        |
        +--> critical workflow proof
        |
        +--> signed Protection Engine defense proof
        |
        +--> ALLOW_RELEASE / BLOCK_RELEASE
~~~

The Protection Engine proof combines:

- authenticated source evidence;
- the Enterprise strict release gate;
- configured critical workflow evaluation;
- the repository-bound license identity;
- the licence's `strict-release-gate` entitlement;
- a signed defense decision.

The engine is fail-closed: missing or invalid source evidence, a licence without the `strict-release-gate` entitlement, failing release enforcement, or failing critical workflow evidence prevents an `ALLOW_RELEASE` decision. The decision is computed from `result.json`, which is outside the evidence hash chain, so `witness protect` requires the signed manifest to name that file's digest (`resultSha256`) and refuses a bundle whose `result.json` does not match it or whose manifest names none. Before scans recorded that digest, an edited `result.json` in an authenticated bundle produced a signed `ALLOW_RELEASE`.

## CLI

The public scanner CLI does not mint licenses. The Authority control CLI still accepts `--addon protection-engine` for signed Owner issuance; `witness protect` does not need it.

~~~bash
witness protect \
  --bundle ./witness-run \
  --workflow ./critical-workflows.json \
  --license ./license.json \
  --license-public-key ./license-public.pem \
  --repo /path/to/repository \
  --decision-signing-key ./decision-private.pem \
  --decision-signing-key-id decision-key-01 \
  --decision-public-key ./decision-public.pem \
  --output ./witness-protection-proof.json
~~~

The command requires:

1. a licence with the Enterprise Shield `strict-release-gate` entitlement (a licence that also carries the withdrawn add-on is accepted the same way); and
2. a publisher-authenticated source evidence bundle.

The proof's `entitlement` block keeps the shape it had: it names `protection-engine` and its three controls whichever licence authorized it, so proofs signed before and after this change verify alike.

## What it does not do

- It enforces nothing by itself. `witness protect` writes a signed proof and exits 0 (`ALLOW_RELEASE`) or 10 (`BLOCK_RELEASE`); a pipeline has to act on that.
- The decision is signed with the operator's own decision key (`--decision-signing-key`), and the command verifies it with the matching public key before it writes it; a decision that does not verify is not written (exit 2). It is not a third-party attestation. `witness proof decision-verify --input <proof> --decision-public-key <pem>` verifies it later; add `--bundle <dir> --evidence-public-key <pem>` to check it against the bundle it names.
- It adds no detection. It combines the Enterprise strict release gate and the critical-workflow check over a completed scan.
- It needs a scan of a git working copy (`--repo`): the proof binds the run id, the repository head, and the bundle's `evidenceSha256` and `resultSha256`, and a bundle without them is refused.
- The workflow check matches each step's persona, route, state, action and destination against what the scan recorded. A step the scan did not reach is `NOT_OBSERVED`, which keeps the workflow at `REVIEW` and the decision at `BLOCK_RELEASE`. The write guard blocks state-changing requests by default, so the scan sees what a page shows when such a request is refused, not when it succeeds: a workflow step that depends on a real order or payment is not verified by `witness protect`.

## License representation

The base plan feature contract remains unchanged. A licence issued with the add-on carries it inside the signed license extension; `witness protect` no longer requires it:

~~~json
{
  "extensions": {
    "commercial": {
      "addOns": [
        {
          "id": "protection-engine",
          "features": [
            "protection-engine",
            "critical-workflow-protection",
            "signed-defense-proof"
          ],
          "billingType": "one-time"
        }
      ]
    }
  }
}
~~~

The extension is inside the signed license envelope, so changing it invalidates the license signature.

## Provider mapping (frozen)

The billing runtime still maps an Enterprise + Protection Engine Lemon Squeezy variant (`WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID`), and `tests/lemon-protection-addon.integration.test.js` still exercises that path, but no purchase reaches it: `prepareActivation` refuses the add-on and Enterprise Shield.

## Billing state

The add-on is **withdrawn**: not for sale, and not planned to be sold separately when Enterprise Shield is. What it added, the signed release decision, is part of Enterprise Shield release governance.

The integration test is test evidence only and is never presented as live customer evidence.
