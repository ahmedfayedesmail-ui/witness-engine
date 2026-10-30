import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMemoryAuthorityStore, LicenseAuthority } from '../services/license-authority/core.js';
import { issueManualOverride } from '../services/license-authority/manual-override.js';
import {
  OWNER_AUTH_SCHEMA,
  createOwnerAuthorizationSigningBytes,
  verifyOwnerAuthorization
} from '../src/owner-authorization.js';
import {
  COMMERCIAL_CONFIG_SCHEMA,
  COMMERCIAL_PLANS,
  COMMERCIAL_ADDONS,
  MANUAL_OVERRIDE_BILLING_STATUS,
  PERPETUAL_LICENSE_EXPIRES_AT
} from '../src/commercial-config.js';
import {
  createLicenseSigningBytes,
  validateLicenseEnvelope
} from '../src/license.js';

function createTestKeyProvider() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privateKey,
    publicKey,
    provider: Object.freeze({
      async getSigner({ purpose } = {}) {
        assert.equal(purpose, 'license-lease');
        return Object.freeze({
          kid: 'authority-test-key',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        });
      }
    })
  };
}

function createOwnerGrant(privateKey, overrides = {}) {
  const envelope = {
    schema: OWNER_AUTH_SCHEMA,
    kid: 'owner-test-key',
    payload: {
      grantId: 'owner_grant_001',
      subject: 'owner:ahmed',
      audience: 'witness-authority',
      issuedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 839_000).toISOString(),
      scopes: ['license:issue', 'manual-override', 'perpetual-license'],
      nonce: 'owner-nonce-001',
      ...overrides
    },
    signature: ''
  };
  envelope.signature = crypto.sign(
    null,
    createOwnerAuthorizationSigningBytes(envelope),
    privateKey
  ).toString('base64url');
  return envelope;
}

test('commercial configuration is deterministic and records the agreed packaging', () => {
  assert.equal(COMMERCIAL_CONFIG_SCHEMA, 'witness-commercial-config.v1');
  assert.deepEqual(COMMERCIAL_PLANS.pro.features, [
    'full-scan',
    'auto-generation',
    'behavioral-causality',
    'behavioral-archaeology',
    'counterfactual-basic',
    'impossible-state-basic'
  ]);
  assert.equal(COMMERCIAL_PLANS.pro.priceUsd, 499);
  assert.equal(COMMERCIAL_PLANS.pro.priceEgpApprox, 25950);
  assert.equal(COMMERCIAL_PLANS['enterprise-shield'].priceUsd, 1499);
  assert.equal(COMMERCIAL_PLANS['enterprise-shield'].priceEgpApprox, 77950);
  assert.equal(COMMERCIAL_PLANS.free.policy.requiresSignedLicense, true);
  // Only limits WITNESS enforces: one repository (the licence binding) and no saved sessions.
  assert.equal(COMMERCIAL_PLANS.free.policy.maxRepositories, 1);
  assert.equal(COMMERCIAL_PLANS.free.policy.signedInPersonas, false);
  assert.deepEqual(['repositoryVisibility', 'maxScans', 'maxDrafts'].filter(key => key in COMMERCIAL_PLANS.free.policy), []);
  assert.equal(COMMERCIAL_PLANS.free.policy.collision, false);
  assert.equal(COMMERCIAL_PLANS.free.policy.evidenceDashboard, false);
});

test('Protection Engine add-on is deterministic, one-time, and Enterprise-only', () => {
  assert.equal(COMMERCIAL_ADDONS['protection-engine'].priceUsd, 999);
  assert.equal(COMMERCIAL_ADDONS['protection-engine'].billingType, 'one-time');
  assert.deepEqual(COMMERCIAL_ADDONS['protection-engine'].requiresPlans, ['enterprise-shield']);
  assert.ok(COMMERCIAL_ADDONS['protection-engine'].features.includes('critical-workflow-protection'));
});

test('Owner authorization accepts the exact 15-minute maximum TTL', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(privateKey, {
    issuedAt: '2026-10-01T12:00:00.000Z',
    expiresAt: '2026-10-01T12:15:00.000Z'
  });
  const result = verifyOwnerAuthorization(grant, {
    publicKeys: {'owner-test-key': publicKey.export({format:'pem',type:'spki'})},
    requiredScopes: ['license:issue'],
    now: new Date('2026-10-01T12:05:00.000Z')
  });
  assert.equal(result.valid, true);
});

