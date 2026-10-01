# WITNESS Authority Persistence + Key-Management Boundaries v1

This boundary contract separates **Authority Core logic** from production persistence and signing infrastructure.

## Persistence boundary

Contract identifier:

\`witness-license-authority-persistence.v1\`

An Authority persistence implementation must expose:

- \`getLicense(licenseId)\`
- \`putLicense(record)\`
- \`appendAudit(entry)\`
- \`transaction(work)\`

The transaction is the critical boundary.

A license state transition, lease-generation increment, or license creation must commit its authority record and its audit event atomically. If either write fails, the entire transaction must roll back.

The transaction callback receives the same three data operations:

\`\`\`text
transaction(tx =>
  getLicense
  putLicense
  appendAudit
)
\`\`\`

The contract does not prescribe SQL, PostgreSQL, Supabase, filesystem, or any other storage technology.

The included memory store is only a deterministic test/local-development implementation. A production adapter must provide real transactional guarantees and concurrency control appropriate to its storage engine.

### Idempotency and concurrency

The PostgreSQL production adapter included with WITNESS preserves these invariants, and any future adapter must preserve them too:

- \`licenseId\` is unique.
- \`leaseGeneration\` cannot move backwards at the storage write boundary.
- concurrent lease issuance cannot allocate the same generation.
- an accepted state transition and its audit event are committed together.
- failed transactions do not leave a partially applied lifecycle state.
- read-after-write behavior is well defined for authority operations.

Those guarantees belong to the persistence adapter, not to Stripe/Paymob.

## Key-management boundary

Contract identifier:

\`witness-license-authority-key-management.v1\`

The Authority Core does **not** receive a private key.

It receives a provider exposing:

\`\`\`text
getSigner({ purpose: "license-lease" })
        ↓
signer { kid, sign(bytes) }
\`\`\`

The signer contract:

- exposes a public \`kid\`;
- accepts canonical signing bytes;
- returns a base64url Ed25519 signature;
- does not expose \`privateKey\`, \`secretKey\`, or a private key object.

The key provider may internally use:

- an HSM;
- KMS;
- a remote signing service;
- an operating-system keystore;
- another hardened key boundary.

The implementation choice is deliberately outside WITNESS Core. WITNESS now includes a replaceable PEM deployment adapter; KMS/HSM/remote-signing implementations remain external alternatives.

### Key rotation

Key rotation is provider/authority responsibility.

The Authority Core only consumes the currently selected signer and records the resulting \`kid\` in the lease and audit evidence.

No private key is written into:

- license records;
- lease payloads;
- audit metadata;
- WITNESS evidence artifacts.

## Separation of truth

The boundaries are intentionally:

\`\`\`text
Billing Provider
     ↓
Billing Adapter
     ↓
Authority State Machine
     ↓
Persistent Authority Store
     +
Key Management Provider
     ↓
Signed License / Lease
     ↓
WITNESS local verifier
     ↓
Deterministic Entitlements
\`\`\`

Billing does not become scanner authorization logic.

The scanner never needs direct access to the persistence store or the signing key.

## Current scope

This contract does not implement:

- Stripe;
- Paymob;
- webhook receivers;
- provider credentials;
- KMS/HSM integration;
- hosted Authority HTTP service;
- production database migrations are included as the PostgreSQL adapter schema; Stripe/Paymob, KMS/HSM and hosted Authority remain outside this boundary.

Those should be separate adapters after this boundary is accepted.
