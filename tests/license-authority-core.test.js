import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  LicenseAuthority,
  createMemoryAuthorityStore
} from '../services/license-authority/core.js';
import {
  createLicenseLeaseSigningBytes,
  LicenseAuthorityError
} from '../src/license-authority.js';
import { PLAN_FEATURES } from '../src/entitlements.js';
import {
  AUTHORITY_KEY_MANAGEMENT_CONTRACT,
  AUTHORITY_PERSISTENCE_CONTRACT,
  assertKeyManagementBoundary,
  assertPersistenceBoundary
} from '../services/license-authority/boundaries.js';

function clockAt(value) {
  return () => new Date(value);
}

function createTestKeyProvider({ privateKey, kid = 'authority-key-2026-01' } = {}) {
  const key = privateKey || crypto.generateKeyPairSync('ed25519').privateKey;
  return Object.freeze({
    async getSigner({ purpose } = {}) {
      assert.equal(purpose, 'license-lease');
      return Object.freeze({
        kid,
        async sign(data) {
          return crypto.sign(null, data, key).toString('base64url');
        }
      });
    }
  });
}

test('authority persistence and key-management boundaries are explicit', async () => {
  const store = createMemoryAuthorityStore();
  assert.equal(AUTHORITY_PERSISTENCE_CONTRACT, 'witness-license-authority-persistence.v1');
  assert.equal(AUTHORITY_KEY_MANAGEMENT_CONTRACT, 'witness-license-authority-key-management.v1');
  assert.equal(assertPersistenceBoundary(store), store);

  const keyProvider = createTestKeyProvider();
  assert.equal(assertKeyManagementBoundary(keyProvider), keyProvider);
});

test('memory persistence transaction rolls back record and audit atomically', async () => {
  const store = createMemoryAuthorityStore();
  await assert.rejects(
    store.transaction(async (tx) => {
      await tx.putLicense({ licenseId: 'lic_txn', state: 'pending' });
      await tx.appendAudit({ licenseId: 'lic_txn', event: 'created' });
      throw new Error('forced transaction failure');
    }),
    /forced transaction failure/
  );

  assert.equal(await store.getLicense('lic_txn'), null);
  assert.deepEqual(await store.listAudit(), []);
});

