# Real-World Proof Program — Execution Contracts

The Real-World Proof Program uses two deterministic operational artifacts:

- `witness-application-card.v1` — the application identity, architecture, environment, authorization, allowed scope, forbidden actions, critical workflows and known boundaries.
- `witness-proof-engagement.v1` — one bounded proof engagement tied to one application card and one critical workflow, with references to WITNESS runs and separately tracked customer outcome/commercial decisions.

These records intentionally store references and summaries, not passwords, cookies, customer credentials or private evidence blobs.

## Required sequence

`Application Card → Authorization → Baseline → WITNESS Run → Repeat/Reproduce → Customer Outcome → Value Proof → Commercial Decision`

A public URL is never permission. The application card must record how the target is authorized before a real proof run begins.

## Important boundary

The artifacts do not declare that a target is compatible merely because WITNESS can start. A PASS claim still requires direct run evidence and must feed the measured compatibility envelope.

`NO_VALUE` is a valid outcome. A proof engagement is successful commercially only when the customer confirms a concrete outcome and the evidence supports it.
