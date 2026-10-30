import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  createLicenseFulfillmentService,
  createMemoryLicenseDeliverySink,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {assertCommercialPlanEntitlements, assertCommercialPolicy} from '../src/entitlements.js';
import {COMMERCIAL_PLANS} from '../src/commercial-config.js';
import {verifyLicense} from '../src/license.js';

const NOW = new Date('2026-10-04T10:00:00.000Z');
const REPOSITORY = 'https://github.com/example/acme-app';
const OUTPUT = process.env.WITNESS_COMMERCIAL_GATE_OUTPUT || path.resolve('runs/commercial-e2e-gate.json');

function clock() {
  return new Date(NOW);
}

function binding(repoUrl = REPOSITORY) {
  return {
    schema: 'witness-repository-binding.v1',
    status: 'verified',
    repoUrl,
    method: 'test-proof',
    proofId: 'commercial-gate-proof-001',
    verifiedAt: '2026-10-04T09:59:00.000Z'
  };
}

function payment(overrides = {}) {
  const plan = overrides.plan || 'pro';
  const defaults = {
    authenticated: true,
    provider: 'lemon-squeezy',
    eventId: plan === 'pro' ? 'evt_pro_initial_001' : 'evt_enterprise_initial_001',
    eventHash: plan === 'pro' ? 'a'.repeat(64) : 'b'.repeat(64),
    billingReason: 'initial',
    status: 'paid',
    plan,
    customerId: plan === 'pro' ? 'customer_pro_001' : 'customer_enterprise_001',
    repository: REPOSITORY,
    currency: 'USD',
    amountMinor: Math.round(COMMERCIAL_PLANS[plan].priceUsd * 100),
    variantId: plan === 'pro' ? '101' : '202',
    subscriptionId: plan === 'pro' ? 'sub_pro_001' : 'sub_enterprise_001',
    entitlementExpiresAt: '2026-11-04T10:00:00.000Z'
  };
  return {...defaults, ...overrides};
}

function createFixture(deliveryProvider = null) {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');

  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner({purpose}) {
        assert.equal(purpose, 'license-lease');
        return {
          kid: 'commercial-e2e-20261004',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock,
    leaseTtlSeconds: 600
  });

  const store = createMemoryLicenseFulfillmentStore();
  const service = createLicenseFulfillmentService({
    authority,
    store,
    deliveryProvider,
    variantResolver: async ({provider, plan}) => {
      assert.equal(provider, 'lemon-squeezy');
      return plan === 'pro' ? '101' : '202';
    },
    clock,
    // Enterprise Shield is not on sale (commercial-config availability); this gate still exercises its frozen path.
    allowUnavailableOffers: true
  });

  return {authority, service, publicKey, store};
}

