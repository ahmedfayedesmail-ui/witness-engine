# WITNESS Live Billing Activation Gate

This document defines the **production activation boundary** for WITNESS billing. It does not store provider credentials and it does not turn sandbox traffic into live traffic.

## Principle

Production billing is opt-in and fail-closed:

`deployment secrets → explicit live mode → exact activation confirmation → safe preflight → provider runtime`

The CLI preflight does not create a charge and does not register a webhook. It only proves that the deployment environment contains the expected live configuration shape.

## Required server-side environment

Set these values in the production deployment secret store. Do not commit them and do not paste them into source control or chat.

```text
WITNESS_BILLING_MODE=live
WITNESS_LIVE_ACTIVATION_CONFIRM=ENABLE_LIVE_BILLING

WITNESS_PAYMOB_SECRET_KEY=<Paymob Live secret key>
WITNESS_PAYMOB_HMAC_SECRET=<Paymob callback HMAC secret>
WITNESS_PAYMOB_INTEGRATION_ID=<Paymob Live integration ID>
WITNESS_PAYMOB_API_BASE_URL=https://accept.paymob.com

WITNESS_AUTHORITY_DATABASE_URL=<production Authority PostgreSQL URL>
WITNESS_AUTHORITY_KEY_FILE=<production Authority signing key file>
WITNESS_AUTHORITY_KEY_ID=<production Authority key id>
```

The production WITNESS runtime keeps the provider credentials server-side and passes only the required webhook/HMAC material into the existing provider adapters.

[Stripe's current documentation](https://docs.stripe.com/api/authentication) states that secret/restricted API keys must remain out of source/client-side applications and recommends a server secrets vault or environment variables. It also documents `sk_live_` live secret keys, `rk_live_` restricted keys, and `whsec_` webhook signing secrets.

[Paymob's current documentation](https://developers.paymob.com/paymob-docs/need-help/setup-guides/getting-integration-credentials) says Live/Test API credentials are mode-specific for Secret/Public Keys, and Payment Integration IDs differ between Live and Test mode. [Its Intention API](https://developers.paymob.com/paymob-docs/intention-apis/create-intention) requires the secret key and an Integration ID that matches the same mode.

## Preflight

After the deployment secret store is configured:

```bash
witness billing live-preflight --confirm-live
```

The command returns only a safe configuration summary. Secret values are never printed.

A successful preflight is **not** proof that a provider webhook has been registered or that a real customer payment has been captured. Those are separate operational and provider evidence gates.

## Live payment provider boundary

WITNESS production activation is **Paymob-only** for the current Egypt launch contract.

The Stripe adapter remains in the repository as regression/test coverage, but Stripe credentials are not required for live activation and the live runtime does not instantiate Stripe.

## Paymob production boundary

The existing Paymob adapter verifies the callback HMAC before trusting transaction data, enforces EGP and the Authority commercial contract, rejects pending callbacks, and routes final successful callbacks through the existing idempotent lease orchestration path.

[Paymob's current documentation](https://developers.paymob.com/paymob-docs/integration-paths/apis) says callbacks should be authenticated with HMAC and that the callback is the source of truth for payment status.

The production rollout therefore requires:

`Live Integration ID → Live callback URL configured in Paymob → matching HMAC secret → signed callback → Authority/lease orchestration`

## Renewal / grace / expiry boundary

The Authority state machine already contains the states `active`, `grace`, and terminal `expired`, and the provider adapters already map payment failure into the existing grace transition.

The critical rule for production is:

`provider payment failure → Authority grace → successful renewal → active + new lease`

and, when the authoritative grace window is exhausted:

`grace-ended / expiry → expired → fail-closed execution (exit 13)`

No local client-side timer or environment flag is permitted to manufacture a successful renewal.

## Manual override boundary

Manual override remains a human exception path. The existing Owner authorization and Authority signing boundary remain separate from billing-provider credentials.

The live activation PR does not create automatic exception licenses and does not bypass the Authority state machine.

## What this PR deliberately does not claim

This PR does not claim that live Paymob credentials have been installed, that the Paymob webhook has been registered, or that a real-money production transaction has been completed.

Those require the actual production deployment environment and provider dashboards. The code in this PR is ready to consume the secrets securely once they are placed into the deployment secret store.
