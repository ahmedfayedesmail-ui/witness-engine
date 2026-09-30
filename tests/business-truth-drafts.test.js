import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBusinessTruthDrafts, promoteBusinessTruthDraftsObject } from '../src/business-truth-drafts.js';

const repository = {
  schema: 'witness-repository.v1',
  git: { head: 'abc123', branch: 'main' },
  api: ['/api/orders/42', '/assets/app.js', '/api/profile/me'],
  routes: ['/checkout', '/account'],
  states: ['pending', 'paid', 'failed'],
  files: [
    { path: 'src/checkout.js', tags: ['commerce', 'network/backend'] },
    { path: 'src/profile.js', tags: ['auth', 'network/backend'] }
  ]
};

test('draft generation creates non-authoritative business-truth scaffolds from source evidence', () => {
  const out = generateBusinessTruthDrafts({
    repository,
    contracts: []
  });

  assert.equal(out.schema, 'witness-business-truth-drafts.v1');
  assert.equal(out.policy.authoritative, false);
  assert.equal(out.policy.reviewerRequired, true);
  assert.equal(out.policy.aiAdvisoryOnly, true);
  assert.equal(out.summary.drafts, 2);

  const orderDraft = out.drafts.find(draft => draft.candidate.api.path === '/api/orders/42');
  assert.ok(orderDraft);
  assert.equal(orderDraft.status, 'DRAFT');
  assert.equal(orderDraft.candidate.api.method, 'GET');
  assert.deepEqual(orderDraft.candidate.api.assertions, []);
  assert.equal(orderDraft.reviewer.status, 'pending');
  assert.equal(orderDraft.reviewer.approvedContract, null);
  assert.match(orderDraft.rationale, /Human review/);
});

test('runtime evidence increases draft confidence without inventing response assertions', () => {
  const out = generateBusinessTruthDrafts({
    repository,
    result: {
      schema: 'witness-scan.v5',
      runId: 'run-1',
      pages: [{
        url: 'https://app.test/checkout',
        persona: 'customer',
        transitions: [{
          action: { text: 'Pay now' },
          network: [{ url: 'https://app.test/api/orders/42', method: 'GET', status: 200, resourceType: 'fetch' }]
        }]
      }]
    }
  });

  const draft = out.drafts.find(item => item.candidate.api.path === '/api/orders/42');
  assert.equal(draft.confidence.level, 'medium');
  assert.equal(draft.sourceEvidence.runtime.exactMatches.length, 1);
  assert.equal(draft.sourceEvidence.runtime.exactMatches[0].status, 200);
  assert.equal(draft.candidate.state.assertions.length, 0);
  assert.equal(draft.advisory.generated, false);
});


test('runtime write-only endpoints are not misclassified as read-only truth sources', () => {
  const out = generateBusinessTruthDrafts({
    repository,
    result: {
      schema: 'witness-scan.v5',
      runId: 'run-post-only',
      pages: [{
        url: 'https://app.test/checkout',
        persona: 'customer',
        transitions: [{
          action: { text: 'Submit' },
          network: [{
            url: 'https://app.test/api/submit-order',
            method: 'POST',
            status: 200,
            resourceType: 'fetch'
          }]
        }]
      }]
    }
  });

  assert.equal(out.drafts.some(draft => draft.candidate.api.path === '/api/submit-order'), false);
});

test('promotion is a hard human gate', () => {
  const generated = generateBusinessTruthDrafts({ repository: {
    ...repository,
    api: ['/api/orders/42']
  }});

  assert.throws(
    () => promoteBusinessTruthDraftsObject(generated),
    /Human review required before promotion/
  );
});

test('reviewed draft promotes only a valid deterministic witness-business-truth.v1 contract', () => {
  const generated = generateBusinessTruthDrafts({ repository: {
    ...repository,
    api: ['/api/orders/42']
  }});
  const draft = generated.drafts[0];
  draft.reviewer = {
    status: 'approved',
    reviewer: 'human-review',
    reviewedAt: '2026-09-30T20:00:00.000Z',
    approvedContract: {
      schema: 'witness-business-truth.v1',
      checks: [{
        id: 'order-payment-truth',
        title: 'Order payment state agrees with UI claim',
        browser: { successPattern: 'Payment successful' },
        api: { method: 'GET', path: '/api/orders/42', expectStatus: 200 },
        state: { assertions: [{ path: 'payment_status', equals: 'paid' }] }
      }]
    }
  };

  const promoted = promoteBusinessTruthDraftsObject(generated, { ids: [draft.id] });
  assert.equal(promoted.schema, 'witness-business-truth.v1');
  assert.equal(promoted.checks.length, 1);
  assert.equal(promoted.checks[0].id, 'order-payment-truth');
  assert.equal(promoted.promotion.policy, 'human-approved deterministic contract');
});
