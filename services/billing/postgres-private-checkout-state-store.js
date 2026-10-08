import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';

export const PRIVATE_CHECKOUT_STATE_TABLE = 'witness_private_checkout_state';

const MAX_TOKEN_LENGTH = 4096;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function assertPool(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    fail('PRIVATE_CHECKOUT_PG_POOL_INVALID', 'Private checkout persistence requires a pg-compatible pool.');
  }
  return pool;
}

function assertString(value, name, max = 4096) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('PRIVATE_CHECKOUT_PERSISTENCE_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertDate(value, name = 'now') {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    fail('PRIVATE_CHECKOUT_PERSISTENCE_CLOCK_INVALID', name + ' must be a valid Date.');
  }
  return value;
}

function assertPositiveInteger(value, name) {
  const number = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isSafeInteger(number) || number < 1) {
    fail('PRIVATE_CHECKOUT_PERSISTENCE_INPUT_INVALID', name + ' must be a positive safe integer.');
  }
  return number;
}

function assertState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    fail('PRIVATE_CHECKOUT_PERSISTENCE_INPUT_INVALID', 'Private checkout state must be an object.');
  }
  const issuedAt = assertString(state.issuedAt, 'state.issuedAt', 128);
  const expiresAt = assertString(state.expiresAt, 'state.expiresAt', 128);
  if (!Number.isFinite(Date.parse(issuedAt)) || !Number.isFinite(Date.parse(expiresAt))) {
    fail('PRIVATE_CHECKOUT_PERSISTENCE_INPUT_INVALID', 'Private checkout state timestamps must be valid ISO timestamps.');
  }
  return Object.freeze({
    nonce: assertString(state.nonce, 'state.nonce', 64),
    customerId: assertString(state.customerId, 'state.customerId', 256),
    activationId: assertString(state.activationId, 'state.activationId', 128),
    repoUrl: assertString(state.repoUrl, 'state.repoUrl', 512),
    issuedAt,
    expiresAt
  });
}

export function hashPrivateCheckoutStateToken(token) {
  return crypto.createHash('sha256')
    .update(assertString(token, 'stateToken', MAX_TOKEN_LENGTH), 'utf8')
    .digest('hex');
}

export function sanitizePrivateRepositoryProof(proof) {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) {
    fail('PRIVATE_CHECKOUT_PROOF_INVALID', 'Private repository proof must be an object.');
  }
  const safe = {
    schema: proof.schema,
    status: proof.status,
    repoUrl: proof.repoUrl,
    method: proof.method,
    customerId: proof.customerId,
    activationId: proof.activationId,
    proofId: proof.proofId,
    userId: proof.userId,
    userLogin: proof.userLogin,
    installationId: proof.installationId,
    installationAccountId: proof.installationAccountId,
    installationAccountLogin: proof.installationAccountLogin,
    repositoryId: proof.repositoryId,
    repositoryFullName: proof.repositoryFullName,
    verifiedAt: proof.verifiedAt,
    challengeExpiresAt: proof.challengeExpiresAt,
    challengeFilePath: proof.challengeFilePath
  };
  for (const [name, value] of Object.entries(safe)) {
    if (value === undefined) delete safe[name];
  }
  return Object.freeze(clone(safe));
}

export async function assertPrivateCheckoutPersistenceSchema(pool) {
  assertPool(pool);
  const result = await pool.query(
    'select table_name from information_schema.tables where table_schema = $1 and table_name = $2',
    ['public', PRIVATE_CHECKOUT_STATE_TABLE]
  );
  if (!result.rows?.length) {
    fail('PRIVATE_CHECKOUT_SCHEMA_INCOMPLETE', 'Private checkout persistence table is missing.', {
      missingTable: PRIVATE_CHECKOUT_STATE_TABLE
    });
  }
  return Object.freeze({valid: true, table: PRIVATE_CHECKOUT_STATE_TABLE});
}

