# WITNESS closure register

2026-10-31. Continues [2026-10-30-master-product-audit.md](2026-10-30-master-product-audit.md) and [2026-10-30-commercial-packaging.md](2026-10-30-commercial-packaging.md). Where they disagree, this file is current.

- Repository: `D:\witness-workspace\phase-e-integration-review-20261023`, branch `feature/phase-e-process-mining`.
- Code as of `e2034b3`; this file is committed after it. Updated the same day after O3 was decided: the webhook signing key from a Vercel Secret environment variable, and `pg` declared (`8184d58`, sections 3 to 5).
- Nothing is pushed. This clone's `origin` is the protected local clone `D:\witness-workspace\witness-engine-audit`. The GitHub repository is the one in `package.json` (`ahmedfayedesmail-ui/witness-engine`).
- Nothing was deployed, published or sent. Nothing changed in DNS, Vercel, Lemon Squeezy, Resend, npm, prices or the trust roots.

## 1. Where it stands

Engineering. Verified by local tests:
- the claim check, end to end through the CLI (`tests/claim-check-e2e.test.js`);
- a Pro sale through the real webhook handler over HTTP, against a stand-in Lemon Squeezy API and in-memory stores:
  - the owner creates the checkout link;
  - the payment binds Lemon's customer and subscription;
  - the licence is signed and emailed;
  - a renewal extends it, and a cancellation cancels it;
- a test-mode licence is refused by the production trust root;
- a failed licence email is retried from the owner console.

Not closed:
- The webhook on Vercel. O3 is decided: Vercel, with the signing key in a Secret environment variable. `8184d58` reads the key from `WITNESS_AUTHORITY_KEY_PEM` and declares `pg` 8.23.1; it is tested locally, not on Vercel (section 3, Vercel).
- The PostgreSQL stores and migrations have not run against PostgreSQL.
- Nothing has run against Lemon Squeezy or Resend themselves.

Commercial launch: not ready.
- The production licence key set is empty.
- No rehearsal has run.
- The Resend domain is not set up.
- The refund policy now says what happens to a licence (O2, `d942dbd`). It is not published, and the owner has not reviewed the legal text.
- The live site still shows the old page.

| Offering | Status | Owner actions (section 2) |
|---|---|---|
| Free | READY AFTER SPECIFIC OWNER ACTIONS | O4 to O8, O12 |
| Pro, $499 per repository per month | READY AFTER SPECIFIC OWNER ACTIONS | O4 to O12 (O1 to O3 decided); then O13 to show the value |
| Enterprise Shield | DEFERRED / NOT PART OF THE INITIAL OFFERING | Not on sale (`availability: deferred`) |
| Protection Engine add-on | DEFERRED / NOT PART OF THE INITIAL OFFERING | Withdrawn; `witness protect` is part of Enterprise Shield |
| Claim Check pilot (founder-operated service) | READY AFTER SPECIFIC OWNER ACTIONS | O14 |

Free has no self-serve signup. The owner issues each Free licence (`witness-auth issue --free`), and that needs the Authority database. The published 0.9.1 has no licence code and runs without a licence. From the next release, Free needs a signed licence too.

## 2. Owner actions, in order

Each action says what to do, where, how, and when it is done.

Decided by the owner on 2026-10-31: O1 (the offer, confirmed as in code), O2 (refunds; implemented in `d942dbd`) and O3 (Vercel; implemented in `8184d58`). The signing key is not configured anywhere: it counts as set only after O10 step 2 answers 400 on the deployment that holds it.

What is left, at a glance; the steps and checks for each follow below.

| Action | Exact operation | Why it is necessary | Verified when |
|---|---|---|---|
| O4 Production licence key | Offline: `npm run ops:prepare-production-vault`, then `openssl genpkey -algorithm ed25519 -out <key path>`; choose a key id; add only the public PEM to `PRODUCTION_LICENSE_PUBLIC_KEYS` in `src/trust-roots.js`, in a reviewed commit | The production key set is empty, so no customer CLI accepts any licence outside development mode | `witness doctor` shows `productionVerification: "configured"`, and a licence signed with the key passes `witness license verify` with `WITNESS_UNLICENSED_DEV` unset |
| O5 CI and merge | Open a pull request from `feature/phase-e-process-mining` (pushed 2026-10-31, section 7) to `main` on GitHub; have a self-hosted runner with the labels `self-hosted`, `linux`, `x64` online; merge when green | Nothing on this branch has run on Linux, in CI or against PostgreSQL. Every CI job runs on a self-hosted runner, so without one the jobs wait | Every CI job is green, including the four PostgreSQL integration jobs, and the branch is merged |
| O6 Site | Approve a paid Vercel plan if the project is on Hobby; deploy the branch as a preview with the public-proof inputs, compare it with production, then merge or promote. If Vercel deploys `main` on its own, the O5 merge is this deployment | The live site still shows the withdrawn $999 add-on; Hobby is for non-commercial use | The live page shows "Request Pro access" and no "$2,498", and the refund policy shows version 1.1 |
| O7 Release | Set a version after 0.9.1 in `package.json` and `CHANGELOG.md`; run `npm run release:check` in CI or on Linux; tag `v<version>` on the merged commit and push the tag | The published 0.9.1 has no licence code, claims report or replay | `npm view @witness-engine/cli version` shows it, and `witness doctor` from it shows `productionVerification: "configured"` |
| O8 PostgreSQL | Create two databases: production, always on (a paid plan; section 2A), and rehearsal; apply the five migrations in order | It holds licences, leases, the audit trail, billing idempotency, fulfillment and refunds | `verify_least_privilege.sql` shows RLS on, no policies and no client privileges on every table, and `tests/postgres-least-privilege.integration.mjs` passes on a disposable database |
| O9 Licence email | Add the domain in Resend; add its two TXT records at Namecheap; ask Namecheap support before adding the `send` MX; create a sending key | The licence is emailed after payment; without a verified domain Resend refuses to send | Resend shows the domain verified, forwarded mail to support@witness-engine.com still arrives, and the O10 email arrives |
| O10 Rehearsal | Store the 13 rehearsal variables in the Vercel project (section 2A), with the rehearsal key as the Secret `WITNESS_AUTHORITY_KEY_PEM`; redeploy; create the Lemon Squeezy test-mode product, key and webhook (five events); buy with the test card; then refund the test payment in full | It is the only end-to-end check of payment, licence, email, refund and cancellation before a real charge | An unsigned POST answers 400 with a `LEMON_` code; the console shows the activation delivered; the email arrives; the licence is refused outside development mode; the console shows the refund; the activation shows cancelled after cancelling |
| O11 Live | Copy the product to live mode; create the live key and webhook (five events); replace the variables with live values and the production key; redeploy | Pro cannot be bought until then | Both preflights pass, the console's live-billing check is ok, the unsigned POST answers 400 on production, and the first real sale's licence verifies outside development mode |
| O12 Pricing copy | Approve copy that says how to get a Free licence and how to buy Pro; change `site/index.html` and `tests/commercial-legal-surface.test.js` together; deploy | The approved copy says nothing can be bought yet | The live page matches what can be bought |
| O13 Design partner | Register the claims of an application WITNESS did not build, get the expected values independently, run the claim check | No result yet comes from an application WITNESS did not build | Verdicts are checked against those values, with false contradictions and NOT DECIDED results recorded |
| O14 Pilot | Have the pilot templates reviewed, set the price, choose a target | It is the first revenue path that needs no checkout | A signed engagement and a delivered report |

