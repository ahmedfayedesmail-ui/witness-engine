import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  LicenseAuthority,
  createMemoryAuthorityStore
} from '../services/license-authority/core.js';
import { issueManualOverride } from '../services/license-authority/manual-override.js';
import {
  OWNER_AUTH_SCHEMA,
  createOwnerAuthorizationSigningBytes,
  verifyOwnerAuthorization
} from '../src/owner-authorization.js';
import {
  PLAN_FEATURES,
  assertCommercialPlanEntitlements
} from '../src/entitlements.js';
import {
  assertValidLicense,
  createLicenseSigningBytes,
  normalizeRepositoryUrl,
  WitnessLicenseError,
  LICENSE_EXIT_CODE
} from '../src/license.js';
import {
  LICENSE_RECORD_SCHEMA,
  AUTHORITY_AUDIT_SCHEMA
} from '../services/license-authority/core.js';

function createKeyProvider(privateKey, kid = 'ci-authority-key') {
  return Object.freeze({
    async getSigner({ purpose } = {}) {
      assert.equal(purpose, 'license-lease');
      return Object.freeze({
        kid,
        async sign(bytes) {
          return crypto.sign(null, bytes, privateKey).toString('base64url');
        }
      });
    }
  });
}

function createOwnerGrant(privateKey, {
  scopes = ['license:issue', 'manual-override', 'perpetual-license'],
  expiresAt = new Date(Date.now() + 3_600_000).toISOString(),
  issuedAt = new Date(Date.now() - 60_000).toISOString()
} = {}) {
  const grant = {
    schema: OWNER_AUTH_SCHEMA,
    kid: 'ci-owner-key',
    payload: {
      grantId: 'owner-chain-proof',
      subject: 'owner:ci',
      audience: 'witness-authority',
      issuedAt,
      expiresAt,
      scopes,
      nonce: 'owner-chain-nonce'
    },
    signature: ''
  };

  grant.signature = crypto.sign(
    null,
    createOwnerAuthorizationSigningBytes(grant),
    privateKey
  ).toString('base64url');

  return grant;
}

function signEquivalentLicense(privateKey, envelope) {
  return {
    ...envelope,
    signature: crypto
      .sign(null, createLicenseSigningBytes(envelope), privateKey)
      .toString('base64url')
  };
}

test('Owner -> Authority -> signed perpetual Enterprise license forms a complete fail-closed chain', async () => {
  const authorityPair = crypto.generateKeyPairSync('ed25519');
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: createKeyProvider(authorityPair.privateKey)
  });

  const repoUrl = 'https://github.com/example/customer-app';
  const ownerGrant = createOwnerGrant(ownerPair.privateKey);

  const owner = verifyOwnerAuthorization(ownerGrant, {
    publicKeys: {
      'ci-owner-key': ownerPair.publicKey.export({ format: 'pem', type: 'spki' })
    },
    requiredScopes: ['license:issue', 'manual-override', 'perpetual-license']
  });

  assert.equal(owner.valid, true);
  assert.equal(owner.subject, 'owner:ci');
  assert.ok(owner.grantId);

  const result = await issueManualOverride({
    authority,
    ownerAuthorization: ownerGrant,
    ownerPublicKeys: {
      'ci-owner-key': ownerPair.publicKey.export({ format: 'pem', type: 'spki' })
    },
    customerId: 'customer-chain-proof',
    repoUrl,
    plan: 'enterprise-shield',
    perpetual: true
  });

  assert.equal(result.billingStatus, 'MANUAL_OVERRIDE');
  assert.equal(result.plan, 'enterprise-shield');
  assert.equal(result.expiresAt, '9999-12-31T23:59:59.999Z');
  assert.equal(result.license.schema, 'witness-license.v1');
  assert.equal(result.license.payload.status, 'active');
  assert.equal(result.license.payload.repoUrl, normalizeRepositoryUrl(repoUrl));
  assert.deepEqual(
    [...result.license.payload.features].sort(),
    [...PLAN_FEATURES['enterprise-shield']].sort()
  );
  assert.equal(result.license.payload.extensions.commercial.perpetual, true);
  assert.equal(result.license.payload.extensions.commercial.developerLicense, true);
  assert.equal(result.license.payload.extensions.commercial.ownerSubject, 'owner:ci');
  assert.equal(result.license.payload.extensions.commercial.billingStatus, 'MANUAL_OVERRIDE');

  const verified = assertValidLicense(result.license, {
    publicKeys: authorityPair.publicKey.export({ format: 'pem', type: 'spki' }),
    repoUrl
  });

  assert.equal(verified.licenseId, result.license.payload.licenseId);
  assert.equal(verified.customerId, 'customer-chain-proof');
  assert.equal(verified.plan, 'enterprise-shield');
  assert.deepEqual([...verified.features].sort(), [...PLAN_FEATURES['enterprise-shield']].sort());
  assertCommercialPlanEntitlements({ plan: verified.plan, features: verified.features });

  const authorityRecord = await authority.getLicense(result.licenseId);
  assert.equal(authorityRecord?.schema, LICENSE_RECORD_SCHEMA);
  assert.equal(authorityRecord?.state, 'active');
  assert.equal(authorityRecord?.plan, 'enterprise-shield');
  assert.equal(authorityRecord?.repoUrl, normalizeRepositoryUrl(repoUrl));
  assert.equal(authorityRecord?.features.length, PLAN_FEATURES['enterprise-shield'].length);

  const audit = await authority.store.listAudit();
  assert.ok(audit.some((entry) =>
    entry.schema === AUTHORITY_AUDIT_SCHEMA &&
    entry.licenseId === result.licenseId &&
    entry.event === 'created'
  ));
  assert.ok(audit.some((entry) =>
    entry.schema === AUTHORITY_AUDIT_SCHEMA &&
    entry.licenseId === result.licenseId &&
    entry.event === 'activate' &&
    entry.metadata?.billingStatus === 'MANUAL_OVERRIDE'
  ));
  assert.ok(audit.some((entry) =>
    entry.schema === AUTHORITY_AUDIT_SCHEMA &&
    entry.licenseId === result.licenseId &&
    entry.event === 'license.issued'
  ));

  const tamperedPlan = {
    ...result.license,
    payload: {
      ...result.license.payload,
      plan: 'pro'
    }
  };

  await assert.rejects(
    async () => assertValidLicense(tamperedPlan, {
      publicKeys: authorityPair.publicKey.export({ format: 'pem', type: 'spki' }),
      repoUrl
    }),
    (error) => {
      assert.ok(error instanceof WitnessLicenseError);
      assert.equal(error.code, 'LICENSE_SIGNATURE_INVALID');
      assert.equal(error.exitCode, LICENSE_EXIT_CODE);
      return true;
    }
  );

  await assert.rejects(
    async () => assertValidLicense(result.license, {
      publicKeys: authorityPair.publicKey.export({ format: 'pem', type: 'spki' }),
      repoUrl: 'https://github.com/example/other-app'
    }),
    (error) => {
      assert.ok(error instanceof WitnessLicenseError);
      assert.equal(error.code, 'LICENSE_REPO_MISMATCH');
      assert.equal(error.exitCode, LICENSE_EXIT_CODE);
      return true;
    }
  );
});

