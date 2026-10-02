import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReleaseGate } from '../src/release-gate.js';

test('release gate fails on Regression Memory authorization regression', () => {
  const gate = evaluateReleaseGate({
    summary: { blocked: [] },
    findings: [],
    regressionMemory: {
      status: 'FAIL',
      authorizationRegressions: [{ code: 'REGRESSION-AUTHZ-001' }],
      criticalWorkflowRegressions: [],
      behaviorDrifts: []
    }
  });

  assert.equal(gate.status, 'FAIL');
  assert.match(gate.reasons.join(' | '), /authorization regression/);
  assert.equal(gate.metrics.authorizationRegressions, 1);
});

test('release gate fails on configured critical workflow regression', () => {
  const gate = evaluateReleaseGate({
    summary: { blocked: [] },
    findings: [],
    regressionMemory: {
      status: 'FAIL',
      authorizationRegressions: [],
      criticalWorkflowRegressions: [{ code: 'REGRESSION-CRITICAL-001' }],
      behaviorDrifts: []
    }
  });

  assert.equal(gate.status, 'FAIL');
  assert.equal(gate.metrics.criticalWorkflowRegressions, 1);
});
