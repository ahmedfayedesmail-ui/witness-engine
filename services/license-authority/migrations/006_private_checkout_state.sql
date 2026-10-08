-- WITNESS Private checkout durable transaction state v1
-- Apply after the existing Authority persistence migrations.
-- Raw GitHub OAuth/installation tokens and raw PKCE verifiers are never persisted.

BEGIN;

DO $$
DECLARE
  owner_name text;
  bypass_rls boolean;
BEGIN
  SELECT pg_get_userbyid(c.relowner)
    INTO owner_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'witness_license_authority_records';

  SELECT COALESCE(rolbypassrls, false)
    INTO bypass_rls
  FROM pg_roles
  WHERE rolname = current_user;

  IF owner_name IS NULL THEN
    RAISE EXCEPTION 'PRIVATE_CHECKOUT_STATE_EXECUTOR_SCHEMA_MISSING: witness_license_authority_records does not exist';
  END IF;

  IF current_user <> owner_name AND NOT bypass_rls THEN
    RAISE EXCEPTION
      'PRIVATE_CHECKOUT_STATE_EXECUTOR_UNSAFE: migration executor must own Authority tables or have BYPASSRLS; current_user=% owner=%',
      current_user, owner_name;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.witness_private_checkout_state (
  nonce text PRIMARY KEY CHECK (length(nonce) = 32),
  state_hash text NOT NULL UNIQUE CHECK (length(state_hash) = 64),
  customer_id text NOT NULL CHECK (length(customer_id) BETWEEN 1 AND 256),
  activation_id text NOT NULL UNIQUE CHECK (length(activation_id) BETWEEN 1 AND 128),
  repo_url text NOT NULL CHECK (length(repo_url) BETWEEN 1 AND 512),
  challenge_token text NOT NULL CHECK (length(challenge_token) BETWEEN 1 AND 4096),
  installation_id bigint,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','consumed')),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  verified_at timestamptz,
  proof jsonb,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT witness_private_checkout_state_expiry_order
    CHECK (expires_at > issued_at),
  CONSTRAINT witness_private_checkout_state_proof_object
    CHECK (proof IS NULL OR jsonb_typeof(proof) = 'object')
);

CREATE INDEX IF NOT EXISTS witness_private_checkout_state_status_expiry_idx
  ON public.witness_private_checkout_state (status, expires_at);

CREATE INDEX IF NOT EXISTS witness_private_checkout_state_customer_idx
  ON public.witness_private_checkout_state (customer_id, created_at DESC);

ALTER TABLE public.witness_private_checkout_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.witness_private_checkout_state FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.witness_private_checkout_state FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.witness_private_checkout_state FROM authenticated;
  END IF;
END
$$;

COMMIT;
