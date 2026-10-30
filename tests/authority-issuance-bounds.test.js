import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { createMemoryAuthorityStore, LicenseAuthority } from '../services/license-authority/core.js';
import { issueManualOverride, MANUAL_OVERRIDE_MAX_TERM_DAYS } from '../services/license-authority/manual-override.js';
import { OWNER_AUTH_SCHEMA, createOwnerAuthorizationSigningBytes } from '../src/owner-authorization.js';
import { COMMERCIAL_ADDONS } from '../src/commercial-config.js';

// HD-06: only a perpetual-scoped owner grant may issue an open-ended license.
// HD-07: signed add-on entitlements must come from add-ons bound to the Authority
// record at creation (paid activation or owner override), never from caller extensions.

const CLOCK = () => new Date('2026-10-01T12:00:00.000Z');
const REPO = 'https://github.com/example/bounds-app';

function keyProvider() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  return Object.freeze({
    async getSigner() {
      return Object.freeze({
        kid: 'authority-bounds-key',
        async sign(bytes) { return crypto.sign(null, bytes, privateKey).toString('base64url'); }
      });
    }
  });
}

function authority() {
  return new LicenseAuthority({ store: createMemoryAuthorityStore(), keyProvider: keyProvider(), clock: CLOCK });
}

function ownerSetup(scopes) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const envelope = {
    schema: OWNER_AUTH_SCHEMA,
    kid: 'owner-bounds-key',
    payload: {
      grantId: 'owner_grant_' + crypto.randomUUID(),
      subject: 'owner:test',
      audience: 'witness-authority',
      issuedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      scopes,
      nonce: 'nonce-' + crypto.randomUUID()
    },
    signature: ''
  };
  envelope.signature = crypto.sign(null, createOwnerAuthorizationSigningBytes(envelope), privateKey).toString('base64url');
  return { grant: envelope, ownerPublicKeys: { 'owner-bounds-key': publicKey.export({ format: 'pem', type: 'spki' }) } };
}

function protectionEntry(overrides = {}) {
  const contract = COMMERCIAL_ADDONS['protection-engine'];
  return { id: 'protection-engine', features: [...contract.features], billingType: contract.billingType, ...overrides };
}

const withAddOn = (entry = protectionEntry()) => ({ commercial: { addOns: [entry] } });

test('manual override without perpetual scope cannot issue a far-future expiry', async () => {
  const { grant, ownerPublicKeys } = ownerSetup(['license:issue', 'manual-override']);
  await assert.rejects(
    issueManualOverride({
      authority: authority(), ownerAuthorization: grant, ownerPublicKeys,
      customerId: 'customer_hd06', repoUrl: REPO, plan: 'enterprise-shield', expiresAt: '9999-12-31T23:59:59.000Z'
    }),
    error => error.code === 'MANUAL_OVERRIDE_TERM_TOO_LONG' && error.details?.maxTermDays === MANUAL_OVERRIDE_MAX_TERM_DAYS
  );
});

test('manual override expiry is bounded to the max term and malformed relative expiries fail cleanly', async () => {
  const cases = [
    ['2027-10-03T12:00:00.000Z', 'MANUAL_OVERRIDE_TERM_TOO_LONG'],
    ['+99999999d', 'MANUAL_OVERRIDE_EXPIRY_INVALID'],
    ['next year', 'MANUAL_OVERRIDE_EXPIRY_INVALID']
  ];
  for (const [expiresAt, code] of cases) {
    const { grant, ownerPublicKeys } = ownerSetup(['license:issue', 'manual-override']);
    await assert.rejects(
      issueManualOverride({ authority: authority(), ownerAuthorization: grant, ownerPublicKeys, customerId: 'customer_hd06b', repoUrl: REPO, plan: 'pro', expiresAt }),
      error => error.code === code,
      expiresAt
    );
  }

  const { grant, ownerPublicKeys } = ownerSetup(['license:issue', 'manual-override']);
  const inside = await issueManualOverride({
    authority: authority(), ownerAuthorization: grant, ownerPublicKeys,
    customerId: 'customer_hd06c', repoUrl: REPO, plan: 'pro', expiresAt: '2027-09-30T12:00:00.000Z'
  });
  assert.equal(inside.expiresAt, '2027-09-30T12:00:00.000Z');
});

test('perpetual issuance with the perpetual scope is unaffected by the term cap', async () => {
  const { grant, ownerPublicKeys } = ownerSetup(['license:issue', 'manual-override', 'perpetual-license']);
  const result = await issueManualOverride({
    authority: authority(), ownerAuthorization: grant, ownerPublicKeys,
    customerId: 'customer_hd06d', repoUrl: REPO, plan: 'enterprise-shield', perpetual: true
  });
  assert.equal(result.license.payload.extensions.commercial.perpetual, true);
});

