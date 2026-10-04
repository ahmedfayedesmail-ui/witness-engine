# Commercial E2E Gate — WITNESS 0.9.1

This gate is the launch-readiness proof for the commercial path from a verified repository activation through payment fulfillment, Authority state transition, signed license issuance, local entitlement verification, delivery and renewal.

## What it proves

```text
verified repository binding
        |
pending Authority license
        |
provider-authenticated paid event
        |
Authority transition + lease orchestration
        |
signed witness-license.v1
        |
local Ed25519 verification
        |
commercial entitlement enforcement
        |
idempotent customer delivery
        |
renewal
```

The gate uses the real WITNESS Authority, fulfillment service, license contract and entitlement functions. It does not call Lemon Squeezy over the network and therefore does **not** claim a live payment.

## Required assertions

The gate proves:

- an activation cannot start without a verified repository binding;
- an unauthenticated payment fails before Authority mutation;
- an authenticated paid Pro event produces a signed, repository-bound WITNESS license;
- the Pro license is denied Enterprise-only collision and dashboard operations;
- exact payment replay is duplicate-safe and does not create a second lease;
- delivery is idempotent;
- renewal produces a new signed entitlement window;
- a tampered license fails Ed25519 verification;
- Enterprise Shield receives its exact configured entitlement set;
- a provider variant mismatch fails before Authority mutation.

## Evidence artifact

The test writes a non-secret JSON artifact to:

`runs/commercial-e2e-gate.json`

The artifact schema is:

`witness-commercial-e2e-gate.v1`

The artifact contains only synthetic customer/repository identifiers, assertion status, plan metadata and aggregate counts. It contains no private signing key, provider secret or customer credential.

## Interpretation

A green gate means the **local commercial orchestration contract is proven**.

It does not mean:

- Lemon Squeezy has approved the store;
- a production Lemon Squeezy webhook is registered;
- a real-money payment has completed;
- a production email provider delivered a license;
- the production Authority database is configured.

Those are external/live activation gates and must be proven separately.

## Release rule

Do not merge the commercial gate into `main` merely because the gate is green.

The gate should remain separately reviewable until:

1. PR #44 provider-neutral fulfillment is accepted;
2. this gate is green in CI;
3. Lemon Squeezy live activation is approved;
4. live webhook wiring is configured and independently verified;
5. one real-money customer payment completes;
6. the resulting WITNESS license verifies locally and unlocks the entitled CLI behavior.
