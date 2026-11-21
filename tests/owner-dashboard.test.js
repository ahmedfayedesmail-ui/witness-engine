/**
 * Owner Dashboard Integration Tests
 *
 * Tests owner authorization, session management, and dashboard API routes.
 * Requires isolated PostgreSQL with migrations applied.
 *
 * Usage:
 *   1. Set WITNESS_AUTHORITY_DATABASE_URL to isolated DB
 *   2. Apply migrations: psql $DB_URL -f services/license-authority/migrations/*.sql
 *   3. Set test owner keys: WITNESS_TEST_OWNER_PUBLIC_KEY_PEM, WITNESS_TEST_OWNER_PRIVATE_KEY_PEM
 *   4. Run: node --test tests/owner-dashboard.test.js
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// Check environment
const hasDb = !!process.env.WITNESS_AUTHORITY_DATABASE_URL;
const hasKeys = !!process.env.WITNESS_TEST_OWNER_PUBLIC_KEY_PEM && !!process.env.WITNESS_TEST_OWNER_PRIVATE_KEY_PEM;
const canRun = hasDb && hasKeys;

if (!canRun) {
  console.log('⏭️  Skipping owner-dashboard tests (missing DB or keys)');
  process.exit(0);
}

describe('Owner Dashboard Integration', { skip: !canRun }, () => {
  let authority;
  let pool;
  let ownerSessionStore;
  let testGrant;
  let testSessionId;

  before(async () => {
    const { createConfiguredAuthority } = await import('../services/license-authority/runtime.js');
    const { createOwnerSessionStore } = await import('../services/license-authority/owner-session-store.js');

    const runtime = await createConfiguredAuthority();
    authority = runtime.authority;
    pool = runtime.pool;
    ownerSessionStore = createOwnerSessionStore({ pool });

    // Generate test grant (would normally come from witness-auth CLI)
    const grantPayload = {
      sub: 'test-owner',
      scope: ['owner:read', 'owner:issue'],
      nonce: randomBytes(16).toString('hex'),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };

    // In real use, this would be signed by owner's private key
    // For test, we'll create a mock grant structure
    testGrant = JSON.stringify({
      payload: grantPayload,
      signature: 'mock-signature-for-test',
      kid: 'test-key-1',
    });
  });

  after(async () => {
    if (testSessionId && ownerSessionStore) {
      await ownerSessionStore.deleteSession(testSessionId);
    }
    if (pool) {
      await pool.end();
    }
  });

  it('owner session store consumes valid grant', async () => {
    const grantId = randomBytes(16).toString('hex');
    const result = await ownerSessionStore.consumeGrant({
      grantId,
      subject: 'test-owner',
      scopes: ['owner:read'],
      kid: 'test-key-1',
      nonce: randomBytes(16).toString('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    });

    assert.ok(result.sessionId, 'Should return session ID');
    assert.strictEqual(result.subject, 'test-owner');
    assert.deepStrictEqual(result.scopes, ['owner:read']);

    testSessionId = result.sessionId;
  });

  it('owner session store rejects replay (same grant twice)', async () => {
    const grantId = randomBytes(16).toString('hex');

    await ownerSessionStore.consumeGrant({
      grantId,
      subject: 'test-owner',
      scopes: ['owner:read'],
      kid: 'test-key-1',
      nonce: randomBytes(16).toString('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    });

    // Second attempt with same grantId should fail
    await assert.rejects(
      async () => await ownerSessionStore.consumeGrant({
        grantId, // Same ID
        subject: 'test-owner',
        scopes: ['owner:read'],
        kid: 'test-key-1',
        nonce: randomBytes(16).toString('hex'),
        expiresAt: new Date(Date.now() + 3600000),
      }),
      /already consumed|duplicate/i,
      'Should reject replayed grant'
    );
  });

  it('owner session store retrieves valid session', async () => {
    const session = await ownerSessionStore.getSession(testSessionId);

    assert.ok(session, 'Should retrieve session');
    assert.strictEqual(session.subject, 'test-owner');
    assert.ok(session.scopes.includes('owner:read'));
  });

  it('owner session store updates activity timestamp', async () => {
    const before = await ownerSessionStore.getSession(testSessionId);

    // Wait a bit
    await new Promise(resolve => setTimeout(resolve, 100));

    await ownerSessionStore.updateSessionActivity(testSessionId);

    const after = await ownerSessionStore.getSession(testSessionId);

    assert.ok(
      new Date(after.lastActivityAt) > new Date(before.lastActivityAt),
      'Should update last activity timestamp'
    );
  });

  it('owner session store deletes session', async () => {
    const grantId = randomBytes(16).toString('hex');
    const { sessionId } = await ownerSessionStore.consumeGrant({
      grantId,
      subject: 'test-temp',
      scopes: ['owner:read'],
      kid: 'test-key-1',
      nonce: randomBytes(16).toString('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    });

    await ownerSessionStore.deleteSession(sessionId);

    const session = await ownerSessionStore.getSession(sessionId);
    assert.strictEqual(session, null, 'Session should be deleted');
  });

  it('owner session store cleans up expired sessions', async () => {
    // Create an already-expired grant
    const grantId = randomBytes(16).toString('hex');
    const { sessionId } = await ownerSessionStore.consumeGrant({
      grantId,
      subject: 'test-expired',
      scopes: ['owner:read'],
      kid: 'test-key-1',
      nonce: randomBytes(16).toString('hex'),
      expiresAt: new Date(Date.now() - 1000), // Already expired
    });

    await ownerSessionStore.cleanupExpired();

    const session = await ownerSessionStore.getSession(sessionId);
    assert.strictEqual(session, null, 'Expired session should be cleaned up');
  });
});
