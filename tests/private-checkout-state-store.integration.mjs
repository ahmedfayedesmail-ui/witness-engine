import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

import { issuePrivateCheckoutState } from '../services/billing/github-app-private-repository.js';
import { issueCheckoutRepositoryChallenge } from '../services/billing/checkout-challenge.js';
import {
  createPostgresPrivateCheckoutStateStore,
  sanitizePrivateRepositoryProof,
  assertPrivateCheckoutPersistenceSchema
} from '../services/billing/postgres-private-checkout-state-store.js';

const databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL;
const now = new Date('2026-10-08T12:00:00.000Z');

test('PostgreSQL private checkout state is durable and single-use under concurrency', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 16});
  const migration001 = await fs.readFile(path.resolve('services/license-authority/migrations/001_authority.sql'), 'utf8');
  const migration006 = await fs.readFile(path.resolve('services/license-authority/migrations/006_private_checkout_state.sql'), 'utf8');

  const stateSecret = 's'.repeat(48);
  const challengeSecret = 'c'.repeat(48);
  const repoUrl = 'https://github.com/example/private-app';
  const customerId = 'cus_private_pg_001';
  const activationId = 'act_private_pg_001';

  try {
    await pool.query(migration001);
    await pool.query(migration006);
    await assertPrivateCheckoutPersistenceSchema(pool);
    await pool.query('TRUNCATE public.witness_private_checkout_state');

    const challenge = issueCheckoutRepositoryChallenge({repoUrl, secret: challengeSecret, now});
    const state = issuePrivateCheckoutState({
      repoUrl,
      customerId,
      activationId,
      secret: stateSecret,
      now
    });

    const store = createPostgresPrivateCheckoutStateStore({pool});
    const created = await store.create({
      stateToken: state.state,
      state,
      challengeToken: challenge.token,
      now
    });

    assert.equal(created.status, 'pending');
    assert.equal(created.activationId, activationId);
    assert.equal(created.challengeToken, challenge.token);

    const recovered = await store.getByStateToken(state.state);
    assert.equal(recovered?.stateHash, crypto.createHash('sha256').update(state.state, 'utf8').digest('hex'));
    assert.equal(recovered?.repoUrl, repoUrl);

    const bound = await store.bindInstallation(state, {installationId: 9001, now});
    assert.equal(bound.installationId, 9001);

    await assert.rejects(
      store.bindInstallation(state, {installationId: 9002, now: new Date(now.getTime() + 1000)}),
      error => error.code === 'PRIVATE_CHECKOUT_INSTALLATION_CONFLICT'
    );

    const results = await Promise.all(
      Array.from({length: 16}, () => store.consume(state, {now: new Date(now.getTime() + 1000)}))
    );
    assert.equal(results.filter(Boolean).length, 1);

    const consumed = await store.getByStateToken(state.state);
    assert.equal(consumed?.status, 'consumed');
    assert.equal(consumed?.installationId, 9001);

    const proof = sanitizePrivateRepositoryProof({
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl,
      method: 'github-app-installation-content',
      customerId,
      activationId,
      proofId: 'github-app:' + 'a'.repeat(64),
      userId: 42,
      userLogin: 'controlled-user',
      installationId: 9001,
      installationAccountId: 7001,
      installationAccountLogin: 'controlled-org',
      repositoryId: 4001,
      repositoryFullName: 'example/private-app',
      verifiedAt: now.toISOString(),
      challengeExpiresAt: challenge.expiresAt,
      challengeFilePath: challenge.filePath,
      token: 'must-not-persist',
      codeVerifier: 'must-not-persist'
    });

    assert.equal(proof.token, undefined);
    assert.equal(proof.codeVerifier, undefined);

    const recorded = await store.recordVerification(state, proof, {now});
    assert.equal(recorded.proof.token, undefined);
    assert.equal(recorded.proof.codeVerifier, undefined);
    assert.equal(recorded.proof.activationId, activationId);

    const replayProof = await store.getByStateToken(state.state);
    assert.equal(replayProof?.proof?.proofId, proof.proofId);
  } finally {
    await pool.query('TRUNCATE public.witness_private_checkout_state').catch(() => {});
    await pool.end();
  }
});
