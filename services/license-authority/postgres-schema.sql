
-- WITNESS Authority PostgreSQL adapter schema
-- Contract: witness-license-authority-persistence.v1
-- Migration definition only. WITNESS never executes this automatically.

CREATE TABLE IF NOT EXISTS witness_license_authority_records (
  license_id TEXT PRIMARY KEY,
  record JSONB NOT NULL,
  lease_generation BIGINT NOT NULL CHECK (lease_generation >= 0),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT witness_license_authority_record_generation_match
    CHECK ((record->>'leaseGeneration')::bigint = lease_generation)
);

CREATE TABLE IF NOT EXISTS witness_license_authority_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  license_id TEXT NOT NULL REFERENCES witness_license_authority_records(license_id),
  event TEXT NOT NULL,
  previous_state TEXT,
  state TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  entry JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS witness_license_authority_audit_license_changed_idx
  ON witness_license_authority_audit (license_id, changed_at, id);
