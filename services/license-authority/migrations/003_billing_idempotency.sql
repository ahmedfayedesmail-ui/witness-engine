-- Canonical Authority billing idempotency persistence v1
BEGIN;

CREATE TABLE IF NOT EXISTS witness_billing_idempotency (
  idempotency_key text PRIMARY KEY,
  event_id text NOT NULL,
  event_hash text NOT NULL,
  provider text NOT NULL,
  status text NOT NULL CHECK (status IN ('processing', 'processed', 'failed')),
  result jsonb,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS witness_billing_idempotency_event_hash_idx
  ON witness_billing_idempotency (event_id, event_hash);

CREATE INDEX IF NOT EXISTS witness_billing_idempotency_updated_at_idx
  ON witness_billing_idempotency (updated_at DESC);

-- Keep this table private immediately, including before migration 005 is applied.
ALTER TABLE public.witness_billing_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.witness_billing_idempotency
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
