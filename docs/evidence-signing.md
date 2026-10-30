# WITNESS Evidence Publisher Authenticity

WITNESS evidence bundles already contain a SHA-256 hash chain. This hardening layer adds a publisher-authenticated signature at finalization so the signed manifest binds the captured evidence log to a known Ed25519 publisher key.

## Trust model

The final `manifest.json` contains:

- `headHash` — the final hash in the evidence chain;
- `entries` — the number of evidence entries;
- `evidenceSha256` — SHA-256 of the complete `evidence.jsonl` byte stream;
- `resultSha256` — SHA-256 of `result.json`, which a scan writes before it finalizes the manifest (see "Result binding");
- `publisherSignature` — an Ed25519 signature over the complete manifest excluding `publisherSignature` itself.

The resulting verification path is:

`evidence.jsonl → hash chain → evidenceSha256 → signed manifest → publisher public key`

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

## Result binding

`result.json` is not part of the hash chain. A scan writes it before it finalizes the manifest and records its SHA-256 as `resultSha256`, which the publisher signature covers. `witness verify` reports `resultDigestValid`: `true` when the file matches, `false` when it was edited or is missing (the bundle then fails verification), and `null` for manifests written before scans recorded the digest. Editing `result.json` and `resultSha256` together breaks the publisher signature. An unsigned bundle can be rewritten consistently, `result.json` and manifest together, so only a signed bundle authenticates the result.

Commands that read `result.json`:

- `witness protect` requires `resultSha256` and refuses a bundle whose `result.json` does not match it.
- `witness proof publish`, `proof workflow` and `proof repeatability` require an authenticated bundle, so they refuse a bound bundle whose `result.json` was edited; a manifest without `resultSha256` is still accepted.
- `witness gate --strict`, and `witness gate --bundle` in either mode, make the same check as `witness protect` before the gate decides, and refuse anything else (exit 2). A decision the strict gate signs (`--decision-proof`) records the bundle's `evidenceSha256` and `resultSha256` in its `source`, under the decision's signature.
- `witness gate --result` without `--strict`, and `witness value proof`, read the file they are given without verifying a bundle.

`witness replay` and `witness claims report` read the verified hash chain, not `result.json`.

## Compatibility

Legacy unsigned bundles keep their existing hash-chain verification behavior unless signature verification is explicitly required. A signed bundle with a missing, invalid, or mismatched publisher signature fails verification.

This layer provides authenticity and tamper detection. It does not encrypt the evidence data.
