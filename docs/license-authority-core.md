# WITNESS License Authority Core

This implementation is the provider-neutral authority core defined by the Gate 3 contract.

## Control flow

\`\`\`text
Authority API call
  ↓
input / lifecycle guard
  ↓
deterministic state transition
  ↓
persist record through injected store
  ↓
append audit event
  ↓
issue signed lease only for ACTIVE state
  ↓
local WITNESS verification remains unchanged
\`\`\`

## Boundaries

The core provides:

- license records;
- lifecycle transitions;
- auditable transition records;
- exact plan-feature enforcement through the existing entitlement map;
- short-lived Ed25519 lease issuance;
- monotonic lease generation.

The core deliberately does not provide:

- Stripe or Paymob API calls;
- webhook endpoints;
- hosted HTTP service;
- database driver;
- customer portal;
- key persistence;
- scanner-side network authorization.

The signer receives an injected Ed25519 private key. The authority record and lease payload never persist that private key. A production deployment should place the signer behind a hardened key store/KMS and provide a transactional persistent store.

The current in-memory store exists for deterministic tests and local development. It is not a production persistence layer.

## Lease verification

The authority signs \`witness-license-lease.v1\` using the same canonical signing bytes as License Contract v1. The existing WITNESS verifier remains the authoritative local verifier for repository binding, validity, signature and entitlement checks.

A future verifier integration may accept the lease schema directly, but it must reuse the same cryptographic contract rather than create a second authorization engine.