**O1. Confirm the offer.** Done: the owner confirmed it on 2026-10-31, with no change to code or prices. The confirmation adds that Free is not described as self-service until self-service licensing works (the site's Free card says so since `d942dbd`), that real checkout waits for the launch checks, and that no price is called validated without customer evidence. What has been in code since `a4ac86a` (prices unchanged):
- Free: $0, one repository per licence, signed-out personas.
- Pro: $499 per repository per month. It adds signed-in personas (saved sessions).
- Enterprise Shield and the Protection Engine add-on: not on sale.
- Evidence signing and the claim check are on every plan. The audit suggested signing for Pro only.
- Free's public-repository rule is dropped.

Done when the owner confirms, or names a change. A change goes into `src/commercial-config.js`, the site and the Lemon Squeezy product together.

**O2. Decide refunds** (audit R6). Decided on 2026-10-31: (a). Done in `d942dbd`:
- a refund is recorded on the activation;
- after a full refund, a renewal payment is refused and nothing is issued, so the owner decides (cancel the subscription, or a manual override);
- a partial refund is recorded only;
- the licence already delivered stays valid until its `expiresAt`;
- the refund policy (version 1.1, section 3) and the terms say so.

Not verified against a real Lemon Squeezy refund (O10). The legal text still needs the owner's review.

Before the decision, a refund changed nothing in WITNESS. The delivered licence is an offline file, valid until its `expiresAt` (at most one billing period). The choices were:
- (a) A refund leaves the licence valid until `expiresAt`. No code is needed; say so in `site/refund-policy.html`. Recommended for the pilot.
- (b) A refund withdraws the licence. This needs a revocation check, which the offline CLI does not have.

Done when the decision is recorded and the refund policy page says what happens to the licence. The legal text needs the owner's review.

**O3. Decide where the webhook runs and where its signing key lives.** Decided on 2026-10-31: (a), Vercel.

Two things blocked a Vercel deployment; both are fixed in `8184d58`:
- The Authority runtime reads the signing key from a file (`WITNESS_AUTHORITY_KEY_FILE`, `services/license-authority/pem-key-provider.js`). A Vercel function has no such file unless the private key ships with the code, and it must not.
- The runtime loads `pg`, which `package.json` does not declare.

Something is deployed at `https://witness-engine.com/api/webhooks/lemonsqueezy`: a GET on 2026-10-31 was answered 405. Which commit and settings are live is not known.

The two options:
- (a) Vercel.
  - Engineering: read the key from a Secret environment variable. Vercel documents Secret values as write-only after saving.
  - Engineering: declare `pg` in `package.json`, pinned (8.23.1 was the latest 8.x on 2026-10-31). It would then install with the CLI too.
  - Whoever controls the Vercel project can then sign licences.
- (b) A machine the owner controls.
  - Engineering: a small Node `http` server around the handler. The handler uses `res.status()` and `res.json()`, which Vercel adds.
  - The key stays on that machine's disk. The owner runs TLS, uptime and patching.

Recommended: (a) for the pilot.

The owner chose (a) on 2026-10-31: the Authority signing key in a Secret environment variable, and `pg` pinned to 8.23.1. `8184d58` does both:
- the runtime reads the key from `WITNESS_AUTHORITY_KEY_PEM`; `WITNESS_AUTHORITY_KEY_FILE` stays for a host with a private filesystem, and setting both is refused;
- `package.json` declares `pg` 8.23.1.

It is tested locally (section 5), not deployed. Storing the key as a Secret and deploying are steps of O10 and O11.

**O4. Create the production licence key** (audit R1). Work offline, following `docs/trust-roots.md`, "Adding a production key".
1. Run `npm run ops:prepare-production-vault`. It creates the local vault folder and says where the private key goes.
2. Generate an Ed25519 key at the path it names: `openssl genpkey -algorithm ed25519 -out <key path>`. Its public half: `openssl pkey -in <key path> -pubout`.
3. Choose its key id. Confirm the key out of band, as that document says.
4. Add only the public PEM, under that id, to `PRODUCTION_LICENSE_PUBLIC_KEYS` in `src/trust-roots.js`, in a reviewed commit. Never add a test or rehearsal key.

The private key goes only to:
- the webhook: on Vercel, the Secret `WITNESS_AUTHORITY_KEY_PEM` (O11), stored from the key file as `docs/live-billing-activation.md`, Deployment on Vercel, says;
- the machine that runs `witness-auth`.

The owner's grant key is a separate key. It is used by `witness-auth grant --owner-key`, and its public half goes in `WITNESS_OWNER_PUBLIC_KEY`.

Done when both are true:
- `witness doctor` shows `productionLicenseKeys` of at least 1 and `productionVerification: "configured"`;
- with `WITNESS_UNLICENSED_DEV` unset, a licence the Authority signed with the new key passes `witness license verify --license <file> --repo-url <repository>`.

**O5. Push the branch and run CI.** The owner authorized the push on 2026-10-31. It goes to `ahmedfayedesmail-ui/witness-engine` as the new branch `feature/phase-e-process-mining`, without force, and this clone's `origin` stays as it is. What was pushed is in section 7. Left for the owner:
- open the pull request to `main`;
- have a self-hosted runner online (every job in `ci.yml` runs on `[self-hosted, linux, x64]`);
- merge.

Pushing a branch starts no GitHub workflow: `ci.yml` runs on pushes to `main` and on pull requests, and `publish.yml` on `v*` tags.

Vercel may still act on the push. The live homepage is byte for byte `site/index.html` of GitHub's `main` (`9f022cc`), so production is deployed from `main`; whether through Vercel's Git integration was not checked. If the project is connected:
- the pushed branch gets a preview deployment; Standard Protection keeps preview URLs private and leaves production as it is;
- **merging into `main` deploys production**, so the merge is also O6's deployment and needs the same approval.

Done when CI is green and the branch is merged. Green includes CI's four PostgreSQL integration jobs: authority adapter, billing idempotency, fulfillment and lease orchestration. The 7 local failures (section 5) are expected to pass there; this is not verified.

**O6. Deploy the approved site copy** (audit R10).

Where it stands:
- On 2026-10-31, witness-engine.com (Vercel, `Last-Modified` 2026-10-29) still served the old page: the Protection Engine Add-on and a $2,498 total.
- The owner approved the new copy in chat on 2026-10-30 (`b3168f5`, `801adab`, `557857a`). Deployment was not authorized.

Steps:
1. Check that the Vercel plan allows commercial use.
2. Deploy the merged branch as a Vercel preview. The build (`scripts/build-vercel-public-proof.mjs`) needs a signed public proof: `WITNESS_PUBLIC_PROOF_JSON`, `_FILE` or `_URL`, and `WITNESS_PUBLIC_PROOF_PUBLIC_KEY` or `_FILE`.
3. Compare the preview with production, then promote it.

If the Vercel project deploys `main` on its own (O5), do steps 1 to 3 on the pull request's preview before merging, because the merge itself deploys production.

The new webhook handler ships with the site. Without billing settings it answers every delivery with 500; no checkout link exists yet.

Done when the live page shows "Request Pro access" and no "$2,498".

**O7. Release** (audit R3), after O4 and O5.
1. Set a version after 0.9.1 in `package.json` and `CHANGELOG.md`.
2. Run `npm run release:check` (tests, `pack:check`, `doctor`) on Linux or in CI. On this Windows machine, 7 tests fail for environment reasons.
3. Tag the merged commit `v<version>` and push the tag. `.github/workflows/publish.yml` publishes to npm on `v*` tags.

Done when `npm view @witness-engine/cli version` shows the new version, and `npx -p @witness-engine/cli@<version> witness doctor` shows `productionVerification: "configured"`. From this release, Free needs a licence too (O8, O12).

**O8. Provision PostgreSQL** (audit R8). Set up two databases, production and rehearsal. Each must be reachable over TLS from the webhook host and from the machine that runs `witness-auth`.

Apply the migrations as the role that will own the tables, in this order:
1. `services/license-authority/migrations/001_authority.sql`
2. `services/license-authority/migrations/002_lease_orchestration.sql`
3. `services/billing/migrations/001_billing_idempotency.sql`
4. `services/billing/migrations/002_license_fulfillment.sql`
5. `services/license-authority/migrations/003_least_privilege.sql`, with `verify_least_privilege.sql` run before and after it.

WITNESS never applies migrations itself. The runtime connects as the table owner, or as a role with `BYPASSRLS`.

Done when both are true:
- `verify_least_privilege.sql` shows `rls_enabled = true`, `policies = 0` and empty `client_privileges` for every table.
- `tests/postgres-least-privilege.integration.mjs` passes against a disposable database. CI does not run it. Run it the way CI runs the other four: `npm install --ignore-scripts --no-save pg@8`, then `node ./tests/postgres-least-privilege.integration.mjs` with `WITNESS_AUTHORITY_DATABASE_URL` set to the disposable database.

Never run the integration tests against production.

**O9. Set up the licence email domain** (Resend, with DNS at Namecheap).

Today witness-engine.com uses Namecheap BasicDNS:
- MX: `eforward1` to `eforward5.registrar-servers.com` (Namecheap email forwarding);
- root SPF: `v=spf1 include:spf.efwd.registrar-servers.com ~all`;
- no `resend._domainkey`, no `send` record and no `_dmarc`.

Resend's Namecheap guide adds three records, with the values copied from the Resend dashboard:
- TXT `resend._domainkey` (DKIM);
- TXT `send` (SPF);
- MX `send` (priority 10), entered under Mail Settings, Custom MX.

Namecheap says its free Email Forwarding cannot be used together with another email service. It does not say whether forwarding survives a switch to Custom MX. So:
1. Record the current Mail Settings and every forwarding alias.
2. In Resend, add the domain. In Namecheap Advanced DNS, add the two TXT records; they do not change mail routing.
3. Before changing Mail Settings, ask Namecheap support whether the `send` MX can be added while Email Forwarding keeps working. Leave the nameservers, the root MX and the root SPF as they are.
4. After any Mail Settings change, send mail from outside to a forwarded address (support@witness-engine.com) and confirm it arrives. If it does not, restore the recorded settings.
5. Create a Resend sending key. Set `WITNESS_EMAIL_PROVIDER=resend`, `WITNESS_RESEND_API_KEY` and `WITNESS_LICENSE_EMAIL_FROM` on the webhook host and the console machine. The email sets no reply-to, so the From address should be one that forwards.

Done when all of these are true:
- Resend shows the domain verified (this can take up to 72 hours);
- `nslookup -type=TXT resend._domainkey.witness-engine.com` returns the key;
- forwarded mail still arrives;
- the O10 email arrives.

DMARC is optional; Resend lists it as a step after verification.

**O10. Deploy the webhook and rehearse a Pro sale in Lemon Squeezy test mode** (audit R5), after O3, O8 and O9.
1. Deploy with the rehearsal environment in `docs/live-billing-activation.md`, "Rehearsal":
   - the rehearsal database;
   - a rehearsal key whose id starts with `rehearsal-`, never the production key, stored as the Secret `WITNESS_AUTHORITY_KEY_PEM` from its file: `vercel env add WITNESS_AUTHORITY_KEY_PEM <environment> --sensitive < <rehearsal key file>`;
   - test-mode Lemon Squeezy values.
2. Run `curl -s -X POST https://<rehearsal-host>/api/webhooks/lemonsqueezy`.
   - Expected: 400 with a `LEMON_` code. The settings, the key and `pg` loaded, and the request was refused at the signature check, before the database.
   - A 500 means missing settings, a key that is not an Ed25519 private key, or `pg` missing from the function. The server log names the code.
   - An HTML page or a 401 means Vercel Deployment Protection covers the URL. It would also block Lemon Squeezy.
3. In Lemon Squeezy test mode, create:
   - a Pro product with a $499 monthly subscription variant in USD (the webhook accepts USD only);
   - a test-mode API key;
   - a webhook to `https://<rehearsal-host>/api/webhooks/lemonsqueezy`, with a signing secret and only `subscription_created`, `subscription_payment_success`, `subscription_cancelled`, `subscription_payment_refunded` and `order_refunded`.

   Note the store id and the variant id.
4. Sign a grant with `witness-auth grant --scope checkout:create ...`. In `witness-auth console`, with the rehearsal settings, create a checkout for the owner's own email and a repository the owner controls. Pay with the test card 4242 4242 4242 4242.

Done when all of these are true:
- the console shows the activation delivered;
- the licence email arrives;
- with `WITNESS_UNLICENSED_DEV` unset, `witness license verify` refuses the licence (no production trust root holds a rehearsal key);
- after the test payment is refunded in full in Lemon Squeezy, the console shows the refund on the activation and the "fully refunded" health note;
- after the test subscription is cancelled, the activation shows cancelled.

**O11. Go live**, after O10.
1. In Lemon Squeezy:
   - use "Copy to Live Mode" on the product;
   - create a live API key;
   - create a live webhook to `https://witness-engine.com/api/webhooks/lemonsqueezy`, with its own secret and the same five events;
   - note the live Pro variant id.
2. Set the production environment in `docs/live-billing-activation.md`:
   - `WITNESS_BILLING_MODE=live` and `WITNESS_LIVE_ACTIVATION_CONFIRM=ENABLE_LIVE_BILLING`;
   - the live Lemon Squeezy values;
   - the Resend settings;
   - the production database;
   - the production key, replacing the rehearsal key in `WITNESS_AUTHORITY_KEY_PEM` (a Secret is replaced, not read: `vercel env update`).

Done when all of these are true:
- `npm run ops:post-launch-preflight` and `witness billing live-preflight --confirm-live` pass;
- the console's live-billing check is ok;
- the O10 step 2 check answers 400 on production;
- the first real sale's licence verifies outside development mode and shows delivered.

**O12. Update the pricing copy**, after O8 (Free licences can be issued) and O11 (Pro can be bought). The approved copy says nothing can be bought yet.
1. The owner approves copy that says how to get a Free licence and how to buy Pro.
2. Change `site/index.html` and `tests/commercial-legal-surface.test.js` together.
3. Deploy as in O6.

**O13. First design partner** (audit R11).
1. Pick an application WITNESS did not build, at a private address or in the customer's CI.
2. Register the claims before the run, and get the expected values independently.
3. Run the claim check.

Done when the verdicts are checked against those values, and false contradictions and NOT DECIDED results are recorded.

**O14. Claim Check pilot.**
- Have the templates reviewed (`D:\witness-workspace\pilot-launch-20261029\DECISION.md`, sections 5 and 12).
- Set the price. `OFFER.md` says $1,500; `PRODUCT-REALITY-AUDIT-20261030.md` recommends $750.
- Choose a target at a private address, or a customer build run locally.
- Disclose that outputs carry `UNLICENSED-DEV` until O4.

The pilot is invoiced as a service. It is not sold through the licence checkout.

**Optional: a `www` record.** `www.witness-engine.com` does not resolve today, and the site does not link to it. To add it: in Vercel, Domains, add `www`, then create the record Vercel shows at Namecheap.

## 2A. The smallest viable production setup, and the rehearsal before it

Nothing below exists yet. Each piece is the least a first Pro sale needs; nothing is added for its own sake.

| Piece | Smallest viable choice | Cost (providers' pages, 2026-10-31) | Owner checkpoint |
|---|---|---|---|
| Site and webhook | The existing Vercel project: one deployment serves `site/` and `api/webhooks/lemonsqueezy.js` | Hobby is for non-commercial, personal use; Pro is $20 per seat per month | A paid plan, if the project is on Hobby |
| Production database | One PostgreSQL database, always on, over TLS, reachable from Vercel and from the owner's machine. WITNESS uses no Supabase feature, so any such host works | Supabase Free pauses a project after 1 week of inactivity, and a paused database would fail every webhook delivery. Supabase Pro is from $25 a month | A paid plan |
| Rehearsal database | A second, separate database. Supabase Free (2 active projects) is enough if it is unpaused before the rehearsal | $0 | No |
| Signing keys | The production key (O4) and a rehearsal key with an id starting `rehearsal-`. Each is an Ed25519 PEM stored from its file as the Secret `WITNESS_AUTHORITY_KEY_PEM` | $0 | Custody is the owner's |
| Payments | The existing Lemon Squeezy store: one Pro product with one $499 monthly USD variant, and one webhook with five events | 5% + 50¢ per transaction | Live mode is O11 |
| Licence email | Resend Free, on witness-engine.com | $0 up to 3,000 emails a month, 100 a day | The DNS change (O9) |
| Owner console | `witness-auth console` on the owner's machine, loopback only | $0 | — |

Fixed cost, if the project is not already on paid plans: $45 a month (Vercel Pro and Supabase Pro), plus Lemon Squeezy's fee on each sale. Nothing else is needed: no Redis, no vector database, no analytics, no second payment provider or identity system.

**Vercel environment variables** (Production environment), for O10 and then O11:

| Variable | Type | Rehearsal (O10) | Live (O11) |
|---|---|---|---|
| `WITNESS_BILLING_MODE` | Config | `rehearsal` | `live` |
| `WITNESS_REHEARSAL_CONFIRM` | Config | `ENABLE_TEST_MODE_REHEARSAL` | removed |
| `WITNESS_LIVE_ACTIVATION_CONFIRM` | Config | not set | `ENABLE_LIVE_BILLING` |
| `WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET` | Secret | the test-mode webhook's secret | the live webhook's secret |
| `WITNESS_LEMONSQUEEZY_API_KEY` | Secret | test-mode key | live key |
| `WITNESS_LEMONSQUEEZY_STORE_ID` | Config | store id | store id |
| `WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID` | Config | test-mode variant | live variant |
| `WITNESS_EMAIL_PROVIDER` | Config | `resend` | `resend` |
| `WITNESS_RESEND_API_KEY` | Secret | sending key | sending key |
| `WITNESS_LICENSE_EMAIL_FROM` | Config | a forwarded address at witness-engine.com | the same |
| `WITNESS_AUTHORITY_DATABASE_URL` | Secret | the rehearsal database | the production database |
| `WITNESS_AUTHORITY_KEY_PEM` | Secret | the rehearsal key | the production key |
| `WITNESS_AUTHORITY_KEY_ID` | Config | `rehearsal-<id>` | the production key id |

Not set: `WITNESS_AUTHORITY_KEY_FILE`, the Enterprise variant ids and `WITNESS_UNLICENSED_DEV`. The site build also needs the public-proof inputs (O6). A changed variable reaches the function only in a new deployment, so redeploy after each change.

**The owner's machine**, for `witness-auth console`:
- the same database, key id and billing mode;
- the key itself, as a file (`WITNESS_AUTHORITY_KEY_FILE`) or as `WITNESS_AUTHORITY_KEY_PEM`;
- `WITNESS_OWNER_PUBLIC_KEY`;
- the Lemon Squeezy API key, store and variant, for checkout links;
- the Resend settings, to retry an email.

**Where the rehearsal runs.** On the Production environment of the same project, before O11. This needs no second project, and no bypass of Vercel Deployment Protection, which can cover preview URLs and would also block Lemon Squeezy. Deployment Protection must not cover the production domain: the "All Deployments" scope does, and Lemon Squeezy could not reach the webhook. Standard Protection does not. The rehearsal is safe because:
- nothing can be bought until O11;
- in rehearsal mode the webhook accepts only test-mode objects;
- a rehearsal licence is refused by the production trust root.

O11 then replaces the variables and redeploys.

## 3. Integrations

All pages were read on 2026-10-31. Costs come from the providers' pricing pages that day.

Sources:
- https://docs.lemonsqueezy.com/help/webhooks/webhook-requests
- https://www.lemonsqueezy.com/pricing
- https://resend.com/docs/knowledge-base/namecheap
- https://resend.com/docs/dashboard/domains/introduction
- https://resend.com/pricing
- https://www.namecheap.com/support/knowledgebase/article.aspx/308/2214/how-to-set-up-free-email-forwarding
- https://www.namecheap.com/support/knowledgebase/article.aspx/322/2237/how-can-i-set-up-mx-records-required-for-mail-service/
- https://vercel.com/docs/plans/hobby
- https://vercel.com/docs/functions/runtimes/node-js
- https://vercel.com/docs/environment-variables/sensitive-environment-variables

### GitHub
- Why it is needed:
  - the source;
  - CI, with PostgreSQL service containers;
  - npm publishing on `v*` tags (OIDC);
  - the licence binds a GitHub repository URL.
- What existed: `.github/workflows/ci.yml`, `publish.yml` and `real-world-corpus-juice-shop-proof.yml`.
- What changed: nothing under `.github/` since the audit (`9f991b8`).
- Tested: the full suite, locally. No CI run (the brief forbids it); nothing pushed.
- Unverified: CI on this branch, and the publish workflow since 0.9.1.
- Owner actions: O5, O7.
- Ongoing cost: none added.

### PostgreSQL (Supabase or another host)
- Why it is needed: it is the Authority database. It holds licences, leases, the audit trail, billing idempotency and fulfillment. The webhook and the owner console both use it.
- What existed:
  - Authority migrations 001 to 003 (`services/license-authority/migrations/`, with a rollback and `verify_least_privilege.sql`);
  - billing migrations 001 and 002;
  - the PostgreSQL stores;
  - five `tests/postgres-*.integration.mjs`.
- About Supabase: it is only a possible host. WITNESS uses no Supabase API, auth or storage. Migration 003 revokes Supabase's `anon` and `authenticated` roles where they exist.
- What changed:
  - no migration;
  - the fulfillment store finds an activation by its bound subscription (`record->'providerAccount'`). No index covers it, which is acceptable at pilot volume;
  - the stores list bounded rows for the console.
- Tested: in-memory stores and stand-ins only. The PostgreSQL integration tests need a database and were not run.
- Unverified: every query against PostgreSQL, the migrations, and migration 003 in production.
- Owner actions: O8. O5 runs four of the integration tests.
- Ongoing cost: depends on the host, which is not chosen.

### Vercel
- Why it is needed: it hosts the site and the Lemon Squeezy webhook function. The project is `witness-engine-sales` (`docs/operational-launch-gates.md`).
- What existed: `vercel.json` (build `scripts/build-vercel-public-proof.mjs`, output `site`, security headers).
- Live on 2026-10-31:
  - `witness-engine.com` resolves to 76.76.21.21. It answers `Server: Vercel`, `Last-Modified` 2026-10-29, with the old page.
  - `www.witness-engine.com` does not resolve.
  - `GET /api/webhooks/lemonsqueezy` answers 405, so a function is deployed there. Its commit and settings are unknown. Nothing was POSTed to it.
- What changed:
  - the site copy (`b3168f5`, `801adab`, `557857a`; approved, not deployed);
  - the handler's status codes (`e558a9d`).
- Tested: the site tests 4/4, and the handler over local HTTP.
- Defects for a deployment, found 2026-10-31 and fixed in `8184d58` after O3 was decided:
  - `pg` was not in `package.json`, and no lockfile is committed, so Vercel's install would not have added it. It is now declared, pinned to 8.23.1.
  - The signing key was read only from `WITNESS_AUTHORITY_KEY_FILE`, a path a Vercel function does not have. It is now read from the Secret environment variable `WITNESS_AUTHORITY_KEY_PEM`.
- Unverified:
  - That Vercel's build puts `pg`, which the runtime loads with `import('pg')`, into the function, and how Vercel stores the multi-line key. O10 step 2 shows both.
  - The raw body. The handler reads the request stream and never `req.body`, which Vercel's Node runtime computes only when it is read. Not checked on a deployment.
  - Which plan the project is on. Vercel limits Hobby to non-commercial, personal use, and this is a sales site.
- Owner actions: O6, O10, O11 (O3 decided 2026-10-31).
- Ongoing cost: Pro is $20 per developer seat per month, if the project is on Hobby today.

### Domain and DNS (Namecheap; Cloudflare not used)
- Why it is needed: the site's address, and the authentication of the licence email.
- What existed, read 2026-10-31:
  - nameservers `dns1` and `dns2.registrar-servers.com` (Namecheap BasicDNS);
  - `A @ 76.76.21.21`;
  - MX `eforward1` to `eforward5.registrar-servers.com` (priorities 10, 10, 10, 15, 20);
  - TXT `v=spf1 include:spf.efwd.registrar-servers.com ~all`;
  - no `_dmarc`, `resend._domainkey`, `send` or `www` record.
- What changed: nothing.
- Unverified: whether Namecheap email forwarding keeps working beside the `send` MX that Resend needs (O9).
- Not added: Cloudflare. Moving the nameservers would put the working site and the forwarding at risk, for no gain.
- Owner action: O9.
- Ongoing cost: none.

### Lemon Squeezy
- Why it is needed: it is the owner's existing Merchant of Record. It handles checkout, subscription billing, tax, chargebacks and payouts. It is kept; there is no other payment provider.
- What existed: the webhook, the adapter (HMAC over the raw body, live subscription lookup), fulfillment, idempotency and the live activation gate.
- What changed, 2026-10-31:
  - a first purchase binds Lemon's customer and subscription to the activation (`eaa6347`);
  - the Enterprise variant ids are optional (`eaa6347`);
  - the handler's status codes (`e558a9d`);
  - the owner console creates the checkout through the API (`43f6ed0`);
  - a test-mode rehearsal (`20608c2`);
  - the events WITNESS does not act on are documented (`docs/live-billing-activation.md`).
- Tested:
  - signed events through the real handler over HTTP, with a stand-in Lemon Squeezy API and in-memory stores;
  - a test-mode licence refused by the production trust root.
- Works in those tests: the checkout link, payment, binding, subscription lookup, licence, email, renewal and cancellation.
- Unverified: the store, products, variants, API keys and webhooks at Lemon Squeezy, in test mode and live. No purchase of any kind has run.
- Not handled:
  - refunds are recorded since `d942dbd` (O2), and the licence stays valid until `expiresAt`. No event in Lemon's event list names a chargeback, so nothing records one;
  - `subscription_payment_failed` and `subscription_expired`: nothing to do;
  - `subscription_resumed`: needs a manual override.
- Owner actions: O2, O10, O11.
- Ongoing cost: 5% + 50¢ per transaction ($25.45 of a $499 payment), with no monthly fee. Lemon Squeezy says sales outside the US may carry small additional fees.

### Resend
- Why it is needed: it emails the signed licence after payment.
- What existed: `services/billing/resend-delivery.js` (HTTPS, the delivery id as idempotency key, the licence as attachment).
- What changed: the owner console can retry a failed licence email with a one-time `license:deliver` grant (`e2034b3`).
- Tested: with a stand-in `fetch` and a memory sink. No real send.
- Unverified: the domain, the sending key and deliverability.
- Owner action: O9.
- Ongoing cost: none at pilot volume. The Free plan sends 3,000 emails a month, at most 100 a day, for 3 domains. Pro is $20 a month for 50,000.

### Authentication
- Customers have no accounts. A licence is an offline signed file bound to one repository.
- The owner signs Ed25519 grants that are:
  - short-lived (at most 15 minutes) and one-time;
  - limited to one scope per console action: `owner:read`, `checkout:create` or `license:deliver`. Issuance takes `license:issue` with `manual-override`;
  - verified by the server.

  The console serves loopback only.
- Tested: `tests/owner-console.test.js`, `owner-checkout`, `owner-delivery` and `owner-auth-manual-override`. They show that:
  - missing, mis-scoped, mixed, expired, foreign and unknown-key grants are refused;
  - replays are refused;
  - the console refuses to start off loopback.
- Not added: Clerk. There is no customer identity to hold, and it would be a second identity system to keep in step with the owner keys.
- Ongoing cost: none.

### Analytics and monitoring (PostHog, Sentry): not added
- The engine sends no telemetry, and the site loads no analytics script (checked 2026-10-31).
- How failures in the paid path show today:
  - Lemon Squeezy retries a webhook that is not answered 200, three more times, about 5, 25 and 125 seconds later;
  - the webhook logs each refusal code;
  - the console's health check shows failed licence emails.
- The gap:
  - A payment whose webhook never succeeded leaves the activation `prepared`, which looks like an unpaid link.
  - Vercel keeps runtime logs for 1 hour on Hobby and 1 day on Pro.
  - At pilot volume the owner checks each sale in the console (O11). Revisit monitoring when sales outgrow that.

### Upstash Redis, Pinecone: not added
- Idempotency and replay protection are PostgreSQL transactions and the console's append-only log. An unsigned webhook is refused at the signature check, before the database.
- No feature needs vector search.

## 4. Register

| Item | State | Evidence |
|---|---|---|
| The 5 tests failing from 2026-11-01, and 5 more found at later clocks | DONE AND VERIFIED | `22ac2a6`. At `e2034b3` the suite gives the same result at 2026-11-01, 2026-12-05, 2027-06-01 and 2028-01-01 as at the real clock (section 5) |
| A relative manual-override expiry counted from `Date.now()`, not from the Authority clock | DONE AND VERIFIED | `22ac2a6`; `tests/authority-issuance-bounds.test.js` |
| Decisions read results only from bundles that bind them; `decision-verify --bundle` | DONE AND VERIFIED | `748d429` |
| The Claim Check customer workflow, through the CLI | DONE AND VERIFIED | `cb69363`; `tests/claim-check-e2e.test.js` |
| What is on sale, the Free/Pro boundary, `witness protect` under Enterprise Shield | DONE AND VERIFIED | `a4ac86a` |
| The owner console, with server-side one-time grants | DONE AND VERIFIED (in-memory stores) | `ccc54bd`; `tests/owner-console.test.js` |
| A first purchase binds Lemon's customer and subscription (audit section 7 question) | DONE AND VERIFIED (in tests) | `eaa6347`; `tests/lemon-provider-binding.test.js` |
| The live gate no longer requires the Enterprise variant ids | DONE AND VERIFIED | `eaa6347`; `tests/live-activation-gate.test.js` |
| Direct webhook handler tests (R7); 409 or 502 when a retry can pass | DONE AND VERIFIED | `e558a9d`; `tests/lemon-squeezy-webhook-handler.test.js` |
| An expired licence is refused (R17, expiry part) | DONE AND VERIFIED | `22ac2a6`; `tests/license.test.js` |
| Free's unenforced limits and public-repository rule removed (R16) | DONE AND VERIFIED | `a4ac86a` |
| Supported topologies documented (R9) | DONE AND VERIFIED | `cb69363`; `docs/claim-check.md`. Matching the first customer to one is O13 |
| The owner creates the checkout link (R4) | IMPLEMENTED BUT NOT FULLY VERIFIED | `43f6ed0`; stand-in Lemon Squeezy API only |
| Test-mode rehearsal path (R5) | IMPLEMENTED BUT NOT FULLY VERIFIED | `20608c2`; the rehearsal itself is O10 |
| Failed licence email retry | IMPLEMENTED BUT NOT FULLY VERIFIED | `e2034b3`; no real Resend send |
| PostgreSQL stores, console lists, migrations | IMPLEMENTED BUT NOT FULLY VERIFIED | In-memory and stand-in tests only; O5, O8 |
| Site copy (R10) | IMPLEMENTED BUT NOT FULLY VERIFIED | Approved 2026-10-30; not deployed (O6) |
| The webhook on Vercel: the signing key from a Secret environment variable, `pg` 8.23.1 declared (O3 decided 2026-10-31) | IMPLEMENTED BUT NOT FULLY VERIFIED | `8184d58`; `tests/authority-key-from-environment.test.js`. Not deployed: the raw body, the function's `pg` and the stored key are checked in O10 |
| Refunds recorded; a full refund stops automatic renewal (O2) | IMPLEMENTED BUT NOT FULLY VERIFIED | `d942dbd`; `tests/lemon-refund.test.js`. No real Lemon Squeezy refund; O10 refunds the test payment |
| The offer (O1) and the refund decision (O2) | DONE AND VERIFIED | Decided by the owner on 2026-10-31. The offer is what `src/commercial-config.js` and the site say; the refund text is in `d942dbd`, not published (O6) |
| Production key (R1), CI and merge, release (R3), site deployment, pilot templates and price | OWNER ACTION REQUIRED | O4 to O7, O14 |
| Production and rehearsal PostgreSQL, webhook host, Resend domain and DNS, Lemon Squeezy test-mode and live setup (R8) | EXTERNAL INFRASTRUCTURE REQUIRED | O8 to O11 |
| A claim check on an application WITNESS did not build; the false-contradiction rate; the Pro and pilot prices | CUSTOMER VALIDATION REQUIRED | O13, O14 |
| Multi-role claims on a real application (R14) | CUSTOMER VALIDATION REQUIRED | Part of Enterprise Shield; deferred with it |
| Enterprise Shield extras: an independent source adapter (R12); Warn mode, audited exceptions and the critical-workflow fold-in (the rest of R13) | DEFERRED WITH REASON | Nothing only Enterprise Shield includes is L4; not on sale |
| The Protection Engine as a separate product | DEFERRED WITH REASON | Withdrawn and folded into Enterprise Shield (`a4ac86a`) |
| Withdrawing a licence already delivered, after a refund or a chargeback | NO LONGER REQUIRED | O2: the licence stays valid until its expiry; the offline CLI has no revocation check |
| `subscription_resumed`; a buyer who lost the email or gave a wrong address | DEFERRED WITH REASON | A manual override is enough at pilot volume |
| Process mining, deep behaviour, collision expansion, the proof programmes, the Stripe adapter, the dashboard, new detectors (packaging section 9) | DEFERRED WITH REASON | Frozen until a paying customer asks; code and tests kept |
| Removing `src/replay.js`, `src/provider-webhook-defense.js` and the Stripe adapter (R18) | DEFERRED WITH REASON | An owner decision; frozen meanwhile |
| EXP-01 (`--explore` crash), hardening residuals (HD-08 to HD-12) | DEFERRED WITH REASON | Recorded in `MASTER_EXECUTION_STATUS.md`. The claim check workflow does not use `--explore`, and customer runs use `--get-policy declared-only` |
| Binding a checkout to a pre-created Lemon Squeezy customer | NO LONGER REQUIRED | Replaced by binding on the first event (`eaa6347`) |
| The `witness serve` owner panel in production | NO LONGER REQUIRED | Replaced by `witness-auth console` (`ccc54bd`) |
| The Enterprise and Enterprise + Protection variant ids before the first sale | NO LONGER REQUIRED | Optional since `eaa6347` |
| Clerk, Upstash Redis, Pinecone, PostHog, Sentry, Cloudflare, another payment provider | NO LONGER REQUIRED | Section 3 |

## 5. Tests

| Run | Result |
|---|---|
| Full suite at `e2034b3`, real clock (06:42:59Z to 06:45:23Z) | 1020 tests: 1012 pass, 7 fail, 1 skip |
| The same suite, clock moved to 2026-11-01T01:00Z, 2026-12-05T01:00Z, 2027-06-01T00:00Z and 2028-01-01T00:00Z (until 06:55:11Z) | Each run: 1020 tests, 1012 pass, 7 fail, 1 skip; the same 7 |
| Focused runs before each commit: `eaa6347`, `e558a9d`, `43f6ed0`, `20608c2`, `e2034b3` | 114/114; 61/61; 220/220; 8/8 then 170/170; 5/5 then 205/205 |
| Previous full suite, at `ccc54bd` | 985 tests: 977 pass, 7 fail, 1 skip |
| After O3: focused run of the key, gate, runtime, webhook and owner-console tests (13 files), before `8184d58` | 85/85 |
| After O3: full suite, the tree of `8184d58`, real clock (08:23:04Z to 08:27:11Z) | 1029 tests: 1021 pass, 7 fail, 1 skip; the same 7 |
| After O2: billing, console and site tests (19 files), before `d942dbd` | 125/125 |
| After O2: full suite, the tree of `d942dbd` and this file, real clock (09:30:13Z to 09:34:21Z) | 1036 tests: 1028 pass, 7 fail, 1 skip; the same 7 |

The 7 failures are the same in every run:
- 5 symlink-rejection tests fail with EPERM, because this Windows account cannot create symlinks;
- 2 dashboard tests fail with `LICENSE_REPO_BINDING_UNAVAILABLE`, because this clone's `origin` is a `file://` URL.

New test files since `ccc54bd`:
- `tests/lemon-provider-binding.test.js`;
- `tests/owner-checkout.test.js`;
- `tests/billing-rehearsal.test.js`;
- `tests/owner-delivery.test.js`;
- `tests/authority-key-from-environment.test.js` (after O3; the real `pg` Pool, never connected);
- `tests/lemon-refund.test.js` (after O2).

`tests/lemon-squeezy-webhook-handler.test.js` was extended; after O3, `tests/pem-key-provider.test.js` and `tests/live-activation-gate.test.js` too.

Not run: the PostgreSQL integration tests, CI, Linux and macOS, and any call to Lemon Squeezy or Resend.

Raw outputs are in `D:\tmp\witness-closure-20261030\` (`final-suite-real.txt`, `final-suite-at-*.txt`).

## 6. Not verified

- Lemon Squeezy itself: the store, products, variants, API keys and webhooks, and any purchase, in test mode or live.
- A real Resend send, and the domain.
- Any PostgreSQL database, and migration 003 in production.
- What is deployed at the webhook URL, and the Vercel plan.
- That a Vercel function holds `pg` and reads the key from its Secret.
- Whether Namecheap email forwarding survives the `send` MX.
- CI, Linux and macOS.
- A customer application, the discovery of a defect nobody planted, and willingness to pay.

## 7. Environment changes, 2026-10-31

- Local commits on `feature/phase-e-process-mining`, none pushed: `eaa6347`, `e558a9d`, `43f6ed0`, `20608c2`, `e2034b3`, `b264799` (this file), `8184d58` (O3), and the commit that records it here.
- After O1 and O2: `d942dbd` (refunds) and the commit that adds these lines.
- Push, authorized by the owner on 2026-10-31. Before it:
  - GitHub's `main` was `9f022cc`, an ancestor of this branch;
  - `feature/phase-e-process-mining` did not exist on GitHub;
  - all 68 commits carry the owner's author identity;
  - their added lines held no key, token or credentialed URL: the only matches are test fixtures (a "not-a-key" PEM, a bare PEM header, and an unreachable test database URL whose password is "unused");
  - `docs/audits/` and `package-lock.json` stay untracked and were not pushed.

  The branch was pushed without force, as a new branch. The result is in `MASTER_EXECUTION_STATUS.md`, entry 61.
- Read-only: the remote branch `billing/refund-entitlement-policy` (`26994ad`, 2026-10-07, unmerged) was fetched into `FETCH_HEAD` to compare its refund design. No local branch or ref was created.
- Local install, not saved: `pg@8.23.1` and its 13 dependencies in `node_modules` (`npm install --ignore-scripts --no-save`). `package-lock.json` is untracked and unchanged (SHA-256 `5aac20cc…2b2ac6` before and after); `playwright` stays 1.64.1.
- Read-only network requests:
  - DNS lookups through 1.1.1.1;
  - HTTPS GET and HEAD of `https://witness-engine.com/`, and one GET of `/api/webhooks/lemonsqueezy`;
  - registry.npmjs.org;
  - the documentation and pricing pages of Lemon Squeezy, Resend, Vercel and Namecheap;
  - registry.npmjs.org, for `pg` 8.23.1 and its dependencies.
- Test outputs are in `D:\tmp\witness-closure-20261030\`.
- Nothing was changed in DNS, Vercel, Lemon Squeezy, Resend, npm, Docker, prices, billing or the trust roots.
