# Customer License Delivery v1

## Purpose

WITNESS separates the customer-facing license experience from the machine-readable signed license artifact.

The customer should see:
- what plan was issued;
- which repository it is bound to;
- when the entitlement expires;
- where to get support;
- clear next steps.

The customer should not be presented with the raw license JSON as the primary interface.

The signed `witness-license.json` remains the authoritative machine-readable artifact and is delivered as an email attachment.

## Customer email contract

Contract: `witness-customer-license-delivery.v1`

The rendered message contains:
- product name;
- plan display name;
- repository binding;
- license identifier;
- validity;
- next-step onboarding instructions;
- support email.

The visible email does not embed the license signature or raw JSON envelope.

The attachment is:
- filename: `witness-license.json`;
- content type: `application/json`;
- exact signed WITNESS license envelope.

## Automatic paid path

The intended live path is:

```text
Successful provider payment
        |
verified billing webhook
        |
WITNESS Authority
        |
license / lease issuance
        |
fulfillment
        |
professional customer email
        |
customer mailbox
```

The Resend adapter is the delivery provider boundary.

The live path is not considered proven until a real provider transaction and a real mailbox receipt are recorded.

## Manual owner path

Manual issuance is an exception path, not the normal paid-customer path.

The Owner uses a separately authenticated `witness-owner-authorization.v1` grant with the required scopes.

The Owner Control Plane now supports:
- customer id;
- customer email;
- repository;
- Free / Pro / Enterprise Shield selection;
- validity;
- developer perpetual Enterprise mode;
- Protection Engine add-on;
- explicit email delivery;
- signed-license download.

Email delivery is preflighted before manual issuance so a missing provider configuration does not silently create an issued license while reporting an email failure.

The CLI also supports explicit manual email delivery:

```bash
witness-auth issue \
  --customer <id> \
  --repo https://github.com/OWNER/REPO \
  --plan pro \
  --expires +30d \
  --owner-auth ./owner-grant.json \
  --owner-public-key ./owner-public.pem \
  --customer-email customer@example.com \
  --send-email \
  --output ./license.json
```

`--send-email` is opt-in. Without it, the command only writes the signed license artifact.

## Support

Customer-facing support address:

`support@witness-engine.com`

The website and license email use this address.

The repository does not claim mailbox forwarding or personal inbox routing until the mailbox infrastructure itself is verified.

## Human boundaries

Human authorization remains required for:
- Owner exceptional issuance;
- target/customer authorization;
- real production promotion;
- provider/account approvals;
- customer confirmation of business value.

Automation handles deterministic execution after those boundaries have been satisfied; it does not fabricate the authorization.

## Security

- No private signing key is sent to the customer.
- The customer email body does not expose the raw license JSON.
- Customer-controlled repository text is HTML-escaped.
- Delivery uses deterministic delivery ids for provider idempotency.
- Email delivery is HTTPS-only at the Resend boundary.
- Provider secrets remain server-side.
