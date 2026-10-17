# Protection Engine Add-on

The Protection Engine is the $999 one-time repository add-on for Enterprise Shield.

## Commercial contract

Contract: `witness-commercial-config.v1`

Add-on id: `protection-engine`

Price: **$999 one-time per repository**

Eligibility: **Enterprise Shield only**

The add-on does not replace the Enterprise Shield monthly plan. It extends a signed Enterprise license with an additional, separately checked entitlement.

## Technical capability

The add-on exposes one deterministic protection surface:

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
- the add-on entitlement;
- a signed defense decision.

The engine is fail-closed: missing or invalid source evidence, missing add-on entitlement, failing release enforcement, or failing critical workflow evidence prevents an `ALLOW_RELEASE` decision.

## CLI

The Authority control CLI accepts `--addon protection-engine` for signed Owner issuance; the public scanner CLI does not mint licenses.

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

The command requires both:

1. Enterprise Shield `strict-release-gate` entitlement; and
2. the signed `protection-engine` add-on entitlement.

It also requires the source evidence bundle to be publisher-authenticated.
The signed manifest must bind the exact `result.json` bytes with `resultSha256`. The run id and repository head in the result, strict release enforcement, and critical-workflow proof must all match that authenticated source before the Protection Engine can emit a defense decision.

## License representation

The base plan feature contract remains unchanged. The add-on is carried inside the signed license extension:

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

## Provider mapping strategy

For Lemon Squeezy, the clean commercial representation is an Enterprise subscription variant carrying a **one-time setup fee** for the Protection Engine rather than making the $999 charge recur. Lemon Squeezy documents setup fees as one-time charges applied at the start of a subscription, and its checkout custom data is returned in Order/Subscription webhook events. The exact live/sandbox variant id must still be created and verified before activation. 

## Billing state

The add-on is **not live for customer purchase yet**.

No provider SKU/variant is activated by this document. Live checkout remains gated until the production provider configuration and WITNESS entitlement mapping are verified together.

Sandbox rehearsal should prove:

~~~text
paid Enterprise + Protection Engine
        -> authenticated payment
        -> exact amount/variant validation
        -> Authority activation
        -> signed license with add-on entitlement
        -> repository binding
        -> local verification
        -> license delivery
~~~

The rehearsal is test/sandbox evidence only and is never presented as live customer evidence.
