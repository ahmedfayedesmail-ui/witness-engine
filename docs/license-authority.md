# WITNESS — License Authority Contract v1

## Purpose

Commercial Layer Gate 3 defines the provider-neutral authority boundary that comes after License Contract v1 and deterministic entitlement enforcement.

This layer is intentionally **not** Stripe, Paymob, billing UI, or a remote scanner dependency.

The authority owns commercial truth. The WITNESS CLI consumes only signed, short-lived authorization material and verifies it locally.

## Trust boundary

The intended control plane is:

\`\`\`text
Billing Adapter / Administrative Event
            ↓
normalized authority event
            ↓
License Authority state machine
            ↓
signed license / lease
            ↓
local WITNESS verification
            ↓
deterministic entitlements
            ↓
ALLOW / DENY
\`\`\`

The scan hot path remains local. A scanner must never call Stripe, Paymob, or a License Authority service to decide whether a scan can start.

## Authority lifecycle

The authoritative license state is one of:

- \`pending\`
- \`active\`
- \`grace\`
- \`cancelled\`
- \`expired\`
- \`revoked\`
- \`suspended\`

The deterministic transition contract is:

\`\`\`text
PENDING
  ├─ activate ───────────────→ ACTIVE
  ├─ payment-succeeded ──────→ ACTIVE
  ├─ cancel ─────────────────→ CANCELLED
  ├─ expire ─────────────────→ EXPIRED
  └─ revoke ─────────────────→ REVOKED

ACTIVE
  ├─ renew ──────────────────→ ACTIVE
  ├─ payment-failed ─────────→ GRACE
  ├─ cancel ─────────────────→ CANCELLED
  ├─ suspend ────────────────→ SUSPENDED
  ├─ expire ─────────────────→ EXPIRED
  └─ revoke ─────────────────→ REVOKED

GRACE
  ├─ payment-succeeded ──────→ ACTIVE
  ├─ grace-ended ────────────→ EXPIRED
  ├─ suspend ────────────────→ SUSPENDED
  ├─ expire ─────────────────→ EXPIRED
  └─ revoke ────────────────→ REVOKED

CANCELLED
  ├─ expire ─────────────────→ EXPIRED
  └─ revoke ─────────────────→ REVOKED

SUSPENDED
  ├─ resume ─────────────────→ ACTIVE
  ├─ expire ─────────────────→ EXPIRED
  └─ revoke ─────────────────→ REVOKED

EXPIRED / REVOKED
  └─ terminal
\`\`\`

Every accepted transition produces an auditable tuple:

\`\`\`text
previousState + event + nextState + changedAt + metadata
\`\`\`

The transition function is deterministic and does not contact external providers.

## Signed lease contract

The first lease contract is:

\`\`\`json
{
  "schema": "witness-license-lease.v1",
  "kid": "authority-key-2026-01",
  "payload": {
    "leaseId": "lease_...",
    "licenseId": "lic_...",
    "customerId": "customer_...",
    "plan": "pro",
    "repoUrl": "https://github.com/example/acme-app",
    "issuedAt": "2026-10-01T00:00:00.000Z",
    "notBefore": "2026-10-01T00:00:00.000Z",
    "expiresAt": "2026-10-01T01:00:00.000Z",
    "features": ["full-scan", "auto-generation"],
    "status": "active",
    "generation": 1
  },
  "signature": "<base64url-ed25519-signature>"
}
\`\`\`

The signature covers the same canonical contract tuple already used by the existing License Contract v1:

\`\`\`text
schema + kid + payload
\`\`\`

The implementation reuses the existing signing-byte primitive. It does not add another canonicalization algorithm.

### Lease rules

A valid lease must:

- use schema \`witness-license-lease.v1\`;
- have a known authority key id at verification time;
- bind to the normalized GitHub repository;
- have a bounded \`notBefore → expiresAt\` window;
- carry a deterministic feature set;
- have \`status=active\`;
- use a monotonically positive \`generation\`;
- never contain or transmit the authority private key.

The lease is intentionally short-lived. Renewal means issuing a new signed lease with a later validity window and a higher generation.

Revocation and suspension are authority-side state transitions. A scanner that still holds an unexpired lease remains offline-verifiable until that lease expires; this is the intended trade-off of a local hot path. Immediate global revocation can be introduced later only by changing the lease expiry/refresh policy, not by adding provider calls to every scan.

## Responsibility split

### License Authority owns

- customer/license records;
- lifecycle state;
- issuance;
- renewal;
- suspension;
- revocation;
- billing-state normalization;
- signed license/lease generation;
- key rotation;
- authority audit trail.

### Billing Adapters own

- provider API calls;
- webhook verification;
- mapping provider events into normalized authority events.

### WITNESS Core owns

- local signature verification;
- repository binding;
- validity window checks;
- deterministic entitlement mapping;
- fail-closed execution gates.

## Deliberately out of scope for Gate 3

- Stripe integration;
- Paymob integration;
- subscription checkout;
- webhook endpoints;
- customer portal;
- hosted dashboard;
- server-side database implementation;
- private-key storage inside the CLI;
- changes to Production;
- billing-provider dependencies in the scan hot path.

Gate 4 can add a concrete persistence/service implementation only after this contract remains stable.
