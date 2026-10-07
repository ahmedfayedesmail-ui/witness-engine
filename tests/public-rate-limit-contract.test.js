import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const contract = JSON.parse(
  fs.readFileSync(new URL('../docs/public-rate-limit-production.v1.json', import.meta.url), 'utf8')
);

test('production rate-limit contract is explicitly distributed and aggregate', () => {
  assert.equal(contract.schema, 'witness-public-rate-limit.v1');
  assert.equal(contract.enforcement.provider, 'vercel-waf');
  assert.equal(contract.enforcement.layer, 'edge');
  assert.equal(contract.enforcement.algorithm, 'fixed_window');
  assert.equal(contract.enforcement.windowSeconds, 600);
  assert.equal(contract.enforcement.limit, 60);
  assert.deepEqual(contract.enforcement.keys, ['ip']);
  assert.equal(contract.enforcement.exceededAction, 'deny');
});

test('production rate-limit contract requires a verified commercial Vercel entitlement', () => {
  assert.equal(contract.planConstraint.currentVercelPlan, 'unknown');
  assert.equal(contract.planConstraint.minimumCommercialHostingPlan, 'pro_or_enterprise');
  assert.equal(contract.planConstraint.wafRateLimitingEntitlement, 'verify_on_actual_account');
  assert.equal(contract.planConstraint.commercialHostingPlanRequired, true);
});

test('production rate-limit contract covers every public commercial endpoint', () => {
  assert.deepEqual(contract.matchedPaths.sort(), [
    '/api/checkout',
    '/api/checkout/challenge',
    '/api/checkout/verify',
    '/api/license/download',
    '/api/license/status'
  ].sort());
  assert.equal(contract.applicationDefenseInDepth.enabled, true);
  assert.equal(contract.applicationDefenseInDepth.implementation, 'services/billing/public-abuse-guard.js');
});

test('production rate-limit contract stays release-gated until direct evidence exists', () => {
  assert.equal(contract.releaseGate.requiresCommercialHostingPlanEvidence, true);
  assert.equal(contract.releaseGate.requiresActiveVercelRule, true);
  assert.equal(contract.releaseGate.requiresDirectVercelEvidence, true);
  assert.equal(contract.releaseGate.requiresBurstEvidence, true);
  assert.equal(contract.releaseGate.requiresCrossInstanceEvidence, true);
  assert.equal(contract.releaseGate.doNotClaimComplete, true);
});
