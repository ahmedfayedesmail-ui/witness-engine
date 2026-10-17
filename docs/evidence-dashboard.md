# WITNESS — Evidence Dashboard

## Purpose

The Evidence Dashboard is a local, read-only view over WITNESS run artifacts. It makes the existing evidence graph inspectable without creating a second storage system or bug tracker.

The dashboard surfaces:

- run identity, target, mode, personas and authorization state;
- scan summary: pages, states, actions, safe transitions and findings;
- confirmed findings with their recorded evidence payloads;
- Business Truth observations;
- Multi-Persona Collision candidates, explicitly labeled as review candidates rather than automatic defects;
- Application Sentinel, change-impact and coverage outputs;
- the tamper-evident evidence timeline from `evidence.jsonl`;
- independent verification of the evidence chain and the `result.json` digest from `manifest.json`;
- publisher authenticity verification for signed manifests when `WITNESS_EVIDENCE_PUBLIC_KEY_FILE`, `WITNESS_EVIDENCE_PUBLIC_KEY`, or `WITNESS_EVIDENCE_PUBLIC_KEYS` is configured;
- existing run artifacts such as `result.json`, `manifest.json`, `report.html`, screenshots and replay files.

## Safety boundary

The dashboard is served by the existing WITNESS local control plane and remains loopback-only. It performs only GET/read operations for evidence inspection.

It does not:

- mutate the application under test;
- execute browser actions;
- grant target authorization;
- alter findings or approved contracts;
- upload source, credentials or evidence to a hosted service;
- create a second database for evidence state.

Artifact serving is constrained to a single named file inside the selected run directory. Directory traversal is rejected.

## Reused source of truth

The dashboard deliberately reads the artifacts the scanner already emits:

`manifest.json`
`evidence.jsonl`
`result.json`
`coverage.json`
`sentinel.json`
`business-truth-applied.json`
`persona-collisions.json`
`change-impact.json`
`report.html`

The integrity view calls the existing `verifyEvidenceBundle()` implementation. No duplicate hashing or parallel evidence format is introduced.

## Local endpoints

When `witness serve` is running:

- `/evidence` — Evidence Dashboard UI.
- `/api/evidence/runs` — run summaries from the local runs directory.
- `/api/evidence/runs/<run>` — complete selected-run inspection payload.
- `/api/evidence/runs/<run>/timeline` — bounded evidence timeline view.
- `/api/evidence/runs/<run>/verify` — independent chain verification result.
- `/api/evidence/runs/<run>/artifact?name=<file>` — read-only access to a named run artifact.

The timeline view is intentionally bounded to the most recent 500 evidence entries and rejects oversized individual lines for UI display. The underlying evidence files are not rewritten.

## Design intent

WITNESS should answer:

> “What did the engine observe, what did it conclude deterministically, and can I verify the evidence chain myself?”

The dashboard is a presentation layer over that evidence. It is not an authority layer and does not turn advisory collision candidates, drafts, or other review-required material into confirmed defects.