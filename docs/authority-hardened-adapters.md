
# WITNESS Hardened Authority Adapters v1

This PR adds concrete deployment adapters for the existing Authority Persistence and Key-Management contracts. It does not change the Authority state machine, scanner authorization contract, or billing boundary.

## PostgreSQL persistence adapter

Module: services/license-authority/postgres-store.js

Adapter contract: witness-license-authority-postgres-adapter.v1

The adapter expects a pg-compatible pool injected by the deployment. WITNESS deliberately does not add a PostgreSQL driver to the published CLI package.

Transaction boundary:

~~~text
BEGIN
  |
READ COMMITTED
  |
per-license advisory transaction lock
  |
authority record + audit writes
  |
COMMIT
~~~

The advisory lock is keyed by licenseId and held for the PostgreSQL transaction lifetime. This prevents concurrent lifecycle/lease operations for the same license from observing and writing the same lease generation.

The adapter uses parameterized SQL only. It never interpolates license/customer values into SQL.

The schema of record is the ordered migration set in services/license-authority/migrations/ and services/billing/migrations/ (001_authority, 002_lease_orchestration, billing 001 and 002, then 003_least_privilege). The earlier draft services/license-authority/postgres-schema.sql drifted from it (audit key `id` instead of `audit_id`) and is retired: running it fails on purpose. Migrations are definitions only and are not executed by WITNESS, CI, or the CLI.

`003_least_privilege.sql` enables row level security with no policies on all five Authority and billing tables and revokes every privilege from PUBLIC, anon and authenticated. Only the Authority runtime, connecting server-side as the table owner (or a role with BYPASSRLS), can then read or write them. It fails closed if any table is missing. Run `verify_least_privilege.sql` (read-only) before and after; `rollback_003_least_privilege.sql` disables RLS but does not restore the broad grants. Not yet applied to or verified against the production database.

## Key provider adapter

Module: services/license-authority/pem-key-provider.js

Adapter contract: witness-license-authority-pem-key-provider.v1

The provider reads an Ed25519 PKCS#8 PEM key from a deployment-configured path outside the published WITNESS package.

On POSIX systems, the key file must not grant group/other permissions. The private key is held only inside the adapter closure and is never exposed through the signer or provider object.

The Authority Core receives only:

~~~text
{ kid, sign(bytes) }
~~~

KMS/HSM/remote-signing providers can replace this adapter later without changing Core.

## Support audit tuple

License verification failures now emit a machine-readable line on stderr:

~~~text
WITNESS LICENSE AUDIT { ... }
~~~

Schema: witness-license-support-audit.v1

The tuple includes exitCode 13, deterministic code, verification stage, a conservative signal, and only whitelisted safe details.

Examples include:
LICENSE_SIGNATURE_INVALID / signature-check-failed
LICENSE_REPO_MISMATCH / repository-binding-mismatch

A signature-check failure is evidence that the supplied envelope did not verify against the configured key. It is not, by itself, proof of malicious tampering; wrong key material or corruption can produce the same signal.

## Owner manual override boundary

The requested free/exceptional license flow is intentionally not embedded in this adapter PR.

The private signing key is a signing capability, not an owner identity. A CLI command that accepts --free solely because a key file is available would let any process with filesystem access mint exceptional licenses.

The safe next control-plane gate is therefore an Owner Authorization contract:

~~~text
Authenticated Owner
  |
Owner authorization assertion
  |
Manual Override command / UI
  |
Authority Core
  |
signed lease
~~~

That authorization must be independently auditable and fail closed. Stripe/Paymob remain outside this gate.

## Deployment status

Included:
- concrete PostgreSQL transactional adapter;
- concrete filesystem-backed Ed25519 key provider;
- adapter contract tests;
- migration definition;
- support-oriented license failure audit tuple.

Not included:
- automatic DB migration/execution;
- database credentials;
- KMS/HSM credentials;
- hosted authority service;
- Stripe/Paymob;
- webhook receivers;
- owner-authenticated manual override UI/CLI;
- production secrets.
