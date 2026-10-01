import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LICENSE_AUTHORITY_EVENTS,
  LICENSE_AUTHORITY_STATES,
  LICENSE_LEASE_SCHEMA,
  LicenseAuthorityError,
  canTransitionLicenseState,
  createLicenseLeaseSigningBytes,
  isTerminalLicenseState,
  transitionLicenseState,
  validateLicenseLeaseEnvelope
} from '../src/license-authority.js';

test('authority state machine exposes the documented lifecycle states and events', () => {
  assert.deepEqual(LICENSE_AUTHORITY_STATES, [
    'pending', 'active', 'grace', 'cancelled', 'expired', 'revoked', 'suspended'
  ]);
  assert.deepEqual(LICENSE_AUTHORITY_EVENTS, [
    'activate', 'renew', 'payment-failed', 'payment-succeeded', 'cancel',
    'grace-ended', 'suspend', 'resume', 'revoke', 'expire'
  ]);

  assert.equal(canTransitionLicenseState('pending', 'activate'), true);
  assert.equal(canTransitionLicenseState('active', 'payment-failed'), true);
  assert.equal(canTransitionLicenseState('grace', 'payment-succeeded'), true);
  assert.equal(canTransitionLicenseState('cancelled', 'expire'), true);
  assert.equal(canTransitionLicenseState('expired', 'renew'), false);
  assert.equal(canTransitionLicenseState('revoked', 'activate'), false);
});

test('state transitions are deterministic and auditable', () => {
  const at = new Date('2026-10-01T00:00:00.000Z');
  const result = transitionLicenseState('active', 'payment-failed', {
    now: at,
    metadata: { source: 'billing-adapter', externalId: 'evt_123' }
  });

  assert.deepEqual(result, {
    previousState: 'active',
    state: 'grace',
    event: 'payment-failed',
    changedAt: '2026-10-01T00:00:00.000Z',
    metadata: { source: 'billing-adapter', externalId: 'evt_123' }
  });
  assert.equal(Object.isFrozen(result), true);
});

test('invalid lifecycle transitions fail closed', () => {
  assert.throws(
    () => transitionLicenseState('active', 'grace-ended'),
    (error) => error instanceof LicenseAuthorityError && error.code === 'LICENSE_STATE_TRANSITION_INVALID'
  );
  assert.equal(isTerminalLicenseState('expired'), true);
  assert.equal(isTerminalLicenseState('revoked'), true);
});

test('lease contract validates the authority payload without containing a private key', () => {
  const envelope = {
    schema: LICENSE_LEASE_SCHEMA,
    kid: 'authority-key-2026-01',
    payload: {
      leaseId: 'lease_001',
      licenseId: 'lic_001',
      customerId: 'customer_001',
      plan: 'enterprise-shield',
      repoUrl: 'https://github.com/example/acme-app',
      issuedAt: '2026-10-01T00:00:00.000Z',
      notBefore: '2026-10-01T00:00:00.000Z',
      expiresAt: '2026-10-01T01:00:00.000Z',
      features: ['full-scan', 'auto-generation'],
      status: 'active',
      generation: 3
    },
    signature: 'abc123'
  };

  const checked = validateLicenseLeaseEnvelope(envelope);
  assert.equal(checked.payload.repoUrl, 'https://github.com/example/acme-app');
  assert.equal(checked.payload.generation, 3);
  assert.deepEqual(checked.payload.features, ['full-scan', 'auto-generation']);

  const signingBytes = createLicenseLeaseSigningBytes(envelope);
  assert.equal(Buffer.isBuffer(signingBytes), true);
});

test('lease rejects non-active authority states and duplicate features', () => {
  const base = {
    schema: LICENSE_LEASE_SCHEMA,
    kid: 'authority-key-2026-01',
    payload: {
      leaseId: 'lease_001',
      licenseId: 'lic_001',
      customerId: 'customer_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/acme-app',
      issuedAt: '2026-10-01T00:00:00.000Z',
      notBefore: '2026-10-01T00:00:00.000Z',
      expiresAt: '2026-10-01T01:00:00.000Z',
      features: ['full-scan'],
      status: 'active'
    },
    signature: 'abc123'
  };

  assert.throws(
    () => validateLicenseLeaseEnvelope({ ...base, payload: { ...base.payload, status: 'grace' } }),
    (error) => error.code === 'LEASE_STATUS_INVALID'
  );

  assert.throws(
    () => validateLicenseLeaseEnvelope({ ...base, payload: { ...base.payload, features: ['full-scan', 'full-scan'] } }),
    (error) => error.code === 'LEASE_FEATURES_INVALID'
  );
});