test('Owner authorization rejects grants longer than the hard 15-minute TTL', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(privateKey, { issuedAt: '2026-10-01T00:00:00.000Z', expiresAt: '2026-10-01T00:15:01.000Z' });
  assert.throws(() => verifyOwnerAuthorization(grant, { publicKeys: {'owner-test-key': publicKey.export({format:'pem',type:'spki'})}, now: new Date('2026-10-01T00:05:00.000Z') }), error => error?.code === 'OWNER_AUTH_TTL_EXCEEDED');
});

test('Owner authorization is independently signed and scope-gated', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(privateKey, { issuedAt: '2026-10-01T11:59:00.000Z', expiresAt: '2026-10-01T12:14:00.000Z' });
  const result = verifyOwnerAuthorization(grant, {
    publicKeys: {'owner-test-key': publicKey.export({format:'pem',type:'spki'})},
    requiredScopes: ['license:issue', 'manual-override'],
    now: new Date('2026-10-01T12:00:00.000Z')
  });
  assert.equal(result.valid, true);
  assert.equal(result.subject, 'owner:ahmed');

  const tampered = {
    ...grant,
    payload: {...grant.payload, subject:'attacker'}
  };
  assert.throws(
    () => verifyOwnerAuthorization(tampered, {
      publicKeys: {'owner-test-key': publicKey.export({format:'pem',type:'spki'})},
      requiredScopes: ['license:issue'],
      now: new Date('2026-10-01T12:00:00.000Z')
    }),
    (error) => error.code === 'OWNER_AUTH_SIGNATURE_INVALID'
  );
});

test('Manual override requires the atomic Authority issuance boundary', async () => {
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const ownerGrant = createOwnerGrant(ownerPair.privateKey);
  const fakeAuthority = {
    createLicense: async () => {},
    applyEvent: async () => {},
    issueLicense: async () => {}
  };

  await assert.rejects(
    issueManualOverride({
      authority: fakeAuthority,
      ownerAuthorization: ownerGrant,
      ownerPublicKeys: {
        'owner-test-key': ownerPair.publicKey.export({ format: 'pem', type: 'spki' })
      },
      customerId: 'customer_guard_001',
      repoUrl: 'https://github.com/example/guard-app',
      plan: 'free',
      expiresAt: '2026-10-31T00:00:00.000Z',
      free: true
    }),
    (error) => error?.code === 'MANUAL_OVERRIDE_AUTHORITY_INVALID'
  );
});

test('Manual override issues an ACTIVE signed license with separate billing status', async () => {
  const { privateKey, publicKey, provider } = createTestKeyProvider();
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const ownerGrant = createOwnerGrant(ownerPair.privateKey);
  const ownerKeys = {'owner-test-key': ownerPair.publicKey.export({format:'pem',type:'spki'})};

  const store = createMemoryAuthorityStore();
  const authority = new LicenseAuthority({
    store,
    keyProvider: provider,
    clock: () => new Date('2026-10-01T12:00:00.000Z'),
    leaseTtlSeconds: 3600
  });

  const result = await issueManualOverride({
    authority,
    ownerAuthorization: ownerGrant,
    ownerPublicKeys: ownerKeys,
    customerId: 'customer_support_001',
    repoUrl: 'https://github.com/example/acme-app',
    plan: 'free',
    expiresAt: '2026-10-31T00:00:00.000Z',
    free: true
  });

  assert.equal(result.billingStatus, MANUAL_OVERRIDE_BILLING_STATUS);
  assert.equal(result.plan, 'free');
  const checked = validateLicenseEnvelope(result.license);
  assert.equal(checked.payload.status, 'active');
  assert.equal(checked.payload.plan, 'free');
  assert.deepEqual(checked.payload.features, COMMERCIAL_PLANS.free.features);
  assert.equal(checked.payload.extensions.commercial.billingStatus, 'MANUAL_OVERRIDE');
  assert.equal(checked.payload.extensions.commercial.freeTier, true);

  const signatureValid = crypto.verify(
    null,
    createLicenseSigningBytes(result.license),
    publicKey,
    Buffer.from(result.license.signature, 'base64url')
  );
  assert.equal(signatureValid, true);

  const audits = await store.listAudit();
  assert.deepEqual(audits.map((entry) => entry.event), ['created', 'activate', 'license.issued', 'owner.authorization.used']);
});

