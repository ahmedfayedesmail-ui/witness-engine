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

Commands that decide on `result.json` read it only from a publisher-authenticated bundle whose signed manifest names its digest, and refuse anything else (exit 2) before they decide or write anything:

- `witness protect`, `witness gate --strict`, and `witness gate --bundle` in either mode.
- `witness proof publish`, `proof workflow` and `proof repeatability`.
- `witness value proof`, for the run and for `--baseline`, each given as its bundle directory or as that bundle's `result.json`. The value proof records both bundles' `evidenceSha256` and `resultSha256`.

Each reads the manifest and `result.json` once and decides on the bytes that verified (`readAuthenticatedResult`, `src/evidence.js`). A bundle from a scan that stopped before it finished has no `evidenceSha256`, `resultSha256` or publisher signature, so all of them refuse it.

`witness gate --result` without `--strict` reads the file it is given without verifying a bundle and decides nothing (exit 0). Its output says so: `evidenceSource.bundleVerified` is `false`, and `true`, with the bundle's digests, when it read a verified bundle. `witness replay` and `witness claims report` read the verified hash chain, not `result.json`.

## What each signature shows

- The evidence publisher signature (`witness verify --bundle`) shows that the operator's evidence key signed the manifest: the hash-chain head, `evidenceSha256` and `resultSha256`.
- A release decision (`witness gate --strict --decision-proof`) and a Protection Engine decision (`witness protect`) are signed with the operator's decision key. The decision's `source` names the bundle it was made over by that bundle's `evidenceSha256` and `resultSha256`, under the decision's signature. `witness protect` checks its decision with `--decision-public-key` before writing it, and writes nothing if it does not verify.
- `witness proof decision-verify --input <decision> --decision-public-key <pem>` checks the signature only (`"scope": "signature"`). That shows the decision key signed the decision. It does not show that a bundle you hold is the one the decision names.
- With `--bundle <dir>` (and `--evidence-public-key`), `decision-verify` also verifies that bundle and compares its digests and run id with the ones the decision names (`"scope": "signature-and-bundle"`). It exits 11 when the bundle does not verify (`bundle-not-verified`), is another bundle (`bundle-digest-mismatch`), carries another run id (`run-id-mismatch`), or the decision names no bundle (`source-names-no-bundle`). Decisions signed before the digests were recorded name no bundle; their signature still verifies on its own.

Both keys are the operator's own. None of these is a third-party attestation.

## Compatibility

Legacy unsigned bundles keep their existing hash-chain verification behavior unless signature verification is explicitly required. A signed bundle with a missing, invalid, or mismatched publisher signature fails verification.

This layer provides authenticity and tamper detection. It does not encrypt the evidence data.