function rowView(row) {
  if (!row) return null;
  return Object.freeze({
    stateHash: row.state_hash,
    nonce: row.nonce,
    customerId: row.customer_id,
    activationId: row.activation_id,
    repoUrl: row.repo_url,
    challengeToken: row.challenge_token,
    installationId: row.installation_id == null ? null : Number(row.installation_id),
    status: row.status,
    issuedAt: new Date(row.issued_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    consumedAt: row.consumed_at ? new Date(row.consumed_at).toISOString() : null,
    verifiedAt: row.verified_at ? new Date(row.verified_at).toISOString() : null,
    proof: row.proof ? clone(row.proof) : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString()
  });
}

async function findByState(pool, state) {
  const inspected = assertState(state);
  const result = await pool.query(
    'select * from ' + PRIVATE_CHECKOUT_STATE_TABLE +
    ' where nonce = $1 and customer_id = $2 and activation_id = $3 and repo_url = $4',
    [inspected.nonce, inspected.customerId, inspected.activationId, inspected.repoUrl]
  );
  return rowView(result.rows[0]);
}

export function createPostgresPrivateCheckoutStateStore({pool} = {}) {
  assertPool(pool);

  const api = {
    async create({stateToken, state, challengeToken, now = new Date()} = {}) {
      const inspected = assertState(state);
      const signedState = assertString(stateToken, 'stateToken', MAX_TOKEN_LENGTH);
      const challenge = assertString(challengeToken, 'challengeToken', MAX_TOKEN_LENGTH);
      const clock = assertDate(now);
      const stateHash = hashPrivateCheckoutStateToken(signedState);

      try {
        const result = await pool.query(
          'insert into ' + PRIVATE_CHECKOUT_STATE_TABLE +
          ' (nonce, state_hash, customer_id, activation_id, repo_url, challenge_token, status, issued_at, expires_at, created_at, updated_at)' +
          ' values ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9::timestamptz,$10::timestamptz,$10::timestamptz)' +
          ' returning *',
          [
            inspected.nonce,
            stateHash,
            inspected.customerId,
            inspected.activationId,
            inspected.repoUrl,
            challenge,
            'pending',
            inspected.issuedAt,
            inspected.expiresAt,
            clock.toISOString()
          ]
        );
        return rowView(result.rows[0]);
      } catch (error) {
        if (error?.code === '23505') {
          fail('PRIVATE_CHECKOUT_STATE_DUPLICATE', 'A private checkout transaction with the same state or activation already exists.');
        }
        throw error;
      }
    },

    async getByStateToken(stateToken) {
      return findByHash(pool, hashPrivateCheckoutStateToken(stateToken));
    },

    async bindInstallation(state, {installationId, now = new Date()} = {}) {
      const inspected = assertState(state);
      const id = assertPositiveInteger(installationId, 'installationId');
      const clock = assertDate(now);

      const result = await pool.query(
        'update ' + PRIVATE_CHECKOUT_STATE_TABLE +
        ' set installation_id = $1, updated_at = $2::timestamptz' +
        ' where nonce = $3 and customer_id = $4 and activation_id = $5 and repo_url = $6' +
        '   and status = \'pending\' and expires_at > $2::timestamptz' +
        '   and (installation_id is null or installation_id = $1)' +
        ' returning *',
        [id, clock.toISOString(), inspected.nonce, inspected.customerId, inspected.activationId, inspected.repoUrl]
      );

      if (result.rowCount) return rowView(result.rows[0]);

      const current = await findByState(pool, inspected);
      if (!current) {
        fail('PRIVATE_CHECKOUT_STATE_NOT_FOUND', 'Private checkout state is unavailable, expired or invalid.');
      }
      if (current.installationId && current.installationId !== id) {
        fail('PRIVATE_CHECKOUT_INSTALLATION_CONFLICT', 'Private checkout state is already bound to another installation.');
      }
      if (current.status === 'consumed') {
        fail('GITHUB_APP_STATE_REPLAYED', 'Private checkout state has already been consumed.');
      }
      fail('PRIVATE_CHECKOUT_STATE_EXPIRED', 'Private checkout state is expired or unavailable.');
    },

    async consume(state, {now = new Date()} = {}) {
      const inspected = assertState(state);
      const clock = assertDate(now);
      const result = await pool.query(
        'update ' + PRIVATE_CHECKOUT_STATE_TABLE +
        ' set status = \'consumed\', consumed_at = $1::timestamptz, updated_at = $1::timestamptz' +
        ' where nonce = $2 and customer_id = $3 and activation_id = $4 and repo_url = $5' +
        '   and status = \'pending\' and expires_at > $1::timestamptz' +
        ' returning nonce',
        [clock.toISOString(), inspected.nonce, inspected.customerId, inspected.activationId, inspected.repoUrl]
      );
      return result.rowCount === 1;
    },

    async recordVerification(state, proof, {now = new Date()} = {}) {
      const inspected = assertState(state);
      const clock = assertDate(now);
      const safeProof = sanitizePrivateRepositoryProof(proof);
      const result = await pool.query(
        'update ' + PRIVATE_CHECKOUT_STATE_TABLE +
        ' set proof = $1::jsonb, verified_at = $2::timestamptz, updated_at = $2::timestamptz' +
        ' where nonce = $3 and customer_id = $4 and activation_id = $5 and repo_url = $6' +
        '   and status = \'consumed\' and proof is null' +
        ' returning *',
        [
          JSON.stringify(safeProof),
          clock.toISOString(),
          inspected.nonce,
          inspected.customerId,
          inspected.activationId,
          inspected.repoUrl
        ]
      );
      if (result.rowCount) return rowView(result.rows[0]);

      const current = await findByState(pool, inspected);
      if (current?.proof) return current;
      fail('PRIVATE_CHECKOUT_VERIFICATION_NOT_RECORDABLE', 'Private checkout verification result could not be persisted safely.');
    },

    async getByState(state) {
      return findByState(pool, state);
    }
  };

  return Object.freeze(api);
}

async function findByHash(pool, stateHash) {
  const result = await pool.query(
    'select * from ' + PRIVATE_CHECKOUT_STATE_TABLE + ' where state_hash = $1',
    [stateHash]
  );
  return rowView(result.rows[0]);
}