test('Owner authorization cannot authorize perpetual issuance without the perpetual scope', async () => {
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(ownerPair.privateKey, {
    scopes: ['license:issue', 'manual-override']
  });

  await assert.rejects(
    async () => verifyOwnerAuthorization(grant, {
      publicKeys: {
        'ci-owner-key': ownerPair.publicKey.export({ format: 'pem', type: 'spki' })
      },
      requiredScopes: ['license:issue', 'manual-override', 'perpetual-license']
    }),
    (error) => error?.code === 'OWNER_AUTH_SCOPE_DENIED'
  );
});

test('Owner authorization rejects expired signed grants before Authority issuance', async () => {
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const grant = createOwnerGrant(ownerPair.privateKey, {
    issuedAt: new Date(Date.now() - 120_000).toISOString(),
    expiresAt: new Date(Date.now() - 60_000).toISOString()
  });

  await assert.rejects(
    async () => issueManualOverride({
      authority: new LicenseAuthority({
        store: createMemoryAuthorityStore(),
        keyProvider: createKeyProvider(crypto.generateKeyPairSync('ed25519').privateKey)
      }),
      ownerAuthorization: grant,
      ownerPublicKeys: {
        'ci-owner-key': ownerPair.publicKey.export({ format: 'pem', type: 'spki' })
      },
      customerId: 'expired-owner-test',
      repoUrl: 'https://github.com/example/customer-app',
      plan: 'enterprise-shield',
      perpetual: true
    }),
    (error) => error?.code === 'OWNER_AUTH_EXPIRED'
  );
});

test('Equivalent license signatures are deterministic at the envelope boundary', () => {
  const pair = crypto.generateKeyPairSync('ed25519');
  const envelope = {
    schema: 'witness-license.v1',
    kid: 'ci-authority-key',
    payload: {
      licenseId: 'lic-proof',
      customerId: 'customer-proof',
      plan: 'enterprise-shield',
      repoUrl: 'https://github.com/example/customer-app',
      issuedAt: '2026-10-04T20:00:00.000Z',
      notBefore: '2026-10-04T20:00:00.000Z',
      expiresAt: '9999-12-31T23:59:59.999Z',
      features: [...PLAN_FEATURES['enterprise-shield']],
      status: 'active'
    },
    signature: ''
  };

  const a = signEquivalentLicense(pair.privateKey, envelope);
  const b = signEquivalentLicense(pair.privateKey, envelope);

  assert.equal(a.signature, b.signature);
});
