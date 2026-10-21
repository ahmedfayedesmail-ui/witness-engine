-- Canonical Authority license fulfillment persistence v1
-- Private Authority database infrastructure.

BEGIN;

CREATE TABLE IF NOT EXISTS witness_license_fulfillment (
  activation_id text PRIMARY KEY,
  license_id text NOT NULL,
  customer_id text NOT NULL,
  plan text NOT NULL,
  repo_url text NOT NULL,
  status text NOT NULL CHECK (status IN ('prepared','fulfilled','delivered','cancelled')),
  record jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT witness_license_fulfillment_record_object CHECK (jsonb_typeof(record) = 'object')
);

CREATE UNIQUE INDEX IF NOT EXISTS witness_license_fulfillment_license_idx
  ON witness_license_fulfillment (license_id);

CREATE INDEX IF NOT EXISTS witness_license_fulfillment_customer_idx
  ON witness_license_fulfillment (customer_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS witness_license_fulfillment_status_idx
  ON witness_license_fulfillment (status, updated_at DESC);

-- Keep this table private immediately, including before migration 005 is applied.
-- Do not assume Supabase Data API roles exist in plain PostgreSQL/CI environments.
ALTER TABLE public.witness_license_fulfillment ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.witness_license_fulfillment FROM PUBLIC;

DO $witness$
DECLARE
  api_role text;
BEGIN
  FOR api_role IN
    SELECT rolname FROM pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %I', 'witness_license_fulfillment', api_role);
  END LOOP;
END
$witness$;

COMMIT;
