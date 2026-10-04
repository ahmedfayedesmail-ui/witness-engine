# Public Proof Launch Evidence — 2026-10-04

This note records the evidence used to unblock the WITNESS public sales deployment.

## Source proof

- Recovery workflow run: 37177538871
- Recovery artifact: witness-public-proof-recovery
- Artifact ID: 11293083925
- Artifact digest: sha256:bc7bc1de0e0abdb5ccbe1e123111f773de35b9487197cb9e6cf0ff962c4a8b13
- Public proof schema: witness-public-proof.v1
- Proof source runId: 4004403e-8bee-457a-bc43-5320c5b26383
- Evidence SHA-256: b8860c40083d154120d052dd682ae486c890f79529e91f706dabb461fb3b3b74
- Publisher key id: ci-public-proof-20261004

## Independent verification

The recovered bundle was independently checked before Vercel configuration:

- evidence.jsonl SHA-256 matches manifest.evidenceSha256;
- evidence manifest Ed25519 signature verifies;
- witness-public-proof.v1 Ed25519 signature verifies;
- proof.source.runId matches result.runId and manifest.meta.runId;
- proof.source.evidenceSha256 matches manifest.evidenceSha256;
- proof.source.evidencePublisherSignature is copied exactly from the authenticated manifest;
- all public metrics match result.summary exactly.

## Scope

The recovered public proof is a real authenticated WITNESS runtime/fixture run, not a Velora production/customer run. The homepage therefore uses the truthful heading "Authenticated WITNESS runtime proof" and does not claim that these metrics came from Velora.

No private signing key is stored in this repository or in the Vercel environment.

## Launch boundary

The proof verification remains fail-closed. The Vercel build must reject missing or invalid proof input, invalid Ed25519 signatures, and missing provenance.
