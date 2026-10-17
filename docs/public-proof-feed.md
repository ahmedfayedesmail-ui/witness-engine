# WITNESS Public Proof Feed

The public proof feed is a deliberately small, read-only JSON snapshot intended for a product landing page, status page, sales page, or other public surface.

It is generated **from an already finalized and publisher-authenticated WITNESS run artifact**. The generator never invents metrics and never accepts a hand-written metric payload.

## Trust flow

`witness run artifact → verify evidence chain + publisher signature → extract safe summary metrics → sign public snapshot → publish JSON`

The public snapshot contains:

- a stable schema identifier;
- the source run identifier;
- the source evidence SHA-256 digest;
- the source evidence publisher signature;
- selected aggregate metrics;
- a WITNESS publisher signature over the entire public snapshot.

The feed is **signed, not encrypted**. A public feed has to remain readable by the landing page. The signature provides publisher authenticity and tamper detection; the underlying evidence bundle does not have to be exposed publicly.

## Publish from a real run

For the isolated Velora Monster #1 artifact, use the actual run directory created by WITNESS:

```bash
witness proof publish \
  --bundle ./witness-monster-1 \
  --output ./public/witness-public-proof.json \
  --evidence-public-key ./evidence-publisher-public.pem
```

The command first verifies that the source bundle is publisher-authenticated and that the signed manifest's `resultSha256` matches the exact `result.json` bytes. It then derives the public metrics from `result.summary`.

For the recorded Velora Monster #1 proof, the expected headline metrics are:

```text
Pages       40
Actions     1836
Findings    29
```

Those values are **not hard-coded into the generator**. They are read from the supplied run artifact.

The signing private key remains a runtime-only secret:

```text
WITNESS_EVIDENCE_SIGNING_KEY_FILE
WITNESS_EVIDENCE_SIGNING_KEY_ID
```

Never commit or paste the private key.

## Verify before serving

A deployment pipeline or publishing job can independently verify the generated feed:

```bash
witness proof verify \
  --input ./public/witness-public-proof.json \
  --evidence-public-key ./evidence-publisher-public.pem
```

A non-zero exit code means the publisher signature cannot be authenticated.

## Landing-page consumption

The landing page should treat the JSON as public presentation data, not as a source of authorization or application state.

Minimal consumption:

```js
const proof = await fetch('/witness-public-proof.json', {
  cache: 'no-store'
}).then(response => {
  if (!response.ok) throw new Error('Proof feed unavailable');
  return response.json();
});

document.querySelector('[data-proof-pages]').textContent =
  proof.metrics.pagesVisited.toLocaleString();

document.querySelector('[data-proof-actions]').textContent =
  proof.metrics.actionsInventoried.toLocaleString();

document.querySelector('[data-proof-findings]').textContent =
  proof.metrics.confirmedFindings.toLocaleString();
```

For a stronger deployment boundary, verify the signature in the publishing/CI pipeline and deploy the feed only after verification succeeds.

### Single critical workflow proof

A real scan can also produce a signed, bounded proof for one release-critical workflow:

    witness proof workflow \
      --bundle ./witness-run \
      --workflow ./critical-workflow.json \
      --output ./witness-critical-workflow-proof.json

The proof records public workflow identifiers and observed step statuses, plus a SHA-256 hash of the complete local workflow policy and an Ed25519 publisher signature. The Vercel build can verify this artifact and require its source run id to match the aggregate public proof.

## Public data minimization

The generator intentionally does **not** expose:

- local filesystem paths;
- authorization grants;
- Playwright storage state;
- persona-level observations;
- raw evidence events;
- request URLs;
- source code contents;
- provider credentials;
- customer or license secrets.

The public feed is a marketing/status artifact, not the complete evidence bundle.

## Schema

Example shape:

```json
{
  "schema": "witness-public-proof.v1",
  "generatedAt": "2026-10-01T00:00:00.000Z",
  "source": {
    "runId": "…",
    "evidenceSha256": "…",
    "resultSha256": "…",
    "evidencePublisherSignature": {
      "schema": "witness-evidence-publisher-signature.v1",
      "algorithm": "Ed25519",
      "kid": "…",
      "signature": "…"
    }
  },
  "metrics": {
    "pagesVisited": 40,
    "statesObserved": 65,
    "actionsInventoried": 1836,
    "safeActionsExecuted": 88,
    "confirmedFindings": 29,
    "businessTruthChecks": 0,
    "businessTruthContradictions": 0,
    "high": 0,
    "medium": 20,
    "low": 9
  },
  "publisherSignature": {
    "schema": "witness-public-proof-signature.v1",
    "algorithm": "Ed25519",
    "kid": "…",
    "signature": "…"
  }
}
```

The displayed 40 / 1836 / 29 values above reflect the recorded Velora Monster #1 run; a newly generated feed will always reflect the supplied artifact instead.
