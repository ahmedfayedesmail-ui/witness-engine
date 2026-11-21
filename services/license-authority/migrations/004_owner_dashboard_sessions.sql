-- WITNESS Owner Dashboard Sessions and Grant Consumption
-- Migration 004: Secure hosted dashboard authentication and replay protection
-- Apply after 003_least_privilege.sql or production's equivalent.

BEGIN;

-- Owner dashboard sessions: secure HttpOnly cookies, bound to verified grants
CREATE TABLE IF NOT EXISTS witness_owner_dashboard_sessions (
  session_id text PRIMARY KEY CHECK (session_id ~ '^sess_[0-9a-f]{32}$'),
  grant_id text NOT NULL UNIQUE,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 256),
  scopes jsonb NOT NULL CHECK (jsonb_typeof(scopes) = 'array'),
  kid text NOT NULL CHECK (length(kid) BETWEEN 1 AND 128),
  nonce text NOT NULL CHECK (length(nonce) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  user_agent text CHECK (length(user_agent) <= 512),
  ip_address inet,
  CONSTRAINT witness_owner_dashboard_sessions_expires_at_bounded
    CHECK (expires_at <= created_at + interval '15 minutes')
);

CREATE INDEX IF NOT EXISTS witness_owner_dashboard_sessions_expires_at_idx
  ON witness_owner_dashboard_sessions (expires_at)
  WHERE expires_at > now();

CREATE INDEX IF NOT EXISTS witness_owner_dashboard_sessions_grant_id_idx
  ON witness_owner_dashboard_sessions (grant_id);

-- Consumed owner authorization grants: one-time use, replay protection
CREATE TABLE IF NOT EXISTS witness_owner_grant_consumption (
  grant_id text PRIMARY KEY,
  consumed_at timestamptz NOT NULL DEFAULT now(),
  session_id text REFERENCES witness_owner_dashboard_sessions(session_id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 256),
  scopes jsonb NOT NULL CHECK (jsonb_typeof(scopes) = 'array'),
  kid text NOT NULL CHECK (length(kid) BETWEEN 1 AND 128),
  nonce text NOT NULL CHECK (length(nonce) BETWEEN 1 AND 256),
  ip_address inet,
  user_agent text CHECK (length(user_agent) <= 512)
);

CREATE INDEX IF NOT EXISTS witness_owner_grant_consumption_consumed_at_idx
  ON witness_owner_grant_consumption (consumed_at DESC);

-- Automatic session and grant consumption cleanup (stale sessions older than 1 day)
CREATE INDEX IF NOT EXISTS witness_owner_dashboard_sessions_cleanup_idx
  ON witness_owner_dashboard_sessions (created_at)
  WHERE expires_at < now() - interval '1 day';

CREATE INDEX IF NOT EXISTS witness_owner_grant_consumption_cleanup_idx
  ON witness_owner_grant_consumption (consumed_at)
  WHERE consumed_at < now() - interval '7 days';

COMMIT;
