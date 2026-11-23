import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBusinessTruthDrafts, promoteBusinessTruthDraftsObject } from '../src/business-truth-drafts.js';
import { checkApplies, evaluateBusinessTruthObservation } from '../src/business-truth.js';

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

test('draft scaffold places the candidate page scope under when.pathPattern, where the runtime reads it', () => {
  const out = generateBusinessTruthDrafts({ repository: {
    ...repository,
    api: ['/api/order/42'],
    routes: ['/order/confirmation', '/order/history']
  }});
  const draft = out.drafts[0];
  const route = draft.sourceEvidence.repository.candidateRoutes[0];
  assert.ok(route);
  assert.equal(draft.candidate.when.pathPattern, route);
  assert.ok(draft.suggestedAssertion.requiredHumanInput.when);

  // A reviewer who keeps the scaffold shape gets a scoped check that can confirm a contradiction.
  const check = {
    id: 'order-truth',
    when: draft.candidate.when,
    browser: { successPattern: 'order confirmed' },
    api: { method: draft.candidate.api.method, path: draft.candidate.api.path, expectStatus: 200 },
    state: { assertions: [{ path: 'status', equals: 'confirmed' }] }
  };
  assert.equal(checkApplies(check, { page: { url: 'https://app.test' + route } }), true);
  assert.equal(checkApplies(check, { page: { url: 'https://app.test/account' } }), false);
  const out2 = evaluateBusinessTruthObservation(check, {
    browser: { url: 'https://app.test' + route, text: 'Order confirmed' },
    api: { url: 'https://app.test/api/order/42', status: 200, contentType: 'application/json', bodyHash: 'x', jsonValid: true, json: { status: 'pending' } }
  });
  assert.equal(out2.verdict, 'CONTRADICTION');
});

test('draft scaffold keeps the v1 candidate.browser scope fields for existing consumers', () => {
  const out = generateBusinessTruthDrafts({ repository: {
    ...repository,
    api: ['/api/order/42'],
    routes: ['/order/confirmation', '/order/history']
  }});
  assert.equal(out.schema, 'witness-business-truth-drafts.v1');
  const draft = out.drafts[0];
  const routes = draft.sourceEvidence.repository.candidateRoutes;
  assert.ok(routes.length >= 2);
  // v1 fields: unchanged names and values.
  assert.equal(draft.candidate.browser.pathPattern, routes[0]);
  assert.deepEqual(draft.candidate.browser.additionalPathPatterns, routes.slice(1));
  assert.equal(draft.candidate.browser.successPattern, null);
  assert.deepEqual(draft.candidate.browser.mustContain, []);
  assert.deepEqual(draft.candidate.browser.mustNotContain, []);
  // The runtime-compatible field always agrees with the v1 copy.
  assert.equal(draft.candidate.when.pathPattern, draft.candidate.browser.pathPattern);

  const empty = generateBusinessTruthDrafts({ repository: { ...repository, api: ['/api/order/42'], routes: [] } }).drafts[0];
  assert.equal(empty.candidate.when.pathPattern, null);
  assert.equal(empty.candidate.browser.pathPattern, null);
  assert.deepEqual(empty.candidate.browser.additionalPathPatterns, []);
});

test('a v1 draft written before candidate.when existed still promotes', () => {
  const generated = generateBusinessTruthDrafts({ repository: { ...repository, api: ['/api/orders/42'], routes: ['/orders/confirmation'] } });
  const draft = generated.drafts[0];
  assert.equal(draft.candidate.browser.pathPattern, '/orders/confirmation');
  delete draft.candidate.when;
  delete draft.suggestedAssertion.requiredHumanInput.when;
  draft.reviewer = {
    status: 'approved', reviewer: 'human-review', reviewedAt: '2026-10-28T12:00:00.000Z',
    approvedContract: { schema: 'witness-business-truth.v1', checks: [{ id: 'legacy', when: { pathPattern: draft.candidate.browser.pathPattern }, browser: { successPattern: 'Payment successful' }, api: { method: 'GET', path: '/api/orders/42', expectStatus: 200 } }] }
  };
  const promoted = promoteBusinessTruthDraftsObject(generated, { ids: [draft.id] });
  assert.equal(promoted.checks[0].id, 'legacy');
  assert.deepEqual(promoted.promotion.warnings, []);
});

test('promotion reports a scope warning for approved checks without when.pathPattern', () => {
  const approve = (checks) => {
    const generated = generateBusinessTruthDrafts({ repository: { ...repository, api: ['/api/orders/42'] } });
    const draft = generated.drafts[0];
    draft.reviewer = { status: 'approved', reviewer: 'human-review', reviewedAt: '2026-10-28T12:00:00.000Z', approvedContract: { schema: 'witness-business-truth.v1', checks } };
    return promoteBusinessTruthDraftsObject(generated, { ids: [draft.id] });
  };
  const base = { id: 'order-payment-truth', browser: { successPattern: 'Payment successful' }, api: { method: 'GET', path: '/api/orders/42', expectStatus: 200 }, state: { assertions: [{ path: 'payment_status', equals: 'paid' }] } };

  const unscoped = approve([base]);
  assert.equal(unscoped.promotion.warnings.length, 1);
  assert.equal(unscoped.promotion.warnings[0].code, 'BUSINESS-TRUTH-SCOPE-UNBOUNDED');
  assert.equal(unscoped.promotion.warnings[0].checkId, 'order-payment-truth');
  assert.match(unscoped.promotion.warnings[0].message, /when\.pathPattern/);

  assert.deepEqual(approve([{ ...base, when: { pathPattern: '/checkout' } }]).promotion.warnings, []);
});
