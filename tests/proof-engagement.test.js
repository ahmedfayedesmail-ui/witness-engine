import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPLICATION_CARD_SCHEMA,
  PROOF_ENGAGEMENT_SCHEMA,
  buildApplicationCard,
  buildProofEngagement,
  verifyApplicationCard,
  verifyProofEngagement
} from '../src/proof-engagement.js';

function cardInput() {
  return {
    applicationId: 'app-001',
    name: 'Acme Staging',
    domain: 'ecommerce',
    framework: 'Next-style',
    frontendArchitecture: 'SSR + client hydration',
    backendArchitecture: 'API-backed',
    repositoryShape: 'single-repository',
    authenticationModel: 'manual-auth Playwright session',
    personas: ['guest', 'customer', 'admin'],
    criticalWorkflows: [
      {id: 'checkout', name: 'Checkout', risk: 'high'}
    ],
    environment: {
      type: 'staging',
      baseUrl: 'https://staging.example.test'
    },
    authorization: {
      mode: 'customer-authorized',
      authorizedBy: 'customer-security@acme.example',
      scopeReference: 'AUTH-ACME-001'
    },
    allowedTestScope: {
      observations: ['navigation', 'read-only-api', 'state-transitions'],
      notes: 'No destructive actions.'
    },
    forbiddenActions: ['purchase', 'refund', 'delete', 'publish'],
    expectedCapabilities: ['full-scan', 'business-truth', 'replay'],
    knownLimitations: ['captcha must be completed manually']
  };
}

test('application card requires explicit authorization and critical workflow', () => {
  const card = buildApplicationCard(cardInput());
  assert.equal(card.schema, APPLICATION_CARD_SCHEMA);
  assert.equal(card.version, 1);
  assert.equal(verifyApplicationCard(card), true);

  assert.throws(() => buildApplicationCard({
    ...cardInput(),
    authorization: {...cardInput().authorization, mode: 'random-public-target'}
  }), /authorization.mode/);

  assert.throws(() => buildApplicationCard({
    ...cardInput(),
    criticalWorkflows: []
  }), /criticalWorkflows/);
});

test('application card fingerprint detects mutation', () => {
  const card = buildApplicationCard(cardInput());
  assert.equal(verifyApplicationCard(card), true);
  const mutated = {...card, framework: 'Changed'};
  assert.equal(verifyApplicationCard(mutated), false);
});

test('proof engagement binds to an application fingerprint and critical workflow', () => {
  const card = buildApplicationCard(cardInput());
  const engagement = buildProofEngagement({
    engagementId: 'pov-001',
    applicationCard: card,
    criticalWorkflowId: 'checkout',
    objective: 'Determine whether WITNESS can reproduce the checkout regression.',
    baseline: {
      investigationMinutes: 180,
      engineersInvolved: 2,
      reproducible: false,
      evidenceReference: './baseline/checkout.md'
    },
    witnessRuns: [
      {
        runId: 'run-001',
        repositoryHead: 'abc123',
        bundleReference: './runs/run-001',
        resultStatus: 'FINDINGS_PRESENT'
      },
      {
        runId: 'run-002',
        repositoryHead: 'abc123',
        bundleReference: './runs/run-002',
        resultStatus: 'FINDINGS_PRESENT',
        repeatOfRunId: 'run-001'
      }
    ],
    outcome: {
      status: 'PENDING',
      customerConfirmed: false,
      evidenceReferences: ['./runs/run-001/result.json']
    },
    commercial: {
      plan: 'pro',
      priceUsd: 499,
      decision: 'PENDING'
    }
  });

  assert.equal(engagement.schema, PROOF_ENGAGEMENT_SCHEMA);
  assert.equal(engagement.applicationFingerprint, card.fingerprint);
  assert.equal(verifyProofEngagement(engagement), true);

  assert.throws(() => buildProofEngagement({
    engagementId: 'pov-bad',
    applicationCard: card,
    criticalWorkflowId: 'missing',
    objective: 'x',
    baseline: {}
  }), /criticalWorkflowId/);
});

test('customer value status stays separate from WITNESS run status', () => {
  const card = buildApplicationCard(cardInput());
  const engagement = buildProofEngagement({
    engagementId: 'pov-separation',
    applicationCard: card,
    criticalWorkflowId: 'checkout',
    objective: 'Measure investigation improvement.',
    baseline: {investigationMinutes: 120},
    witnessRuns: [{runId: 'run-xyz', resultStatus: 'FINDINGS_PRESENT'}],
    outcome: {
      status: 'NO_VALUE',
      customerConfirmed: true,
      evidenceReferences: ['./customer/outcome.md']
    },
    commercial: {
      plan: 'pro',
      priceUsd: 499,
      decision: 'NO_VALUE'
    }
  });

  assert.equal(engagement.witnessRuns[0].resultStatus, 'FINDINGS_PRESENT');
  assert.equal(engagement.outcome.status, 'NO_VALUE');
  assert.equal(engagement.commercial.decision, 'NO_VALUE');
  assert.equal(verifyProofEngagement(engagement), true);
});
