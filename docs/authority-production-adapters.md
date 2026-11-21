# WITNESS Production Authority Adapters v1

The Authority Core stays provider-neutral. Production infrastructure is supplied through two replaceable adapters:

```text
Authority Core
   ├── PostgreSQL persistence adapter
   └── signing key provider
```

## PostgreSQL persistence adapter

Implementation: `services/license-authority/postgres-store.js`

Contract: `witness-license-authority-persistence.v1`

Schema migration:

`services/license-authority/migrations/001_authority.sql`

The adapter provides:

- durable authority records in PostgreSQL;
- atomic transactions using `BEGIN` / `COMMIT` / `ROLLBACK`;
- per-license transactional advisory locking;
- monotonic `leaseGeneration` enforcement at the database write boundary;
- audit rows committed in the same transaction as the authority record;
- foreign-key protection so audit entries cannot outlive their authority record.

The adapter does not own billing state and does not call Stripe or Paymob.

The database should be private to the Authority deployment. Do not expose these tables through a public API.

## Signing key provider

Implementation: `services/license-authority/pem-key-provider.js`

Contract: `witness-license-authority-key-management.v1`

The provider:

- accepts only an operator-supplied local key path and public `kid`;
- loads an Ed25519 private key only inside the adapter;
- rejects group/other-readable key files;
- rejects key files that are not owner-readable;
- rejects oversized key files;
- rejects non-Ed25519 keys;
- returns only `{ kid, sign(bytes) }` to Authority Core;
- never places raw private key material in the Authority record, audit entry, or signed artifact.

The PEM provider is a deployment adapter, not the long-term KMS/HSM abstraction. A KMS/HSM adapter can replace it while keeping the same key-management boundary.

## Key rotation

Rotation is intentionally operational:

1. Provision the next Ed25519 key under a new `kid`.
2. Deploy the Authority with the new key path and `WITNESS_AUTHORITY_KEY_ID`.
3. Keep the corresponding public key available to WITNESS verifiers during the transition window.
4. Issue new licenses/leases with the new `kid`.
5. Remove the retired private key only after all operational and verification windows that depend on it have ended.

The Authority Core records the selected `kid`; it does not manage private keys or network key discovery.

## Runtime configuration

The production runtime requires:

- `WITNESS_AUTHORITY_DATABASE_URL`
- the signing key, from exactly one of:
  - `WITNESS_AUTHORITY_KEY_PEM`: the PEM text, for a host with no private filesystem, such as Vercel;
  - `WITNESS_AUTHORITY_KEY_FILE`: a file only the runtime can read.
- `WITNESS_AUTHORITY_KEY_ID`

The Node PostgreSQL driver, `pg`, is a dependency in `package.json`, pinned to 8.23.1. Only the Authority runtime loads it, when it starts.

Apply `001_authority.sql` to the Authority database before starting the production runtime.

## Evidence gates

The adapter gate is not considered complete from static inspection alone.

CI now verifies against a real PostgreSQL service:

- migration application;
- rollback of a failed transaction;
- durable read-after-write;
- concurrent lease issuance on one license produces unique sequential generations;
- stale generation writes are rejected.

Unit tests also verify the PEM provider's signing boundary and unsafe-file rejection.

No production database is modified by this repository test.
