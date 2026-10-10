# Evidence Payload Sanitization Contract

## Persistence boundary

WITNESS applies a deterministic, non-mutating sanitizer before evidence payloads are hashed or appended to `evidence.jsonl`. The same primitive is used for scan sidecar JSON artifacts, regression-memory persistence, and generated replay source.

Critical Workflow Proof generation sanitizes the source result and workflow route/action metadata before evaluation and signing; the proof writer rejects content that would require a post-signature rewrite. The legacy replay writer uses the same sanitizer. The public evidence envelope and schema identifiers remain unchanged. The hash chain, evidence digest, and publisher signature are computed over sanitized evidence bytes and manifest content.

## Covered patterns

- URL query values are redacted while query keys and parameter ordering remain.
- Credential-like URL path segments, including percent-encoded/double-encoded forms and opaque token-shaped identifiers, are redacted.
- Known token shapes (GitHub-style, payment-provider-style, AWS access-key-shaped, Slack-style, npm/PyPI/GitLab-style), JWT-shaped strings, bearer values, PEM private-key blocks, email addresses, and common secret assignments are redacted.
- Nested page snapshots, action labels, errors, before/after records, and focused/form-field values are recursively processed.
- Replay source is generated only from sanitized URL/action/selector fields.
- Screenshot capture fails closed when the readable page surface, form-field values, link URLs, title, or current URL would be changed by the sanitizer; form controls are masked on screenshots that pass preflight.
- Opaque identifiers are checked as URL path segments, not arbitrary values, so stable evidence digests and hash identifiers are not indiscriminately redacted.

## Limits and compatibility

This is defense in depth based on known shapes and context-aware field rules. It is **not** a universal secret detector and cannot inspect arbitrary pixels, canvas-rendered values, or content that is not exposed through the inspected DOM surface. It preserves existing schemas and does not rewrite historical signed bundles. New entries and new sidecar artifacts are sanitized before persistence.

Issue tracked: #210.