async function writeEvidence(evidence) {
  await fs.mkdir(path.dirname(OUTPUT), {recursive: true});
  await fs.writeFile(OUTPUT, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
}

test('commercial E2E gate proves paid activation through signed entitlement and recovery boundaries', async () => {
  const sink = createMemoryLicenseDeliverySink();
  const {authority, service, publicKey} = createFixture(sink);

  const evidence = {
    schema: 'witness-commercial-e2e-gate.v1',
    generatedAt: NOW.toISOString(),
    repository: REPOSITORY,
    provider: 'lemon-squeezy-fixture',
    controls: {
      signedLicense: true,
      repositoryBinding: true,
      providerAuthentication: true,
      idempotency: true,
      localVerification: true,
      entitlementEnforcement: true,
      deliveryIdempotency: true,
      renewal: true,
      tamperRejection: true
    },
    assertions: []
  };

  const activation = await service.prepareActivation({
    activationId: 'commercial_gate_pro_001',
    customerId: 'customer_pro_001',
    customerEmail: 'pro@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: binding()
  });
  assert.equal(activation.status, 'prepared');
  evidence.assertions.push({
    name: 'activation_prepared',
    status: 'pass',
    licenseId: activation.activation.licenseId
  });

  const duplicateActivation = await service.prepareActivation({
    activationId: 'commercial_gate_pro_001',
    customerId: 'customer_pro_001',
    customerEmail: 'pro@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: binding()
  });
  assert.equal(duplicateActivation.status, 'duplicate');
  evidence.assertions.push({name: 'activation_replay_is_deterministic', status: 'pass'});

  const beforeUnauthenticated = await authority.getLicense('lic_commercial_gate_pro_001');
  await assert.rejects(
    service.fulfillPayment({
      activationId: 'commercial_gate_pro_001',
      payment: payment({authenticated: false})
    }),
    error => error.code === 'FULFILLMENT_PAYMENT_UNAUTHENTICATED'
  );
  assert.deepEqual(await authority.getLicense('lic_commercial_gate_pro_001'), beforeUnauthenticated);
  evidence.assertions.push({name: 'unauthenticated_payment_fails_closed', status: 'pass'});

  const paid = await service.fulfillPayment({
    activationId: 'commercial_gate_pro_001',
    payment: payment()
  });
  assert.equal(paid.status, 'processed');
  assert.equal(paid.license.schema, 'witness-license.v1');

  const verified = verifyLicense(paid.license, {
    publicKeys: {'commercial-e2e-20261004': publicKey},
    repoUrl: REPOSITORY,
    requiredFeatures: ['full-scan'],
    expectedPlan: 'pro',
    now: NOW
  });
  assert.equal(verified.valid, true);
  assertCommercialPlanEntitlements(verified);
  assertCommercialPolicy(verified, {operation: 'scan', repositoryVisibility: 'private'});

  assert.throws(
    () => assertCommercialPolicy(verified, {operation: 'collision', repositoryVisibility: 'private'}),
    error => error.code === 'LICENSE_FEATURE_NOT_ENTITLED'
  );
  assert.throws(
    () => assertCommercialPolicy(verified, {operation: 'dashboard', repositoryVisibility: 'private'}),
    error => error.code === 'LICENSE_FEATURE_NOT_ENTITLED'
  );

  evidence.assertions.push({
    name: 'paid_event_produces_locally_verifiable_pro_license',
    status: 'pass',
    licenseId: verified.licenseId,
    plan: verified.plan,
    expiresAt: verified.expiresAt
  });
  evidence.assertions.push({
    name: 'pro_entitlement_boundary_rejects_enterprise_operations',
    status: 'pass'
  });

  const replay = await service.fulfillPayment({
    activationId: 'commercial_gate_pro_001',
    payment: payment()
  });
  assert.equal(replay.status, 'duplicate');
  assert.equal((await authority.getLicense('lic_commercial_gate_pro_001')).leaseGeneration, 1);
  evidence.assertions.push({name: 'duplicate_payment_does_not_issue_second_lease', status: 'pass'});

  const delivered = await service.deliverLicense({activationId: 'commercial_gate_pro_001'});
  const deliveredReplay = await service.deliverLicense({activationId: 'commercial_gate_pro_001'});
  assert.equal(delivered.status, 'processed');
  assert.equal(deliveredReplay.status, 'duplicate');
  assert.equal((await sink.list()).length, 1);
  evidence.assertions.push({name: 'license_delivery_is_idempotent', status: 'pass'});

  const renewed = await service.fulfillPayment({
    activationId: 'commercial_gate_pro_001',
    payment: payment({
      eventId: 'evt_pro_renewal_002',
      eventHash: 'c'.repeat(64),
      billingReason: 'renewal',
      entitlementExpiresAt: '2026-12-04T10:00:00.000Z'
    })
  });
  assert.equal(renewed.status, 'processed');

  const renewedVerified = verifyLicense(renewed.license, {
    publicKeys: {'commercial-e2e-20261004': publicKey},
    repoUrl: REPOSITORY,
    requiredFeatures: ['full-scan'],
    expectedPlan: 'pro',
    now: NOW
  });
  assert.equal(renewedVerified.valid, true);
  assert.equal(renewedVerified.expiresAt, '2026-12-04T10:00:00.000Z');
  evidence.assertions.push({
    name: 'renewal_extends_entitlement_and_reissues_signed_license',
    status: 'pass',
    expiresAt: renewedVerified.expiresAt
  });

  const tampered = JSON.parse(JSON.stringify(renewed.license));
  tampered.payload.plan = 'enterprise-shield';
  assert.throws(
    () => verifyLicense(tampered, {
      publicKeys: {'commercial-e2e-20261004': publicKey},
      repoUrl: REPOSITORY,
      now: NOW
    }),
    error => error.code === 'LICENSE_SIGNATURE_INVALID'
  );
  evidence.assertions.push({name: 'tampered_license_is_rejected_by_signature', status: 'pass'});

  const enterprise = createFixture();
  const enterprisePrepared = await enterprise.service.prepareActivation({
    activationId: 'commercial_gate_enterprise_001',
    customerId: 'customer_enterprise_001',
    customerEmail: 'enterprise@example.com',
    plan: 'enterprise-shield',
    repoUrl: REPOSITORY,
    repositoryBinding: binding()
  });
  assert.equal(enterprisePrepared.status, 'prepared');

  const enterprisePaid = await enterprise.service.fulfillPayment({
    activationId: 'commercial_gate_enterprise_001',
    payment: payment({plan: 'enterprise-shield'})
  });

  const enterpriseVerified = verifyLicense(enterprisePaid.license, {
    publicKeys: {'commercial-e2e-20261004': enterprise.publicKey},
    repoUrl: REPOSITORY,
    requiredFeatures: ['full-scan', 'multi-persona-collision', 'evidence-dashboard', 'cross-origin-observation', 'strict-release-gate'],
    expectedPlan: 'enterprise-shield',
    now: NOW
  });
  assert.equal(enterpriseVerified.valid, true);
  assertCommercialPlanEntitlements(enterpriseVerified);
  assertCommercialPolicy(enterpriseVerified, {operation: 'collision', repositoryVisibility: 'private'});
  assertCommercialPolicy(enterpriseVerified, {operation: 'dashboard', repositoryVisibility: 'private'});

  evidence.assertions.push({
    name: 'enterprise_shield_grants_exact_commercial_entitlements',
    status: 'pass',
    featureCount: enterpriseVerified.features.length
  });

  const beforeWrongVariant = await enterprise.authority.getLicense('lic_commercial_gate_enterprise_001');
  await assert.rejects(
    enterprise.service.fulfillPayment({
      activationId: 'commercial_gate_enterprise_001',
      payment: payment({
        plan: 'enterprise-shield',
        eventId: 'evt_enterprise_wrong_variant_003',
        eventHash: 'd'.repeat(64),
        variantId: '999'
      })
    }),
    error => error.code === 'FULFILLMENT_PAYMENT_VARIANT_MISMATCH'
  );
  assert.deepEqual(
    await enterprise.authority.getLicense('lic_commercial_gate_enterprise_001'),
    beforeWrongVariant
  );
  evidence.assertions.push({name: 'wrong_provider_variant_fails_before_authority_mutation', status: 'pass'});

  const record = await authority.getLicense('lic_commercial_gate_pro_001');
  assert.equal(record.state, 'active');
  assert.equal(record.leaseGeneration, 2);

  evidence.summary = {
    planPathsVerified: 2,
    paymentsProcessed: 3,
    duplicatePaymentsRejectedAsReplay: 1,
    localSignatureVerifications: 2,
    adversarialRejections: 3,
    deliveryOperations: 2,
    authorityFinalState: record.state,
    authorityLeaseGeneration: record.leaseGeneration,
    allAssertionsPassed: true
  };

  await writeEvidence(evidence);
});
