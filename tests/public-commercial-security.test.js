import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  issueCheckoutRepositoryChallenge,
  inspectCheckoutRepositoryChallenge,
  verifyCheckoutRepositoryChallenge
} from '../services/billing/checkout-challenge.js';
import {
  normalizePublicRepository,
  normalizePublicAddOns,
  deriveCustomerId,
  deriveActivationId,
  assertAllowedBrowserRequest,
  buildFixedCheckoutRedirect
} from '../services/billing/public-checkout.js';
import {
  issueLicenseDownloadToken,
  verifyLicenseDownloadToken,
  tokenFingerprint
} from '../services/billing/license-download-token.js';
import {
  createLicenseFulfillmentService,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';

const SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';
const REPO = 'https://github.com/example/acme-app';
const NOW = new Date('2026-10-07T07:00:00.000Z');

function authorityFixture() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {
          kid: 'public-security-test-key',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock: () => NOW,
    leaseTtlSeconds: 600
  });
  return authority;
}

test('checkout repository challenge binds repo, nonce and exact verification content', async () => {
  const challenge = issueCheckoutRepositoryChallenge({repoUrl: 'https://github.com/Example/Acme-App', secret: SECRET, now: NOW});
  assert.equal(challenge.repoUrl, REPO);
  const inspected = inspectCheckoutRepositoryChallenge(challenge.token, {secret: SECRET, now: NOW});
  assert.equal(inspected.repoUrl, REPO);
  assert.match(inspected.filePath, /^\.witness-checkout-[a-f0-9]{32}\.txt$/);

  let capturedUrl = null;
  const binding = await verifyCheckoutRepositoryChallenge({
    token: challenge.token,
    secret: SECRET,
    now: NOW,
    fetchImpl: async (url) => {
      capturedUrl = url;
      return new Response(challenge.fileContent, {status: 200});
    }
  });
  assert.equal(binding.status, 'verified');
  assert.equal(binding.repoUrl, REPO);
  assert.equal(capturedUrl, 'https://api.github.com/repos/example/acme-app/contents/' + challenge.filePath);
});

test('checkout repository challenge rejects content mismatch, redirect and expired token', async () => {
  const challenge = issueCheckoutRepositoryChallenge({repoUrl: REPO, secret: SECRET, now: NOW});

  await assert.rejects(
    verifyCheckoutRepositoryChallenge({
      token: challenge.token,
      secret: SECRET,
      now: NOW,
      fetchImpl: async () => new Response('wrong', {status: 200})
    }),
    error => error.code === 'CHECKOUT_CHALLENGE_CONTENT_MISMATCH'
  );

  await assert.rejects(
    verifyCheckoutRepositoryChallenge({
      token: challenge.token,
      secret: SECRET,
      now: NOW,
      fetchImpl: async () => new Response('', {status: 302, headers: {Location: 'https://evil.example/'}})
    }),
    error => error.code === 'CHECKOUT_CHALLENGE_PROVIDER_REDIRECT'
  );

  assert.throws(
    () => inspectCheckoutRepositoryChallenge(challenge.token, {
      secret: SECRET,
      now: new Date('2026-10-07T07:16:00.000Z')
    }),
    error => error.code === 'CHECKOUT_CHALLENGE_EXPIRED'
  );
});

test('public checkout identity is opaque and idempotency-key scoped', () => {
  const customerA = deriveCustomerId({secret: SECRET, customerEmail: 'Customer@example.com', repoUrl: REPO});
  const customerB = deriveCustomerId({secret: SECRET, customerEmail: 'customer@example.com', repoUrl: 'https://github.com/example/acme-other'});
  const activationA = deriveActivationId({
    secret: SECRET,
    idempotencyKey: 'idem-001',
    customerEmail: 'customer@example.com',
    repoUrl: REPO,
    plan: 'pro',
    addOnIds: []
  });
  const activationB = deriveActivationId({
    secret: SECRET,
    idempotencyKey: 'idem-002',
    customerEmail: 'customer@example.com',
    repoUrl: REPO,
    plan: 'pro',
    addOnIds: []
  });
  assert.match(customerA, /^cus_[a-f0-9]{48}$/);
  assert.match(activationA, /^act_[a-f0-9]{48}$/);
  assert.notEqual(customerA, customerB);
  assert.notEqual(activationA, activationB);
  assert.equal(normalizePublicRepository('git@github.com:EXAMPLE/ACME-APP.git'), REPO);
  assert.deepEqual(normalizePublicAddOns(['protection-engine'], 'enterprise-shield'), ['protection-engine']);
});

