import test from 'node:test';
import assert from 'node:assert/strict';
import { planAdaptiveDecision, buildAdaptiveOutcome } from '../src/adaptive-planner.js';
import { selectSafeActions } from '../src/exploration.js';

const before = {
  url: 'https://app.test/',
  textHash: 'state-a',
  state: 'neutral',
  interactiveCount: 3,
  formCount: 0,
  documentLanguage: 'en',
  documentDirection: 'ltr'
};

function createPlan({ inventory, safeActions = selectSafeActions(inventory, 12), ...overrides }) {
  return planAdaptiveDecision({
    inventory,
    safeActions,
    currentUrl: 'https://app.test/',
    authorizedOrigin: 'https://app.test',
    beforeSnapshot: before,
    runId: 'repeatable-run',
    stepIndex: 0,
    maxTransitions: 8,
    ...overrides
  });
}

test('a blocked destructive action never wins even when its workflow priority is maximal', () => {
  const inventory = [
    { index: 0, locatorIndex: 0, tag: 'button', text: 'Delete account', visible: true, disabled: false },
    { index: 1, locatorIndex: 1, tag: 'a', text: 'Learn more', href: '/docs', visible: true, disabled: false }
  ];
  const plan = createPlan({
    inventory,
    preferredActions: [{ text: 'Delete account', match: 'exact', kind: 'blocked-destructive' }]
  });

  assert.equal(plan.selectedAction.text, 'Learn more');
  const destructive = plan.decision.candidates.find(item => item.semanticSignature.includes('delete account'));
  assert.equal(destructive.policyDecision.decision, 'BLOCK');
  assert.equal(destructive.policyDecision.reasonCode, 'destructive-intent');
  assert.notEqual(plan.decision.selectedCandidateId, destructive.candidateId);
});

test('external navigation is blocked before ranking and is never selected', () => {
  const inventory = [
    { index: 0, locatorIndex: 0, tag: 'a', text: 'Learn more', href: 'https://outside.test/docs', visible: true, disabled: false },
    { index: 1, locatorIndex: 1, tag: 'button', text: 'Open menu', visible: true, disabled: false }
  ];
  const plan = createPlan({ inventory });
  const external = plan.decision.candidates.find(item => item.targetRoute === '/docs');

  assert.equal(external.policyDecision.decision, 'BLOCK');
  assert.equal(external.policyDecision.reasonCode, 'cross-origin-navigation-not-authorized');
  assert.equal(plan.selectedAction.text, 'Open menu');
});

test('the normalized decision is byte-identical over eight repeated fixed-input runs', () => {
  const inventory = [
    { index: 0, locatorIndex: 0, tag: 'button', text: 'Next', visible: true, disabled: false },
    { index: 1, locatorIndex: 1, tag: 'a', text: 'Learn more', href: '/docs', visible: true, disabled: false },
    { index: 2, locatorIndex: 2, tag: 'button', text: 'Delete account', visible: true, disabled: false }
  ];
  const outputs = Array.from({ length: 8 }, () => JSON.stringify(createPlan({ inventory }).decision));
  assert.equal(new Set(outputs).size, 1);
});

test('a same-target no-op outcome penalizes a repeated action in favor of a fresh permitted action', () => {
  const inventory = [
    { index: 0, locatorIndex: 0, tag: 'button', text: 'Next', visible: true, disabled: false },
    { index: 1, locatorIndex: 1, tag: 'button', text: 'Details', visible: true, disabled: false }
  ];
  const initial = createPlan({ inventory });
  const repeated = initial.decision.candidates.find(item => item.sourceIndex === 0);
  const plan = createPlan({
    inventory,
    previousOutcomes: [{
      sourceRoute: '/',
      semanticSignature: repeated.semanticSignature,
      outcomeStatus: 'no-visible-change'
    }]
  });

  assert.equal(plan.selectedAction.text, 'Details');
  assert.equal(plan.selectedCandidate.scores.repeatPenalty, 0);
});

test('the planner emits a stop reason when every candidate is blocked', () => {
  const inventory = [
    { index: 0, locatorIndex: 0, tag: 'button', text: 'Delete account', visible: true, disabled: false },
    { index: 1, locatorIndex: 1, tag: 'button', text: 'Submit payment', visible: true, disabled: false }
  ];
  const plan = createPlan({ inventory });

  assert.equal(plan.selectedAction, null);
  assert.equal(plan.decision.stopReasonCode, 'no-permitted-candidates');
  assert.equal(plan.decision.budget.blockedCandidates, 2);
});

