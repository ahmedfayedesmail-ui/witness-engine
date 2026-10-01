# WITNESS License Authority Core

This implementation is the provider-neutral Authority Core defined by the License Authority contract.

## Control flow

\`\`\`text
Authority API call
  ↓
input / lifecycle guard
  ↓
deterministic state transition
  ↓
atomic persistence transaction
  ├─ authority record
  └─ audit event
  ↓
ACTIVE license only
  ↓
key-management provider
  ↓
short-lived signed lease
  ↓
local WITNESS verification remains unchanged
\`\`\`

## Persistence boundary

The core depends on the \`witness-license-authority-persistence.v1\` contract.

A persistence adapter must support:

- \`getLicense\`
- \`putLicense\`
- \`appendAudit\`
- \`transaction\`

Lifecycle state, lease-generation updates and audit records are committed together. A failed transaction must not leave a partially applied authority state.

The built-in memory store remains only for deterministic tests/local development. WITNESS also includes a PostgreSQL production adapter with durable transactions, per-license concurrency control, and a schema migration.

## Key-management boundary

The core depends on \`witness-license-authority-key-management.v1\`.

The core never receives a private signing key. It asks the provider for a purpose-scoped signer:

\`\`\`text
getSigner({ purpose: "license-lease" })
        ↓
{ kid, sign(bytes) }
\`\`\`

The provider owns the private-key boundary. WITNESS includes a hardened PEM deployment adapter; KMS/HSM/remote signing infrastructure can replace it without changing Core.

The core rejects signer/provider objects that expose raw private-key material and accepts only a public \`kid\` plus a signing operation.

## Commercial and product boundaries

The core provides:

- license records;
- lifecycle transitions;
- atomic persistence orchestration;
- audit events;
- exact plan-feature enforcement through the existing entitlement map;
- short-lived Ed25519 lease issuance;
- monotonic lease generation.

The core deliberately does not provide:

- Stripe or Paymob API calls;
- webhook endpoints;
- provider credentials;
- hosted HTTP service;
- database driver;
- customer portal;
- KMS/HSM integration as a bundled deployment service;
- scanner-side remote authorization.

The scanner remains local and deterministic.

## Lease verification

The Authority signs \`witness-license-lease.v1\` using the same canonical signing bytes as License Contract v1.

The existing WITNESS verifier remains the authoritative local verifier for repository binding, validity, signature and entitlement checks.

A future production deployment may replace the memory persistence adapter and key provider without changing the Authority state machine or scanner contract.