test('public checkout rejects hostile browser origin and never accepts arbitrary redirect', () => {
  assert.throws(
    () => assertAllowedBrowserRequest({headers: {origin: 'https://evil.example'}}, 'https://witness-engine.com'),
    error => error.code === 'PUBLIC_CHECKOUT_ORIGIN_DENIED'
  );
  assert.throws(
    () => assertAllowedBrowserRequest({headers: {'sec-fetch-site': 'cross-site'}}, 'https://witness-engine.com'),
    error => error.code === 'PUBLIC_CHECKOUT_ORIGIN_DENIED'
  );
  assert.equal(buildFixedCheckoutRedirect('https://witness-engine.com/'), 'https://witness-engine.com/checkout/complete');
  assert.throws(
    () => buildFixedCheckoutRedirect('http://witness-engine.com'),
    error => error.code === 'PUBLIC_CHECKOUT_SITE_URL_INVALID'
  );
});

test('license download token is signed, time-limited and repository-bound', () => {
  const token = issueLicenseDownloadToken({
    secret: SECRET,
    activationId: 'act_001',
    licenseId: 'lic_001',
    customerId: 'cus_001',
    repoUrl: REPO,
    now: NOW,
    ttlMs: 24 * 60 * 60 * 1000
  });
  const claims = verifyLicenseDownloadToken(token, {secret: SECRET, now: NOW});
  assert.equal(claims.activationId, 'act_001');
  assert.equal(claims.repoUrl, REPO);
  assert.match(tokenFingerprint(token), /^[a-f0-9]{16}$/);

  const tampered = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
  assert.throws(
    () => verifyLicenseDownloadToken(tampered, {secret: SECRET, now: NOW}),
    error => error.code === 'LICENSE_DOWNLOAD_TOKEN_INVALID'
  );

  assert.throws(
    () => verifyLicenseDownloadToken(token, {secret: SECRET, now: new Date('2026-10-08T08:00:01.000Z')}),
    error => error.code === 'LICENSE_DOWNLOAD_TOKEN_EXPIRED'
  );
});

test('checkout creation claim prevents a second provider call on durable replay', async () => {
  const authority = authorityFixture();
  const fulfillmentService = createLicenseFulfillmentService({
    authority,
    store: createMemoryLicenseFulfillmentStore(),
    clock: () => NOW,
    variantResolver: async () => '101'
  });

  const activation = await fulfillmentService.prepareActivation({
    activationId: 'public-checkout-001',
    customerId: 'cus_test',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPO,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPO,
      method: 'test',
      proofId: 'proof',
      verifiedAt: NOW.toISOString()
    }
  });

  const claim = await fulfillmentService.beginCheckoutCreation({activationId: activation.activation.activationId, claimId: 'claim-a'});
  assert.equal(claim.status, 'claimed');
  await assert.rejects(
    fulfillmentService.beginCheckoutCreation({activationId: activation.activation.activationId, claimId: 'claim-b'}),
    error => error.code === 'FULFILLMENT_CHECKOUT_IN_FLIGHT'
  );

  const recorded = await fulfillmentService.recordCheckout({
    activationId: activation.activation.activationId,
    claimId: 'claim-a',
    checkout: {status:'created', checkoutId:'chk-001', checkoutUrl:'https://store.lemonsqueezy.com/checkout/custom/001'}
  });
  assert.equal(recorded.status, 'processed');

  const duplicate = await fulfillmentService.beginCheckoutCreation({
    activationId: activation.activation.activationId,
    claimId: 'claim-c'
  });
  assert.equal(duplicate.status, 'duplicate');
  assert.equal(duplicate.checkout.checkoutId, 'chk-001');
});
