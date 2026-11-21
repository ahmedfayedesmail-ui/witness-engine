# Required Environment Variables for Production

## Rate Limiting (Distributed)
- `UPSTASH_REDIS_REST_URL` — Upstash Redis REST endpoint
- `UPSTASH_REDIS_REST_TOKEN` — Upstash Redis REST token

**Purpose:** Distributed rate limiting across serverless instances. Without these, rate limiting falls back to in-memory (development only, single instance).

## Email Delivery (Resend)
- `RESEND_API_KEY` — Resend API key for transactional email

**Purpose:** Contact form submissions. Without this, contact form returns `delivery_not_configured` error.

## PostgreSQL Database
- `DATABASE_URL` — PostgreSQL connection string
- Or separate: `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`

**Purpose:** Owner dashboard, license authority, fulfillment store, audit trail.

## Lemon Squeezy (Payment Provider)
- `LEMON_SQUEEZY_API_KEY` — Lemon Squeezy API key
- `LEMON_SQUEEZY_STORE_ID` — Store ID
- `LEMON_SQUEEZY_WEBHOOK_SECRET` — Webhook signature verification

**Purpose:** Pro plan checkout and subscription management.

## License Authority Keys
- License public keys loaded from `trust-roots.ts` or filesystem
- Private keys for signing (not in env, loaded via authority runtime)

**Purpose:** License verification and owner authorization grants.

## Session Configuration
- Session secrets handled by authority runtime
- Cookie security automatically configured based on `NODE_ENV`

## Development Fallbacks
- Missing Upstash: Falls back to in-memory rate limiting (logs warning)
- Missing Resend: Contact form returns proper error
- Missing database: Server fails to start (no fallback)
- Missing Lemon Squeezy: Checkout unavailable but site functional
