# WITNESS Evidence Publisher Authenticity

WITNESS evidence bundles already contain a SHA-256 hash chain. This hardening layer adds a publisher-authenticated signature at finalization so the signed manifest binds the captured evidence log to a known Ed25519 publisher key.

## Trust model

The final `manifest.json` contains:

- `headHash` — the final hash in the evidence chain;
- `entries` — the number of evidence entries;
- `evidenceSha256` — SHA-256 of the complete `evidence.jsonl` byte stream;
- `resultSha256` — SHA-256 of the exact `result.json` bytes emitted by the scanner;
- `publisherSignature` — an Ed25519 signature over the complete manifest excluding `publisherSignature` itself.

The resulting verification path is:

`evidence.jsonl → hash chain → evidenceSha256 ┐`
`result.json → resultSha256 ───────────────────┴→ signed manifest → publisher public key`

Claim-producing consumers require both `valid: true` and `authenticated: true`; a valid publisher signature over an evidence log does not excuse a broken event hash chain. Signed release-decision, public, critical-workflow, value, and Protection Engine proofs carry the same result digest in their source provenance.

The scanner writes `result.json` before finalizing the manifest. Proof publishers, the Evidence Dashboard, Protection Engine, and repeatability checks require `resultSha256`; legacy bundles without it may still have a verifiable evidence log, but their result artifact is not authenticated and cannot be used to publish a claim.

The private signing key is loaded only at runtime. It is never written into the bundle.

## Publisher signing configuration

Set both values in the environment of the process that creates evidence:

```text
WITNESS_EVIDENCE_SIGNING_KEY_FILE=/secure/path/witness-evidence-publisher-private.pem
WITNESS_EVIDENCE_SIGNING_KEY_ID=witness-publisher-2026-01
```

The key must be an Ed25519 private key in PEM format.

When these variables are present, every finalized WITNESS evidence bundle is publisher-signed.

For environments that must reject unsigned runs, callers can create the evidence store with `requirePublisherSignature: true`.

## Verification configuration

A verifier can provide the public key as either:

```text
WITNESS_EVIDENCE_PUBLIC_KEY_FILE=/secure/path/witness-evidence-publisher-public.pem
WITNESS_EVIDENCE_PUBLIC_KEY_ID=witness-publisher-2026-01
```

or a rotated key set:

```text
WITNESS_EVIDENCE_PUBLIC_KEYS={"witness-publisher-2026-01":"-----BEGIN PUBLIC KEY-----..."}
```

A single public PEM can also be supplied with `WITNESS_EVIDENCE_PUBLIC_KEY` together with `WITNESS_EVIDENCE_PUBLIC_KEY_ID`.

Run verification with the existing command:

```bash
npx witness verify --bundle ./witness-run
```

The verifier reports both the evidence-chain status and publisher signature status. Signed bundles require the corresponding public key for publisher authentication.

For a signed verification that will support claims derived from `result.json`, also require the result digest:

```bash
npx witness verify --bundle ./witness-run --require-evidence-signature --require-result-digest --evidence-public-key ./evidence-publisher-public.pem
```

## Compatibility

Legacy unsigned bundles keep their existing hash-chain verification behavior unless signature verification is explicitly required. A signed bundle with a missing, invalid, or mismatched publisher signature fails verification.

This layer provides authenticity and tamper detection. It does not encrypt the evidence data.
