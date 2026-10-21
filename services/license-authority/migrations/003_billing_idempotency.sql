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
-- Do not assume Supabase Data API roles exist in plain PostgreSQL/CI environments.
ALTER TABLE public.witness_billing_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.witness_billing_idempotency FROM PUBLIC;

DO $witness$
DECLARE
  api_role text;
BEGIN
  FOR api_role IN
    SELECT rolname FROM pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %I', 'witness_billing_idempotency', api_role);
  END LOOP;
END
$witness$;

COMMIT;
