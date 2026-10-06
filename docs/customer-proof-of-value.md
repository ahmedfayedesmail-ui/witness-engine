# WITNESS Customer Proof of Value v1

The goal is not to convince a customer with a feature list. The goal is to let the customer verify one concrete outcome before paying for a recurring plan.

## Seven-day proof motion

1. Scope one critical workflow and one authorized repository or staging target.
2. Record how the team normally investigates the chosen problem, including elapsed engineering time and the evidence they normally obtain.
3. Run WITNESS with the relevant personas and safe exploration limits; preserve the evidence bundle.
4. Apply only the bounded analysis that the customer actually needs: business truth, replay, counterfactual, reachability, archaeology, or release gating.
5. Reproduce the key result. A single unexplained finding is not enough for the proof.
6. Ask the customer to confirm the outcome and supply any economic inputs used in the value calculation.
7. Compare the measured outcome to the applicable plan price. A 'no clear value' outcome is a valid result; do not pressure the customer to buy.

## What counts as value

Valid value examples include:
- less engineering investigation time;
- a confirmed regression reproduced before release;
- a business-truth contradiction surfaced before deployment;
- a critical workflow protected by independently verifiable proof;
- a governance decision supported by signed evidence.

Raw scan counts are not customer value.

## Pro — $499/month

Pro should earn its recurring fee through repeatable behavioral investigation value. It includes the agreed deep-behavior core at bounded/basic depth.

## Enterprise Shield — $1,499/month

Enterprise should be justified by full proof and governance outcomes: full causal-proof path, independent replay, deeper archaeology, full counterfactual/reachability, multi-persona collision, evidence dashboard, cross-origin observation where authorized, and strict release enforcement.

## Protection Engine — $999 one-time

The add-on is justified when a specific critical workflow is protected and the signed defense proof is independently verifiable.

## Customer engagement input template

Start a customer-style proof with `docs/customer-pov-engagement-input.example.json`. Replace only the customer-provided fields before `witness proof engagement init`:

- `criticalWorkflowId` must come from the authorized Application Card.
- `objective` is the customer's decision/problem statement; WITNESS must not invent it.
- `baseline` records the customer's existing investigation method and evidence reference. Unknown baseline data stays `null`.
- `witnessRuns` starts empty and is populated from actual WITNESS executions; do not pre-fill synthetic runs.
- `outcome.status` starts `PENDING`. `customerConfirmed` remains `false` until the customer supplies the structured attestation required by the value-proof contract.
- `commercial` records the applicable list-price contract. The current executable source of truth is `src/commercial-config.js`.

Economic inputs do **not** belong in the engagement template. Supply them separately through the value-proof input artifact. This keeps customer outcome, technical execution evidence, and economics independently auditable.

Example initialization flow:

```bash
witness proof engagement init \
  --application-card ./witness-application-card.v1.json \
  --input ./docs/customer-pov-engagement-input.example.json \
  --output ./witness-proof-engagement.v1.json
```

The example contains placeholders only; it is not customer evidence and must never be represented as a real customer outcome.

## WITNESS value proof artifact

Use `witness value proof` to turn a WITNESS run plus explicit customer outcome inputs into a `witness-value-proof.v1` artifact.

Example:

    witness value proof --bundle ./witness-run --outcome ./docs/value-proof-input.example.json --plan pro --output ./witness-value-proof.json

The command derives economics only from supplied customer inputs. Scan findings never become invented savings. The artifact explicitly labels customer-supplied economics unless independently verified. Economic status is `MEASURED`, `PARTIAL_CUSTOMER_INPUT`, or `UNKNOWN`; partial or unknown economics do not produce ROI or net-value claims.

A CUSTOMER_CONFIRMED value proof also requires structured customer confirmation: who confirmed the outcome, a reference to the confirmation record, a timestamp, and the confirmation method. The confirmation metadata is attested input, not cryptographic proof that the customer identity is genuine; teams should preserve the underlying record outside the WITNESS artifact.

## Commercial honesty

Never publish fabricated savings.

Never turn fixture metrics into customer ROI claims.

Never describe an observation as a customer-confirmed outcome until the customer confirms it.

Never claim compatibility with every website or system in existence. Use the measured compatibility envelope.

Never lower the permanent list price merely because early conversion is uncertain. Reduce purchase risk with a bounded proof engagement, not misleading pricing.

## Early business target

An operating target of 5–6 paying customers per month is reasonable as an early business goal, but it is not a product-quality metric. Product quality remains evidence-first and independent of sales volume.

## From verified execution evidence to the PoV report

After `witness proof execute` produces and verifies a `witness-real-world-execution.v1` record, generate the customer-facing technical proof report without manually editing the engagement:

```
witness proof report from-execution \
  --application-card ./witness-application-card.v1.json \
  --engagement ./witness-proof-engagement.v1.json \
  --execution ./witness-real-world-execution.v1.json \
  --output ./witness-proof-report.json
```

The command creates a derived report and does not modify the source engagement. Customer outcome, economics and commercial decisions remain whatever the engagement and customer-supplied value evidence establish.
