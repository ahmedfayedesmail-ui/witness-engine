# Resend License Delivery

WITNESS can use Resend as a concrete production delivery provider for signed WITNESS licenses.

The adapter is intentionally outside the Authority Core. It sends the exact signed `witness-license.json` produced by the fulfillment service and returns an explicit provider acceptance result.

## Contract

```text
WITNESS fulfillment deliveryId
        |
        v
POST https://api.resend.com/emails
        |
Idempotency-Key: deliveryId
        |
Resend email
        |
explicit email id
```

The integration uses Resend's API with a server-side API key and a deterministic idempotency key. Resend documents that idempotency keys make repeated sends safe within its documented idempotency window and that the same key with different payload content is rejected. Resend also supports attachments through the email API. Sources:

- https://resend.com/changelog/idempotency-keys
- https://resend.com/features/email-api

The Idempotency-Key header is at most 256 characters and kept for 24 hours (WITNESS refuses a longer `deliveryId`). Resend does not deduplicate a send retried after 24 hours; WITNESS does not send again once a delivery is recorded as delivered. The license is attached as `filename`, base64 `content` and `content_type`, the REST names (the Node SDK maps its `contentType` to `content_type`). An email is at most 40 MB after base64 encoding. Sources:

- https://resend.com/docs/api-reference/emails/send-email
- https://resend.com/docs/dashboard/emails/attachments
- https://github.com/resend/resend-node/blob/canary/src/common/utils/parse-email-to-api-options.ts

WITNESS still maintains its own durable delivery state. Provider idempotency is a second defense layer; it does not replace WITNESS idempotency.

## Configuration

```text
WITNESS_EMAIL_PROVIDER=resend
WITNESS_RESEND_API_KEY=<server-side secret>
WITNESS_LICENSE_EMAIL_FROM=WITNESS Engine <licensing@witness-engine.com>
```

The API key must stay in the production secret store.

The sender address/domain must be configured and verified with Resend before production use. This repository change does not claim that the domain has been verified or that a live send has completed.

## Safety

- HTTPS only.
- Provider secrets are never returned in error details.
- Delivery uses the exact fulfillment `deliveryId` as the Resend idempotency key.
- A failed delivery can be retried from the owner console (`POST /api/owner/deliver`, a `license:deliver` grant): the same signed license, with the same `deliveryId`.
- Missing or rejected provider responses fail closed.
- The provider is not enabled automatically unless explicitly configured.