test('authority create -> activate -> issue lease follows atomic persistence and audit flow', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const store = createMemoryAuthorityStore();
  const authority = new LicenseAuthority({
    store,
    keyProvider: createTestKeyProvider({ privateKey }),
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
  assert.equal(lease.payload.licenseId, 'lic_001');
  assert.equal(lease.payload.generation, 1);
  assert.equal(lease.payload.status, 'active');

  const signatureValid = crypto.verify(
    null,
    createLicenseLeaseSigningBytes(lease),
    publicKey,
    Buffer.from(lease.signature, 'base64url')
  );
  assert.equal(signatureValid, true);

  const audits = await store.listAudit();
  assert.deepEqual(audits.map((entry) => entry.event), ['created', 'activate', 'lease.issued']);
});

test('authority refuses lease issuance from non-active states', async () => {
  const authority = new LicenseAuthority({
    keyProvider: createTestKeyProvider(),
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
  const authority = new LicenseAuthority({
    keyProvider: createTestKeyProvider(),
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
  let current = new Date('2026-10-01T00:00:00.000Z');
  const authority = new LicenseAuthority({
    keyProvider: createTestKeyProvider(),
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

test('key boundary rejects providers or signers exposing raw private material', async () => {
  assert.throws(
    () => assertKeyManagementBoundary({ privateKey: 'secret', getSigner() {} }),
    (error) => error.code === 'AUTHORITY_KEY_MATERIAL_EXPOSED'
  );

  const provider = {
    async getSigner() {
      return { kid: 'authority-key-2026-01', privateKey: 'secret', sign() {} };
    }
  };

  const authority = new LicenseAuthority({
    keyProvider: provider,
    clock: clockAt('2026-10-01T00:00:00.000Z')
  });

  await authority.createLicense({
    licenseId: 'lic_006',
    customerId: 'customer_006',
    plan: 'pro',
    repoUrl: 'https://github.com/example/acme-app'
  });
  await authority.applyEvent('lic_006', 'activate');

  await assert.rejects(
    authority.issueLease('lic_006'),
    (error) => error.code === 'AUTHORITY_KEY_MATERIAL_EXPOSED'
  );
});


test('atomic lease orchestration transitions, issues one lease, and is idempotent by operation key', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const store = createMemoryAuthorityStore();
  const authority = new LicenseAuthority({
    store,
    keyProvider: createTestKeyProvider({ privateKey }),
    clock: clockAt('2026-10-01T01:00:00.000Z'),
    leaseTtlSeconds: 600
  });

  await authority.createLicense({
    licenseId: 'lic_orch_001',
    customerId: 'customer_orch_001',
    plan: 'pro',
    repoUrl: 'https://github.com/example/orch-app'
  });

  const first = await authority.applyEventAndIssueLease('lic_orch_001', 'activate', {
    operationKey: 'stripe:evt_orch_001',
    metadata: {
      billingProvider: 'stripe',
      billingEventId: 'evt_orch_001',
      billingEventHash: 'b'.repeat(64),
      idempotencyKey: 'evt_orch_001'
    }
  });

  assert.equal(first.status, 'processed');
  assert.equal(first.authorityState, 'active');
  assert.equal(first.lease.payload.generation, 1);

  const replay = await authority.applyEventAndIssueLease('lic_orch_001', 'activate', {
    operationKey: 'stripe:evt_orch_001',
    metadata: {
      billingProvider: 'stripe',
      billingEventId: 'evt_orch_001',
      billingEventHash: 'b'.repeat(64),
      idempotencyKey: 'evt_orch_001'
    }
  });

  assert.equal(replay.status, 'duplicate');
  assert.equal(replay.lease.payload.leaseId, first.lease.payload.leaseId);

  const stored = await authority.getLicense('lic_orch_001');
  assert.equal(stored.state, 'active');
  assert.equal(stored.leaseGeneration, 1);

  const signatureValid = crypto.verify(
    null,
    createLicenseLeaseSigningBytes(first.lease),
    publicKey,
    Buffer.from(first.lease.signature, 'base64url')
  );
  assert.equal(signatureValid, true);

  assert.deepEqual(
    (await store.listAudit()).map((entry) => entry.event),
    ['created', 'activate', 'lease.issued']
  );
});

test('atomic lease orchestration rolls back Authority state and operation on signing failure', async () => {
  const store = createMemoryAuthorityStore();
  const authority = new LicenseAuthority({
    store,
    keyProvider: {
      async getSigner() {
        return {
          kid: 'test-key',
          async sign() {
            throw new Error('forced-signing-failure');
          }
        };
      }
    },
    clock: clockAt('2026-10-01T02:00:00.000Z'),
    leaseTtlSeconds: 600
  });

  await authority.createLicense({
    licenseId: 'lic_orch_002',
    customerId: 'customer_orch_002',
    plan: 'enterprise-shield',
    repoUrl: 'https://github.com/example/orch-app-2'
  });

  await assert.rejects(
    authority.applyEventAndIssueLease('lic_orch_002', 'activate', {
      operationKey: 'stripe:evt_orch_002',
      metadata: {billingEventId: 'evt_orch_002'}
    }),
    /forced-signing-failure/
  );

  const stored = await authority.getLicense('lic_orch_002');
  assert.equal(stored.state, 'pending');
  assert.equal(stored.leaseGeneration, 0);
  assert.equal(await store.getLeaseOperation('stripe:evt_orch_002'), null);
  assert.deepEqual(
    (await store.listAudit()).map((entry) => entry.event),
    ['created']
  );
});

test('lease orchestration refuses operation-key reuse for different work', async () => {
  const store = createMemoryAuthorityStore();
  const authority = new LicenseAuthority({
    store,
    keyProvider: createTestKeyProvider(),
    clock: clockAt('2026-10-01T03:00:00.000Z')
  });

  await authority.createLicense({
    licenseId: 'lic_orch_003',
    customerId: 'customer_orch_003',
    plan: 'pro',
    repoUrl: 'https://github.com/example/orch-app-3'
  });

  await authority.applyEventAndIssueLease('lic_orch_003', 'activate', {
    operationKey: 'stripe:evt_orch_conflict',
    metadata: {billingEventId: 'evt_orch_conflict', billingEventHash: 'c'.repeat(64)}
  });

  await assert.rejects(
    authority.applyEventAndIssueLease('lic_orch_003', 'renew', {
      operationKey: 'stripe:evt_orch_conflict',
      metadata: {billingEventId: 'evt_orch_conflict', billingEventHash: 'c'.repeat(64)}
    }),
    (error) => error instanceof LicenseAuthorityError &&
      error.code === 'LEASE_ORCHESTRATION_IDEMPOTENCY_CONFLICT'
  );
});


test('authority rejects out-of-order renewal after cancellation and revoke', async () => {
  const authority = new LicenseAuthority({
    keyProvider: createTestKeyProvider(),
    clock: clockAt('2026-10-02T00:00:00.000Z')
  });

  await authority.createLicense({
    licenseId: 'lic_terminal_order_001',
    customerId: 'customer_terminal_001',
    plan: 'pro',
    repoUrl: 'https://github.com/example/terminal-app'
  });
  await authority.applyEvent('lic_terminal_order_001', 'activate');
  await authority.applyEvent('lic_terminal_order_001', 'cancel');

  await assert.rejects(
    authority.applyEvent('lic_terminal_order_001', 'renew'),
    (error) => error instanceof LicenseAuthorityError &&
      error.code === 'LICENSE_STATE_TRANSITION_INVALID'
  );

  await authority.applyEvent('lic_terminal_order_001', 'revoke');

  await assert.rejects(
    authority.applyEvent('lic_terminal_order_001', 'renew'),
    (error) => error instanceof LicenseAuthorityError &&
      error.code === 'LICENSE_STATE_TRANSITION_INVALID'
  );

  assert.equal(
    (await authority.getLicense('lic_terminal_order_001')).state,
    'revoked'
  );
});

test('authority rejects a late payment-success event after revoke', async () => {
  const authority = new LicenseAuthority({
    keyProvider: createTestKeyProvider(),
    clock: clockAt('2026-10-02T01:00:00.000Z')
  });

  await authority.createLicense({
    licenseId: 'lic_terminal_order_002',
    customerId: 'customer_terminal_002',
    plan: 'pro',
    repoUrl: 'https://github.com/example/terminal-app-2'
  });
  await authority.applyEvent('lic_terminal_order_002', 'activate');
  await authority.applyEvent('lic_terminal_order_002', 'revoke');

  await assert.rejects(
    authority.applyEvent('lic_terminal_order_002', 'payment-succeeded'),
    (error) => error instanceof LicenseAuthorityError &&
      error.code === 'LICENSE_STATE_TRANSITION_INVALID'
  );

  assert.equal(
    (await authority.getLicense('lic_terminal_order_002')).state,
    'revoked'
  );
});
