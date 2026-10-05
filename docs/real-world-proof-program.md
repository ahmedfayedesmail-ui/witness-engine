# Real-World Proof Program — Execution Contracts

The Real-World Proof Program uses deterministic operational artifacts:

- `witness-application-card.v1` — the application identity, architecture, environment, authorization, allowed scope, forbidden actions, critical workflows and known boundaries.
- `witness-proof-engagement.v1` — one bounded proof engagement tied to one application card and one critical workflow, with references to WITNESS runs and separately tracked customer outcome/commercial decisions.
- `witness-proof-friction.v1` — measured setup friction that separates normal prerequisites, WITNESS defects, capability gaps, unsupported characteristics and environment interruptions.

These records intentionally store references and summaries, not passwords, cookies, customer credentials or private evidence blobs.

## Required sequence

`Application Card → Authorization → Baseline → WITNESS Preflight → Setup/Friction Record → WITNESS Run → Repeat/Reproduce → Customer Outcome → Value Proof → Commercial Decision`

A public URL is never permission. The application card must record how the target is authorized before a real proof run begins.

Normal prerequisites are not WITNESS friction. The customer must not be required to modify application source, routing, authentication or APIs solely to accommodate WITNESS. Setup effort is therefore measured separately in `witness-proof-friction.v1`, and any customer application change forces commercial review.

## Important boundary

The artifacts do not declare that a target is compatible merely because WITNESS can start. A PASS claim still requires direct run evidence and must feed the measured compatibility envelope.

`NO_VALUE` is a valid outcome. A proof engagement is successful commercially only when the customer confirms a concrete outcome and the evidence supports it.