test('Owner grantId cannot be reused by a newly signed grant', async () => {
  const { provider } = createTestKeyProvider();
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(ownerPair.privateKey, {grantId:'owner_reuse_id', nonce:'nonce_a'});
  const reusedGrant = createOwnerGrant(ownerPair.privateKey, {grantId:'owner_reuse_id', nonce:'nonce_b'});
  const ownerKeys = {'owner-test-key': ownerPair.publicKey.export({format:'pem',type:'spki'})};
  const authority = new LicenseAuthority({store:createMemoryAuthorityStore(),keyProvider:provider,clock:()=>new Date('2026-10-01T12:00:00.000Z')});
  await issueManualOverride({authority,ownerAuthorization:grant,ownerPublicKeys:ownerKeys,customerId:'customer_same_grant_1',repoUrl:'https://github.com/example/same-grant-1',plan:'enterprise-shield',expiresAt:'2026-11-01T00:00:00.000Z'});
  await assert.rejects(issueManualOverride({authority,ownerAuthorization:reusedGrant,ownerPublicKeys:ownerKeys,customerId:'customer_same_grant_2',repoUrl:'https://github.com/example/same-grant-2',plan:'enterprise-shield',expiresAt:'2026-11-01T00:00:00.000Z'}), error => error?.code === 'OWNER_AUTH_REPLAYED');
  assert.equal((await authority.store.listLicenses()).length,1);
});

test('Owner authorization is one-time and rejects exact replay', async () => {
  const { provider } = createTestKeyProvider();
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(ownerPair.privateKey);
  const ownerKeys = {'owner-test-key': ownerPair.publicKey.export({format:'pem',type:'spki'})};
  const authority = new LicenseAuthority({store:createMemoryAuthorityStore(),keyProvider:provider,clock:()=>new Date('2026-10-01T12:00:00.000Z')});
  await issueManualOverride({authority,ownerAuthorization:grant,ownerPublicKeys:ownerKeys,customerId:'customer_replay_001',repoUrl:'https://github.com/example/replay-app',plan:'enterprise-shield',expiresAt:'2026-11-01T00:00:00.000Z'});
  await assert.rejects(issueManualOverride({authority,ownerAuthorization:grant,ownerPublicKeys:ownerKeys,customerId:'customer_replay_002',repoUrl:'https://github.com/example/replay-app-2',plan:'enterprise-shield',expiresAt:'2026-11-01T00:00:00.000Z'}),error=>error?.code==='OWNER_AUTH_REPLAYED');
  assert.equal((await authority.store.listLicenses()).length,1);
  const used=await authority.store.listAudit();
  assert.equal(used.filter(x=>x.event==='owner.authorization.used').length,1);
});

