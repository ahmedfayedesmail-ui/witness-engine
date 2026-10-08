# WITNESS Private Repository Checkout Contract v1

Status: IMPLEMENTED SERVICE BOUNDARY / NOT CUSTOMER-ENABLED

## Goal

Private repository checkout must use a GitHub App. WITNESS must never ask a customer to paste a personal access token into the browser or checkout form.

## Implemented service boundary

Service:
`services/billing/github-app-private-repository.js`

The service provides:

- short-lived HMAC-bound checkout state tied to opaque customerId, activationId and exact repository;
- GitHub App JWT generation using RS256;
- GitHub App installation lookup for the exact repository;
- application identity (`app_id`) verification;
- OAuth user authorization exchange with PKCE `code_verifier`;
- user-to-installation authorization verification;
- exact repository access verification through the user access token;
- rejection of public repositories on the private flow;
- repository-scoped installation access token creation;
- bounded exact verification-file reading through the installation token;
- exact challenge content verification;
- no return of GitHub user/installation access tokens in the proof artifact;
- state-bound PKCE transaction derivation;
- durable single-use replay guard contract for checkout state;
- returned proof explicitly carries customerId and activationId from the signed state.

## Provider flow

1. WITNESS issues a short-lived signed checkout state.
2. The browser is sent to the GitHub App installation URL carrying only that signed state.
3. The GitHub App must request the minimum repository permissions needed for verification.
4. WITNESS can build the GitHub App OAuth authorization URL with S256 PKCE and a signed state.
5. The server exchanges the authorization code using the App client secret and the original code verifier.
6. The server resolves the exact repository installation using a GitHub App JWT.
7. The server rejects spoofed installation IDs, wrong App IDs, suspended installations and mismatched repositories.
8. The server verifies that the authorized GitHub user is associated with the same installation and can access the exact repository.
9. The server requests an installation token scoped to the exact repository ID.
10. The server reads only the bounded verification file and compares it byte-for-byte with the issued challenge content.
11. The resulting proof contains only non-secret identifiers and an opaque hash reference.
12. The checkout state must be consumed exactly once through a durable atomic replay guard.

GitHub documents that GitHub App JWTs use RS256, installation tokens expire after one hour, installation access can be scoped to repository IDs, and the repository contents endpoint requires repository `Contents: read` permission for an installation token. GitHub also recommends validating setup/install callbacks through user authorization rather than trusting an `installation_id` query parameter alone.

Reference documentation:
- https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
- https://docs.github.com/en/rest/apps/apps
- https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
- https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app

## Least privilege

Required repository permissions for the implemented read-only path:
- Contents: Read-only
- Metadata: Read-only

No write, administration, issues, workflows, deployments, checks or organization write permission belongs in this checkout verification contract.

Repository installation should be restricted to the exact customer-selected repository where possible.

## Secret handling

Server-side only:
- GitHub App private key;
- GitHub App client secret;
- private checkout state signing secret;
- transient OAuth user access token;
- transient installation access token.

Never persist or include in evidence:
- OAuth access token;
- installation access token;
- client secret;
- private key;
- raw PKCE verifier;
- raw checkout state if durable storage is not explicitly required.

Persist only:
- opaque customerId / activationId;
- repository and installation identifiers;
- user identifier required for authorization evidence;
- proofId / content digest;
- timestamps and safe correlation metadata.

## Security failures

The service fails closed for:
- wrong installation ID;
- wrong GitHub App ID;
- suspended/uninstalled installation;
- wrong user-to-installation relationship;
- expired/invalid user authorization;
- insufficient repository access;
- repository mismatch;
- public repository submitted to the private flow;
- OAuth/API redirect;
- provider/network failure;
- invalid or substituted signed checkout state;
- invalid/substituted public challenge token;
- exact verification content mismatch;
- missing durable replay guard;
- replayed checkout state.

## Customer enablement gate

Code and local tests are not sufficient to claim private repository support.

Required before customer enablement:
1. Register the real WITNESS GitHub App.
2. Set least-privilege repository permissions.
3. Configure the exact production callback URL.
4. Enable user authorization during installation and PKCE-compatible callback handling.
5. Create an authorized controlled private test repository.
6. Exercise the full install -> authorize -> callback -> installation-token -> exact-file verification flow.
7. Record wrong-account, wrong-installation, revoked-app, insufficient-permission, replay/concurrency and repository-mismatch evidence.
8. Add the measured result to the compatibility/certification record.
9. Only then expose the private checkout customer route.

Until these gates are complete:

**Private repository checkout = NOT CUSTOMER ENABLED.**
## Runtime integration boundary

The runtime implementation has three server routes: start, Setup URL, and OAuth callback. The private checkout runtime uses the Authority PostgreSQL database directly and does not require Lemon Squeezy live billing readiness. Durable state stores the SHA-256 state hash, bounded correlation data, short-lived repository challenge token, installation binding, status and sanitized verification proof. It never stores GitHub OAuth access tokens, installation access tokens, client secrets, private keys or raw PKCE verifiers.

For the GitHub App flow, the real application must have user authorization during installation disabled so that a Setup URL is available. The Setup route treats the installation_id received from GitHub as an untrusted hint; the callback performs the full installation, user, repository and permission validation before repository verification.

The explicit customer enablement gate remains WITNESS_PRIVATE_CHECKOUT_MODE=enabled plus WITNESS_PRIVATE_CHECKOUT_CONFIRM=ENABLE_PRIVATE_CHECKOUT. These variables must remain unset until the real GitHub App and controlled private-repository end-to-end proof are complete.
