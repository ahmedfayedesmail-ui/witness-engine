-- WITNESS Lease Orchestration persistence v1
-- This table belongs to the private Authority database.

BEGIN;

CREATE TABLE IF NOT EXISTS witness_license_lease_orchestration (
  operation_key text PRIMARY KEY,
  license_id text NOT NULL REFERENCES witness_license_authority_records(license_id) ON DELETE RESTRICT,
  event text NOT NULL CHECK (event IN ('activate', 'renew', 'payment-succeeded')),
  status text NOT NULL CHECK (status = 'issued'),
  authority_state text NOT NULL CHECK (authority_state = 'active'),
  lease jsonb NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT witness_license_lease_orch_metadata_object CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT witness_license_lease_orch_lease_object CHECK (jsonb_typeof(lease) = 'object')
);

CREATE INDEX IF NOT EXISTS witness_license_lease_orchestration_license_idx
  ON witness_license_lease_orchestration (license_id, created_at DESC);

COMMIT;