test('Concurrent manual overrides with the same Owner grant serialize to one issuance', async () => {
  const { provider } = createTestKeyProvider();
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(ownerPair.privateKey);
  const ownerKeys = {'owner-test-key': ownerPair.publicKey.export({format:'pem',type:'spki'})};
  const authority = new LicenseAuthority({store:createMemoryAuthorityStore(),keyProvider:provider,clock:()=>new Date('2026-10-01T12:00:00.000Z')});
  const results = await Promise.allSettled(Array.from({length:8}, (_, index) => issueManualOverride({
    authority,
    ownerAuthorization:grant,
    ownerPublicKeys:ownerKeys,
    customerId:'customer_concurrent_owner_'+index,
    repoUrl:'https://github.com/example/concurrent-owner-'+index,
    plan:'enterprise-shield',
    expiresAt:'2026-11-01T00:00:00.000Z'
  })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length,1);
  assert.equal(results.filter(result => result.status === 'rejected' && result.reason?.code === 'OWNER_AUTH_REPLAYED').length,7);
  assert.equal((await authority.store.listLicenses()).length,1);
  assert.equal((await authority.store.listAudit()).filter(entry => entry.event === 'owner.authorization.used').length,1);
});

test('Manual override rolls back the entire issuance when signing fails', async () => {
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const ownerGrant = createOwnerGrant(ownerPair.privateKey);
  const store = createMemoryAuthorityStore();
  const failingProvider = Object.freeze({
    async getSigner() {
      return Object.freeze({
        kid: 'authority-failure-key',
        async sign() {
          throw new Error('forced authority signing failure');
        }
      });
    }
  });
  const authority = new LicenseAuthority({
    store,
    keyProvider: failingProvider,
    clock: () => new Date('2026-10-01T12:00:00.000Z')
  });

  await assert.rejects(
    issueManualOverride({
      authority,
      ownerAuthorization: ownerGrant,
      ownerPublicKeys: {
        'owner-test-key': ownerPair.publicKey.export({format: 'pem', type: 'spki'})
      },
      customerId: 'customer_atomicity_001',
      repoUrl: 'https://github.com/example/atomicity-app',
      plan: 'enterprise-shield',
      expiresAt: '2026-11-01T00:00:00.000Z'
    }),
    /forced authority signing failure/
  );

  assert.deepEqual(await store.listLicenses(), []);
  assert.deepEqual(await store.listAudit(), []);
});

test('Owner authorization use marker rolls back when signing fails', async () => {
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const ownerGrant = createOwnerGrant(ownerPair.privateKey);
  const store = createMemoryAuthorityStore();
  const failingProvider = Object.freeze({async getSigner(){return Object.freeze({kid:'authority-failure-key',async sign(){throw new Error('forced authority signing failure');}});}});
  const authority = new LicenseAuthority({store,keyProvider:failingProvider,clock:()=>new Date('2026-10-01T12:00:00.000Z')});
  const ownerKeys={'owner-test-key':ownerPair.publicKey.export({format:'pem',type:'spki'})};
  await assert.rejects(issueManualOverride({authority,ownerAuthorization:ownerGrant,ownerPublicKeys:ownerKeys,customerId:'customer_replay_rollback',repoUrl:'https://github.com/example/replay-rollback-app',plan:'enterprise-shield',expiresAt:'2026-11-01T00:00:00.000Z'}),/forced authority signing failure/);
  assert.deepEqual(await store.listLicenses(),[]); assert.deepEqual(await store.listAudit(),[]);
});

test('Manual override refuses missing owner authorization and perpetual non-enterprise plans', async () => {
  const { provider } = createTestKeyProvider();
  const authority = new LicenseAuthority({keyProvider:provider});

  await assert.rejects(
    issueManualOverride({
      authority,
      customerId:'customer_1',
      repoUrl:'https://github.com/example/acme-app',
      plan:'free',
      expiresAt:'2026-10-31T00:00:00.000Z'
    }),
    (error) => error.code === 'OWNER_AUTH_REQUIRED'
  );

  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(ownerPair.privateKey);
  await assert.rejects(
    issueManualOverride({
      authority,
      ownerAuthorization:grant,
      ownerPublicKeys:{'owner-test-key':ownerPair.publicKey.export({format:'pem',type:'spki'})},
      customerId:'customer_1',
      repoUrl:'https://github.com/example/acme-app',
      plan:'pro',
      perpetual:true,
      expiresAt:PERPETUAL_LICENSE_EXPIRES_AT
    }),
    (error) => error.code === 'PERPETUAL_PLAN_INVALID'
  );
});

test('Owner manual override can attach the signed Protection Engine add-on entitlement', async () => {
  const {provider,publicKey}=createTestKeyProvider();
  const ownerPair=crypto.generateKeyPairSync('ed25519');
  const grant=createOwnerGrant(ownerPair.privateKey);
  const authority=new LicenseAuthority({
    keyProvider:provider,
    clock:()=>new Date('2026-10-01T12:00:00.000Z')
  });

  const result=await issueManualOverride({
    authority,
    ownerAuthorization:grant,
    ownerPublicKeys:{'owner-test-key':ownerPair.publicKey.export({format:'pem',type:'spki'})},
    customerId:'customer_addon_001',
    repoUrl:'https://github.com/example/addon-app',
    plan:'enterprise-shield',
    expiresAt:'2026-11-01T00:00:00.000Z',
    addOnIds:['protection-engine']
  });

  assert.deepEqual(result.addOnIds,['protection-engine']);
  const addOns=result.license.payload.extensions.commercial.addOns;
  assert.equal(addOns.length,1);
  assert.equal(addOns[0].id,'protection-engine');
  assert.deepEqual([...addOns[0].features].sort(),[...COMMERCIAL_ADDONS['protection-engine'].features].sort());

  const signatureValid=crypto.verify(
    null,
    createLicenseSigningBytes(result.license),
    publicKey,
    Buffer.from(result.license.signature,'base64url')
  );
  assert.equal(signatureValid,true);
});

test('perpetual Owner developer license is restricted to enterprise-shield and signed as perpetual', async () => {
  const { publicKey: signingPublicKey, provider } = createTestKeyProvider();
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(ownerPair.privateKey);
  const authority = new LicenseAuthority({
    keyProvider: provider,
    clock: () => new Date('2026-10-01T12:00:00.000Z')
  });

  const result = await issueManualOverride({
    authority,
    ownerAuthorization:grant,
    ownerPublicKeys:{'owner-test-key':ownerPair.publicKey.export({format:'pem',type:'spki'})},
    customerId:'owner:ahmed',
    repoUrl:'https://github.com/ahmedfayedesmail-ui/witness-engine',
    plan:'enterprise-shield',
    perpetual:true
  });

  assert.equal(result.expiresAt, PERPETUAL_LICENSE_EXPIRES_AT);
  assert.equal(result.license.payload.extensions.commercial.perpetual, true);
  assert.equal(result.license.payload.extensions.commercial.developerLicense, true);
  assert.equal(
    crypto.verify(
      null,
      createLicenseSigningBytes(result.license),
      signingPublicKey,
      Buffer.from(result.license.signature, 'base64url')
    ),
    true
  );
});