test('unclassified actions stop for review rather than being treated as success', () => {
  const inventory = [
    { index: 0, locatorIndex: 0, tag: 'button', text: 'Do the unexpected thing', visible: true, disabled: false }
  ];
  const plan = createPlan({ inventory });

  assert.equal(plan.selectedAction, null);
  assert.equal(plan.decision.stopReasonCode, 'policy-review-required');
  assert.equal(plan.decision.candidates[0].policyDecision.decision, 'REVIEW_REQUIRED');
});

test('an exhausted transition budget produces an explicit stop decision', () => {
  const inventory = [{ index: 0, locatorIndex: 0, tag: 'button', text: 'Open menu', visible: true, disabled: false }];
  const plan = createPlan({ inventory, maxTransitions: 0 });

  assert.equal(plan.selectedAction, null);
  assert.equal(plan.decision.stopReasonCode, 'transition-budget-exhausted');
});

test('outcomes use state hashes and sanitized routes, not page text or URL query values', () => {
  const inventory = [{ index: 0, locatorIndex: 0, tag: 'button', text: 'Open menu', visible: true, disabled: false }];
  const plan = createPlan({ inventory });
  const candidate = plan.selectedCandidate;
  const outcome = buildAdaptiveOutcome({
    decision: plan.decision,
    candidate,
    before: { ...before, url: 'https://app.test/?token=secret-query', text: 'SENSITIVE TEXT', textHash: 'state-a' },
    after: { ...before, url: 'https://app.test/?token=other-secret', text: 'DIFFERENT SENSITIVE TEXT', textHash: 'state-b' },
    executionStatus: 'observed',
    settlement: { stable: true, attempts: 2, navigationRetries: 0 },
    authorizedOrigin: 'https://app.test',
    transitionIndex: 1
  });
  const serialized = JSON.stringify(outcome);

  assert.equal(outcome.outcomeStatus, 'state-change-observed');
  assert.equal(outcome.hypothesisAnswered, true);
  assert.equal(outcome.sourceRoute, '/');
  assert.equal(outcome.targetRoute, '/');
  assert.equal(serialized.includes('secret-query'), false);
  assert.equal(serialized.includes('SENSITIVE TEXT'), false);
});

test('route signatures redact credential-like path segments as well as URL queries', () => {
  const inventory = [{ index: 0, locatorIndex: 0, tag: 'a', text: 'Learn more', href: '/reset/secret-token-abc', visible: true, disabled: false }];
  const plan = createPlan({ inventory });
  const serialized = JSON.stringify(plan.decision);
  assert.equal(serialized.includes('secret-token-abc'), false);
  assert.equal(serialized.includes('?token='), false);
  assert.equal(plan.decision.candidates[0].targetRoute.includes('[REDACTED]'), true);
});

test('planner refuses actions if the live page is outside the originally authorized origin', () => {
  const inventory = [{ index: 0, locatorIndex: 0, tag: 'button', text: 'Open menu', visible: true, disabled: false }];
  const plan = createPlan({
    inventory,
    currentUrl: 'https://outside.test/landing',
    authorizedOrigin: 'https://app.test'
  });

  assert.equal(plan.selectedAction, null);
  assert.equal(plan.decision.stopReasonCode, 'authorized-origin-mismatch');
  assert.equal(plan.decision.candidates[0].policyDecision.reasonCode, 'current-origin-outside-authorized-scope');
});
test('credential-shaped provider tokens and JWTs are redacted from adaptive records', () => {
  const githubToken = 'ghp_abcdefghijklmnopqrstuvwxyz1234567890AB';
  const stripeKey = 'sk_live_1234567890abcdef1234567890abcdef';
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.Abcdefghijklmnopqrstuvwxyz1234567890';
  const inventory = [
    { index: 0, locatorIndex: 0, tag: 'button', text: \`Continue with \${githubToken} and \${stripeKey}\`, visible: true, disabled: false },
    { index: 1, locatorIndex: 1, tag: 'a', text: 'Open callback', href: \`/callback/\${jwt}\`, visible: true, disabled: false }
  ];
  const plan = createPlan({ inventory });
  const serialized = JSON.stringify(plan.decision);

  assert.equal(serialized.includes(githubToken), false);
  assert.equal(serialized.includes(stripeKey), false);
  assert.equal(serialized.includes(jwt), false);
  assert.ok(plan.decision.candidates.some(candidate => candidate.targetRoute === '/callback/[REDACTED]'));
});
