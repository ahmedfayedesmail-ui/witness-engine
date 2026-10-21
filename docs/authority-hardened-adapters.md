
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

The canonical schema lineage lives in services/license-authority/migrations/ and includes the Authority, lease orchestration, billing idempotency, and license fulfillment tables. The live billing runtime checks the required table set before it starts. Migrations are not executed automatically by WITNESS, CI, or the CLI. No production database is changed by this code change.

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