test('caller-supplied add-on extensions are refused unless the add-on is bound to the record', async () => {
  const unbound = authority();
  await assert.rejects(
    unbound.createAndIssueLicense({
      licenseId: 'lic_hd07_unbound', customerId: 'customer_hd07', plan: 'enterprise-shield', repoUrl: REPO,
      expiresAt: '2026-11-01T00:00:00.000Z', extensions: withAddOn()
    }),
    error => error.code === 'LICENSE_ADDON_NOT_BOUND'
  );
  assert.equal(await unbound.getLicense('lic_hd07_unbound'), null);

  const bound = await authority().createAndIssueLicense({
    licenseId: 'lic_hd07_bound', customerId: 'customer_hd07', plan: 'enterprise-shield', repoUrl: REPO,
    addOnIds: ['protection-engine'], expiresAt: '2026-11-01T00:00:00.000Z', extensions: withAddOn()
  });
  assert.equal(bound.payload.extensions.commercial.addOns[0].id, 'protection-engine');
});

test('bound add-ons must still match the catalog contract and plan', async () => {
  const tampered = [
    protectionEntry({ features: ['protection-engine'] }),
    protectionEntry({ billingType: 'recurring' }),
    { id: 'constructor', features: [], billingType: 'one-time' }
  ];
  for (const entry of tampered) {
    await assert.rejects(
      authority().createAndIssueLicense({
        licenseId: 'lic_hd07_tampered', customerId: 'customer_hd07', plan: 'enterprise-shield', repoUrl: REPO,
        addOnIds: ['protection-engine'], expiresAt: '2026-11-01T00:00:00.000Z', extensions: withAddOn(entry)
      }),
      error => ['LICENSE_ADDON_CONTRACT_MISMATCH', 'LICENSE_ADDON_EXTENSION_INVALID'].includes(error.code),
      JSON.stringify(entry)
    );
  }
  await assert.rejects(
    authority().createLicense({ licenseId: 'lic_hd07_pro', customerId: 'customer_hd07', plan: 'pro', repoUrl: REPO, addOnIds: ['protection-engine'] }),
    error => error.code === 'LICENSE_ADDON_PLAN_INVALID'
  );
  await assert.rejects(
    authority().createLicense({ licenseId: 'lic_hd07_proto', customerId: 'customer_hd07', plan: 'enterprise-shield', repoUrl: REPO, addOnIds: ['constructor'] }),
    error => error.code === 'LICENSE_ADDON_INVALID'
  );
});

test('issueLicense and lease-anchored issuance enforce the record binding too', async () => {
  const plain = authority();
  await plain.createLicense({ licenseId: 'lic_hd07_issue', customerId: 'customer_hd07', plan: 'enterprise-shield', repoUrl: REPO });
  await plain.applyEvent('lic_hd07_issue', 'activate');
  await assert.rejects(
    plain.issueLicense('lic_hd07_issue', { expiresAt: '2026-11-01T00:00:00.000Z', extensions: withAddOn() }),
    error => error.code === 'LICENSE_ADDON_NOT_BOUND'
  );

  for (const addOnIds of [[], ['protection-engine']]) {
    const auth = authority();
    const licenseId = 'lic_hd07_lease_' + addOnIds.length;
    await auth.createLicense({ licenseId, customerId: 'customer_hd07', plan: 'enterprise-shield', repoUrl: REPO, addOnIds });
    const { lease } = await auth.applyEventAndIssueLease(licenseId, 'activate', { operationKey: 'op:' + licenseId });
    const issue = auth.issueLicenseForLease(licenseId, lease, { expiresAt: '2026-11-01T00:00:00.000Z', extensions: withAddOn() });
    if (addOnIds.length) {
      assert.equal((await issue).payload.extensions.commercial.addOns[0].id, 'protection-engine');
    } else {
      await assert.rejects(issue, error => error.code === 'LICENSE_ADDON_NOT_BOUND');
    }
  }
});

test('a relative manual override expiry counts from the Authority clock, not the wall clock', async () => {
  const { grant, ownerPublicKeys } = ownerSetup(['license:issue', 'manual-override']);
  const result = await issueManualOverride({
    authority: authority(), ownerAuthorization: grant, ownerPublicKeys,
    customerId: 'customer_relative_expiry', repoUrl: REPO, plan: 'pro', expiresAt: '+30d'
  });
  assert.equal(result.license.payload.issuedAt, '2026-10-01T12:00:00.000Z');
  assert.equal(result.expiresAt, '2026-10-31T12:00:00.000Z');
});
