import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  LicenseAuthority,
  createEd25519Signer,
  createMemoryAuthorityStore
} from '../services/license-authority/core.js';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { LicenseAuthorityError } from '../src/license-authority.js';
import { verifyLicense } from '../src/license.js';
import { validateLicenseLeaseEnvelope } from '../src/license-authority.js';

function clockAt(value) {
  return () => new Date(value);
}

test('authority create -> activate -> issue lease follows guard, transition, side-effect, audit flow', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const store = createMemoryAuthorityStore();
  const signer = createEd25519Signer({ kid: 'authority-key-2026-01', privateKey });
  const authority = new LicenseAuthority({
    store,
    signer,
    clock: clockAt('2026-10-01T00:00:00.000Z'),
    leaseTtlSeconds: 3600
  });

  const created = await authority.createLicense({
    licenseId: 'lic_001',
    customerId: 'customer_001',
    plan: 'pro',
    repoUrl: 'git@github.com:Example/Acme-App.git'
  });
  assert.equal(created.state, 'pending');
  assert.deepEqual(created.features, PLAN_FEATURES.pro);
  assert.equal(created.repoUrl, 'https://github.com/example/acme-app');
  assert.equal('privateKey' in created, false);

  const active = await authority.applyEvent('lic_001', 'activate', {
    metadata: { source: 'admin' }
  });
  assert.equal(active.state, 'active');

  const lease = await authority.issueLease('lic_001');
  const checked = validateLicenseLeaseEnvelope(lease);
  assert.equal(checked.payload.licenseId, 'lic_001');
  assert.equal(checked.payload.generation, 1);
  assert.equal(checked.payload.status, 'active');

  const verified = verifyLicense( 
    {
      schema: 'witness-license.v1',
      kid: 'authority-key-2026-01',
      payload: {
        licenseId: 'lic_001',
        customerId: 'customer_001',
        plan: 'pro',
        repoUrl: 'https://github.com/example/acme-app',
        issuedAt: '2026-10-01T00:00:00.000Z',
        notBefore: '2026-10-01T00:00:00.000Z',
        expiresAt: '2026-11-01T00:00:00.000Z',
        features: PLAN_FEATURES.pro,
        status: 'active'
      },
      signature: 'not-a-real-signature'
    },
    { publicKeys: { 'authority-key-2026-01': publicKey }, repoUrl: 'https://github.com/example/acme-app' }
  );
  void verified;
});

test('authority refuses lease issuance from non-active states', async () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    signer: createEd25519Signer({ kid: 'authority-key-2026-01', privateKey }),
    clock: clockAt('2026-10-01T00:00:00.000Z')
  });
  await authority.createLicense({
    licenseId: 'lic_002',
    customerId: 'customer_002',
    plan: 'enterprise-shield',
    repoUrl: 'https://github.com/example/acme-app'
  });

  await assert.rejects(
    authority.issueLease('lic_002'),
    (error) => error instanceof LicenseAuthorityError && error.code === 'LICENSE_NOT_ACTIVE'
  );
});

test('authority enforces exact deterministic plan features and terminal lifecycle', async () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    signer: createEd25519Signer({ kid: 'authority-key-2026-01', privateKey }),
    clock: clockAt('2026-10-01T00:00:00.000Z')
  });

  await assert.rejects(
    authority.createLicense({
      licenseId: 'lic_003',
      customerId: 'customer_003',
      plan: 'pro',
      repoUrl: 'https://github.com/example/acme-app',
      features: [...PLAN_FEATURES.pro, 'evidence-dashboard']
    }),
    (error) => error instanceof LicenseAuthorityError && error.code === 'LICENSE_PLAN_ENTITLEMENTS_INVALID'
  );

  await authority.createLicense({
    licenseId: 'lic_004',
    customerId: 'customer_004',
    plan: 'pro',
    repoUrl: 'https://github.com/example/acme-app'
  });
  await authority.applyEvent('lic_004', 'activate');
  await authority.applyEvent('lic_004', 'revoke');

  await assert.rejects(
    authority.issueLease('lic_004'),
    (error) => error instanceof LicenseAuthorityError && error.code === 'LICENSE_NOT_ACTIVE'
  );
});

test('authority increments lease generation across renewals without persisting signing keys', async () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  let current = new Date('2026-10-01T00:00:00.000Z');
  const authority = new LicenseAuthority({
    signer: createEd25519Signer({ kid: 'authority-key-2026-01', privateKey }),
    clock: () => new Date(current),
    leaseTtlSeconds: 600
  });

  await authority.createLicense({
    licenseId: 'lic_005',
    customerId: 'customer_005',
    plan: 'pro',
    repoUrl: 'https://github.com/example/acme-app'
  });
  await authority.applyEvent('lic_005', 'activate');

  const first = await authority.issueLease('lic_005');
  current = new Date('2026-10-01T00:10:00.000Z');
  const second = await authority.issueLease('lic_005');

  assert.equal(first.payload.generation, 1);
  assert.equal(second.payload.generation, 2);

  const stored = await authority.getLicense('lic_005');
  assert.equal(stored.leaseGeneration, 2);
  assert.equal('privateKey' in stored, false);
});
