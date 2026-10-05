# Customer Setup Friction — Evidence Contract

WITNESS must measure whether an authorized proof engagement requires bounded normal prerequisites or product-specific effort to make WITNESS operate.

The governing principle is:

> The customer should spend time fixing their software problems, not fixing WITNESS.

## What is not WITNESS friction

These are expected prerequisites when they are part of the authorized engagement scope:

- repository access
- explicit authorization
- staging, preview or sandbox access where appropriate
- a genuine manual-authenticated session when the workflow requires it
- selecting one critical workflow
- completing unavoidable human controls such as a CAPTCHA manually

These prerequisites must not be reported as WITNESS defects.

## What is measured as friction

A proof engagement may record events caused by:

- WITNESS defects
- missing WITNESS capabilities
- unsupported application characteristics
- environment interruptions
- customer actions taken for their own application
- normal prerequisites

Each event must retain its source and classification so the categories are not blended.

## Customer application changes

Any customer application change performed solely to accommodate WITNESS is a commercial-review signal. It does not automatically mean the application or customer is at fault.

The evidence must say what changed, why it changed, and whether the change was necessary only because WITNESS could not operate without it.

The default product objective is zero customer application changes for WITNESS compatibility.

## Timing boundary

witnessSetupElapsedSeconds is an observed operational timing only. It is not a customer baseline, engineering-cost estimate, ROI figure, or avoided-cost claim.

Customer economics remain customer-supplied through witness-value-proof.v1.

## Commercial boundary

Friction produces a readiness signal:

- CLEAR — measured effort is bounded and no customer application change is required.
- REVIEW_FRICTION — excessive effort or customer application change requires commercial review.
- BLOCKED_FRICTION — setup is blocked.
- NOT_MEASURED — no setup-effort conclusion is supported.

A technically successful WITNESS run is never sufficient by itself to claim commercial value.

## Regression rule

When a repeated friction event is proven to originate in WITNESS, the defect should become a deterministic regression test. Real targets are used as evidence sources; customers are not expected to carry WITNESS compatibility debt.
