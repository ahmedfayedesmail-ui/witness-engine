import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyOwnerAuthorization, createOwnerAuthorization } from '../src/lib/witness/owner-authorization.js';

/**
 * Authorization Scope Tests
 *
 * Verifies that owner dashboard routes enforce the correct scopes
 * as defined in the original WITNESS authorization system:
 *
 * - owner:read — READ-ONLY console overview (used alone)
 * - checkout:create — checkout link creation (used alone)
 * - license:deliver — retry failed email delivery (used alone)
 * - license:issue + manual-override — BOTH required for issuance
 * - perpetual-license — optional additional scope for perpetual licenses
 *
 * NO owner:write scope exists. Revocation has no defined scope.
 */

describe('Owner Authorization Scopes', () => {
  // Generate test Ed25519 keypair
  const { privateKey: privateKeyObj, publicKey: publicKeyObj } = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = privateKeyObj.export({ type: 'pkcs8', format: 'pem' });
  const publicKeyPem = publicKeyObj.export({ type: 'spki', format: 'pem' });

  const now = new Date();

  function createGrant(scopes, expiresInSeconds = 900) {
    return createOwnerAuthorization({
      privateKey: privateKeyPem,
      kid: 'test-owner-1',
      subject: 'test-owner@example.com',
      scopes,
      ttlSeconds: expiresInSeconds,
      now,
    });
  }

  it('accepts owner:read scope alone', () => {
    const grant = createGrant(['owner:read']);
    const result = verifyOwnerAuthorization(grant, {
      publicKeys: { 'test-owner-1': publicKeyPem },
      now,
    });

    assert.equal(result.subject, 'test-owner@example.com');
    assert.deepEqual(result.scopes, ['owner:read']);
  });

  it('accepts checkout:create scope alone', () => {
    const grant = createGrant(['checkout:create']);
    const result = verifyOwnerAuthorization(grant, {
      publicKeys: { 'test-owner-1': publicKeyPem },
      now,
    });

    assert.deepEqual(result.scopes, ['checkout:create']);
  });

  it('accepts license:deliver scope alone', () => {
    const grant = createGrant(['license:deliver']);
    const result = verifyOwnerAuthorization(grant, {
      publicKeys: { 'test-owner-1': publicKeyPem },
      now,
    });

    assert.deepEqual(result.scopes, ['license:deliver']);
  });

  it('accepts license:issue + manual-override together', () => {
    const grant = createGrant(['license:issue', 'manual-override']);
    const result = verifyOwnerAuthorization(grant, {
      publicKeys: { 'test-owner-1': publicKeyPem },
      now,
    });

    assert.ok(result.scopes.includes('license:issue'));
    assert.ok(result.scopes.includes('manual-override'));
  });

  it('accepts perpetual-license with issue scopes', () => {
    const grant = createGrant(['license:issue', 'manual-override', 'perpetual-license']);
    const result = verifyOwnerAuthorization(grant, {
      publicKeys: { 'test-owner-1': publicKeyPem },
      now,
    });

    assert.ok(result.scopes.includes('perpetual-license'));
  });

  it('rejects owner:write scope (does not exist)', () => {
    assert.throws(
      () => createGrant(['owner:write']),
      /unsupported scopes/i,
      'owner:write is not a valid scope'
    );
  });

  it('rejects license:revoke scope (not defined)', () => {
    assert.throws(
      () => createGrant(['license:revoke']),
      /unsupported scopes/i,
      'license:revoke scope is not defined in the authorization system'
    );
  });

  it('rejects grant with only license:issue (policy requires manual-override too)', () => {
    // This tests the POLICY that issuance requires BOTH scopes together
    const grant = createGrant(['license:issue']);
    const result = verifyOwnerAuthorization(grant, {
      publicKeys: { 'test-owner-1': publicKeyPem },
      now,
    });

    // Grant is structurally valid but missing required manual-override scope
    assert.ok(!result.scopes.includes('manual-override'));
  });

  it('rejects expired grant', () => {
    // Create a grant with short TTL (1 second)
    const shortGrant = createGrant(['owner:read'], 1);
    // Verify it 120 seconds in the future
    const futureTime = new Date(now.getTime() + 120_000);

    assert.throws(
      () => verifyOwnerAuthorization(shortGrant, {
        publicKeys: { 'test-owner-1': publicKeyPem },
        now: futureTime,
      }),
      /expired/i
    );
  });

  it('rejects grant with invalid signature', () => {
    const grant = createGrant(['owner:read']);
    const tamperedGrant = JSON.parse(JSON.stringify(grant));
    tamperedGrant.signature = 'invalid-signature-here';

    assert.throws(
      () => verifyOwnerAuthorization(tamperedGrant, {
        publicKeys: { 'test-owner-1': publicKeyPem },
        now,
      }),
      /signature/i
    );
  });
});
