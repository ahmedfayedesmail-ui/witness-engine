-- WITNESS License Authority PostgreSQL adapter v1
-- Apply once to the private Authority database.
-- This schema is not exposed through the WITNESS CLI package API.

BEGIN;

CREATE TABLE IF NOT EXISTS witness_license_authority_records (
  license_id text PRIMARY KEY,
  record jsonb NOT NULL,
  lease_generation bigint NOT NULL CHECK (lease_generation >= 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT witness_license_authority_records_license_id_match
    CHECK (record->>'licenseId' = license_id),
  CONSTRAINT witness_license_authority_records_generation_match
    CHECK ((record->>'leaseGeneration')::bigint = lease_generation)
);

CREATE TABLE IF NOT EXISTS witness_license_authority_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  license_id text NOT NULL REFERENCES witness_license_authority_records(license_id) ON DELETE RESTRICT,
  event text NOT NULL CHECK (length(event) BETWEEN 1 AND 128),
  previous_state text,
  state text NOT NULL CHECK (length(state) BETWEEN 1 AND 64),
  changed_at timestamptz NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  entry jsonb NOT NULL,
  CONSTRAINT witness_license_authority_audit_metadata_object
    CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT witness_license_authority_audit_license_id_match
    CHECK (entry->>'licenseId' = license_id)
);

CREATE INDEX IF NOT EXISTS witness_license_authority_audit_license_idx
  ON witness_license_authority_audit (license_id, audit_id);

CREATE INDEX IF NOT EXISTS witness_license_authority_audit_changed_at_idx
  ON witness_license_authority_audit (license_id, changed_at DESC);

COMMIT;
