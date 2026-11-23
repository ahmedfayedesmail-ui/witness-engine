# WITNESS trust roots

WITNESS trusts two kinds of signed artifact. Each has a fixed trust root.

| Artifact | Trusted signer | Where the public key comes from |
|---|---|---|
| License (`witness-license.v1`) | Production WITNESS Authority | Built into the CLI: `PRODUCTION_LICENSE_PUBLIC_KEYS` in `src/trust-roots.js` |
| Public-site target grant (`witness-authorization.v2`, issuer `witness-authority`) | Production WITNESS Authority, after it verified ownership itself | Built in: `PRODUCTION_TARGET_GRANT_PUBLIC_KEYS` |
| Local target grant (`witness-authorization.v2`, issuer `local-installation`) | This WITNESS installation | `$WITNESS_HOME/install-grant-key.pem`, created on first use |

No key supplied on the command line, in an environment variable or inside the artifact itself can make a license "production" or a public-site grant valid.

## Current status: production keys not yet built in

Both built-in sets are **empty**. The authentic production Authority public keys were not available when this was written. The production private key lives only where the Authority signs: on Vercel, the Secret environment variable `WITNESS_AUTHORITY_KEY_PEM`; elsewhere, a file only the runtime can read (`WITNESS_AUTHORITY_KEY_FILE`). The repository has placeholder values only, and no published key set exists.

**Search on 2026-10-28.** I searched the repository and its git history (563 commits), both protected clones, the evidence folder, `~/.witness`, Desktop, Documents and Downloads, including the recovery bundles and briefs. I opened public material only:
- **Key ids:** the only non-empty one is `authority-live-1`, a fixture in `tests/live-activation-gate.test.js`.
- **Licenses:** every one found is a CI, lab or locally minted fixture (kids `ci-ephemeral`, `atlas-lab-2026`, `local-ephemeral`). None carries billing or Authority metadata, so none was issued by the production Authority.
- **One candidate public key:** `Desktop/WITNESS/witness-engine-phase2/.witness-vault/authority-public.pem` (Ed25519, SPKI SHA-256 prefix `51c87df4bb7f2c10`). It is **not added**, and the owner confirmed on 2026-10-28 that it is not the production Authority key. Its key id is blank, the vault is labelled local preparation only, and it verifies none of the licenses found. That vault also holds a private key file with group/other-readable permissions; it was not opened.

Production verification is therefore **unconfirmed**. `witness doctor` reports this as `trustRoots.productionVerification: "unconfirmed"`.

Until the keys are added:
- no license verifies as `production`;
- genuine Authority-signed licenses are refused unless development mode is on;
- no public-site grant validates, so public sites cannot be scanned.

Local targets work through local grants.

## Adding a production key

Never add a test, generated or locally minted key. Never commit or request a private key.

1. Derive the public key from the private key file, on the machine that holds it: `openssl pkey -in <key file> -pubout`. Do this before the key is stored as a Vercel Secret, which cannot be read back. Record `WITNESS_AUTHORITY_KEY_ID`.
2. Confirm the key out of band:
   - have the production Authority sign a fresh license or lease;
   - check that license against the derived public key on a separate machine;
   - check that the key id matches the artifact's `kid`.
3. Add the PEM under its kid, with a reviewed commit. Licenses go in `PRODUCTION_LICENSE_PUBLIC_KEYS`. The target-grant key goes in `PRODUCTION_TARGET_GRANT_PUBLIC_KEYS`, and should be a separate key from the license key (signing purpose `target-grant`).
4. For rotation, list both the old and new kid until every licensee has upgraded the CLI.

## Development mode

`WITNESS_UNLICENSED_DEV=1`, with exactly that value, lets any operator-supplied license key verify, so every plan and feature can be tested locally.

- **Stamped results:** results carry `trust: "UNLICENSED-DEV"`. That appears in the scan result, the `license.verified` evidence entry, `license verify` output and the HTML report banner. A stderr warning is printed once.
- **Creating a license:** `witness license dev-create --repo-url <github url> --output <dir> [--plan <plan>] [--addon <id>] [--days <1-90>]` writes a license marked `extensions.development: true` and `billingStatus: UNLICENSED-DEV`. It is signed with a throwaway key, and no Authority record, order or payment is created.
- **Production rejects development licenses:** a development license is refused outside development mode, and even when a production key signed it (`LICENSE_DEVELOPMENT_ONLY`).
- **No live systems:** live billing (`loadLiveBillingConfig`) and the production Authority runtime refuse to start while development mode is set.
- **Grants are unchanged:** development mode does not relax target authorization. Scope, origin, expiry and the grant trust model all apply.

## Target grants

**Local grants** (`witness target authorize-local`) are operator-attested.
- They cover only local or private targets: loopback, private and other restricted addresses, plus `.test` and `.local` hosts.
- They are signed by this installation's key.
- They prove only that this installation issued them. They carry `ownershipVerified: false`, and they verify only on the installation that issued them.

**Public-site grants** are issued only by the target-grant Authority (`services/target-grant-authority`).
- The Authority checks the HTTPS file or DNS TXT proof itself.
- It accepts public HTTPS targets on the default port only, re-checking that the addresses are public just before the fetch.
- It authenticates callers by bearer-token hash.
- Challenges are single-use and bound to the caller that created them.
- It rate-limits per caller and per origin.
- It writes token-free audit entries.

`witness target verify` and the dashboard now report a local ownership check (`witness-ownership-check.v1`) and do not issue a grant.

**Every grant is checked for:**
- a trusted issuer;
- issuer and target type;
- origin;
- issue and expiry times, with a maximum lifetime of 168 hours;
- scopes, which must be a subset of `read`, `safe-exploration`, `reproduction`.

Self-signed `witness-authorization.v1` grants are rejected (`GRANT_LEGACY_UNTRUSTED`); recreate them.

**Not deployed.** The target-grant Authority is not mounted under `api/` and has no production configuration. Exposing it is a separate decision.
