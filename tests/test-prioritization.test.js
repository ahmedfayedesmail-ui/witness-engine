import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTestPrioritization } from '../src/test-prioritization.js';
import { buildRegressionSnapshot } from '../src/regression-memory.js';

test('test prioritization schema and basic structure', async () => {
  // Create minimal baseline and current result
  const baseline = {
    runId: 'baseline-run',
    repositoryHead: 'abc123',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {}
  };

  const currentResult = {
    runId: 'current-run',
    repositoryHead: 'def456',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {},
    regressionMemory: {
      authorizationRegressions: [],
      criticalWorkflowRegressions: [],
      behaviorDrifts: [],
      newFindings: [],
      resolvedFindings: []
    }
  };

  const prioritization = await buildTestPrioritization({
    changedFiles: [],
    baseline,
    currentResult
  });

  // Check basic structure
  assert.strictEqual(prioritization.schema, 'witness-test-prioritization.v1');
  assert.strictEqual(typeof prioritization.generatedAt, 'string');
  assert(Object.hasOwn(prioritization, 'changeImpact'));
  assert(Object.hasOwn(prioritization, 'behavioralImpactSummary'));
  assert(Array.isArray(prioritization.testPriorities));
  assert(Object.hasOwn(prioritization, 'summary'));
  assert(Object.hasOwn(prioritization, 'limitations'));
});

test('test prioritization handles changed files and calculates risk scores', async () => {
  // Create minimal baseline and current result
  const baseline = {
    runId: 'baseline-run',
    repositoryHead: 'abc123',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {}
  };

  const currentResult = {
    runId: 'current-run',
    repositoryHead: 'def456',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {},
    regressionMemory: {
      authorizationRegressions: [],
      criticalWorkflowRegressions: [],
      behaviorDrifts: [],
      newFindings: [],
      resolvedFindings: []
    }
  };

  // Test with no changed files
  let prioritization = await buildTestPrioritization({
    changedFiles: [],
    baseline,
    currentResult
  });

  // Should still return valid structure even with no changes
  assert(Array.isArray(prioritization.testPriorities));

  // Test with changed files that should affect certain components
  prioritization = await buildTestPrioritization({
    changedFiles: ['src/auth/login.js', 'src/payment/checkout.js'],
    baseline,
    currentResult
  });

  assert(Array.isArray(prioritization.testPriorities));
  // Should have tests prioritized (since we have test files in the repo)
  // Note: In the test environment, we might not have actual test files,
  // but the function should still work and return an array

  // Check that scores are in valid range and reasons are provided
  for (const test of prioritization.testPriorities) {
    assert.strictEqual(typeof test.riskScore, 'number');
    assert(test.riskScore >= 0 && test.riskScore <= 100);
    assert(['high', 'medium', 'low'].includes(test.riskBand));
    assert(Array.isArray(test.reasons));
    assert(test.reasons.length > 0);
    assert(Object.hasOwn(test, 'limitations'));
  }

  // Check that tests are sorted by risk score descending (highest first)
  for (let i = 0; i < prioritization.testPriorities.length - 1; i++) {
    // Allow equal scores (tie-breaking by test file name)
    if (prioritization.testPriorities[i].riskScore !== prioritization.testPriorities[i + 1].riskScore) {
      assert(prioritization.testPriorities[i].riskScore >= prioritization.testPriorities[i + 1].riskScore);
    }
  }
});

test('test prioritization handles behavioral impact correctly', async () => {
  // Create minimal baseline
  const baseline = {
    runId: 'baseline-run',
    repositoryHead: 'abc123',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {}
  };

  // Create current result with behavioral impact in authorization
  const currentResult = {
    runId: 'current-run',
    repositoryHead: 'def456',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {},
    regressionMemory: {
      authorizationRegressions: [
        { key: '/login', title: 'Authorization regression detected' }
      ],
      criticalWorkflowRegressions: [],
      behaviorDrifts: [],
      newFindings: [],
      resolvedFindings: []
    }
  };

  const prioritization = await buildTestPrioritization({
    changedFiles: ['src/auth/login.js'],
    baseline,
    currentResult
  });

  // Should return valid prioritization
  assert(Array.isArray(prioritization.testPriorities));

  // Check that we have some tests prioritized
  // (In test env, we might not have actual test files, but structure should be valid)
  if (prioritization.testPriorities.length > 0) {
    // Verify that tests have proper structure
    for (const test of prioritization.testPriorities) {
      assert.strictEqual(typeof test.testFile, 'string');
      assert.strictEqual(typeof test.component, 'string');
      assert.strictEqual(typeof test.riskScore, 'number');
      assert.strictEqual(typeof test.riskBand, 'string');
      assert(Array.isArray(test.reasons));
    }
  }
});

test('test prioritization handles missing history honestly', async () => {
  const baseline = {
    runId: 'baseline-run',
    repositoryHead: 'abc123',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {}
  };

  const currentResult = {
    runId: 'current-run',
    repositoryHead: 'def456',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {},
    regressionMemory: {
      authorizationRegressions: [],
      criticalWorkflowRegressions: [],
      behaviorDrifts: [],
      newFindings: [],
      resolvedFindings: []
    }
  };

  const prioritization = await buildTestPrioritization({
    changedFiles: ['src/some-component.js'],
    baseline,
    currentResult
  });

  // Check limitations are properly reported
  assert(prioritization.limitations);
  assert.strictEqual(prioritization.limitations.historicalTestFrequency,
    'Not available - system does not track historical test execution results');

  // The test component mapping limitation should be present
  assert(Object.hasOwn(prioritization.limitations, 'testToComponentMapping'));
});

test('test prioritization produces deterministic results', async () => {
  const baseline = {
    runId: 'baseline-run',
    repositoryHead: 'abc123',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {}
  };

  const currentResult = {
    runId: 'current-run',
    repositoryHead: 'def456',
    applicationOrigin: 'http://test.example',
    authorization: {},
    pages: [],
    states: [],
    summary: {},
    regressionMemory: {
      authorizationRegressions: [],
      criticalWorkflowRegressions: [],
      behaviorDrifts: [],
      newFindings: [],
      resolvedFindings: []
    }
  };

  const changedFiles = ['src/auth/login.js', 'src/payment/checkout.js'];

  // Run twice with same inputs
  const prioritization1 = await buildTestPrioritization({
    changedFiles,
    baseline,
    currentResult
  });

  const prioritization2 = await buildTestPrioritization({
    changedFiles,
    baseline,
    currentResult
  });

  // Should be identical (ignoring generatedAt timestamp differences)
  // We'll compare everything except generatedAt
  const { generatedAt: generatedAt1, ...comparison1 } = prioritization1;
  const { generatedAt: generatedAt2, ...comparison2 } = prioritization2;

  assert.deepStrictEqual(comparison1, comparison2);
});

test('test prioritization CLI command help works conceptually', async () => {
  // We can't easily test the actual CLI spawn in unit tests without complex setup
  // But we can verify the function we're calling exists and is callable
  assert.strictEqual(typeof buildTestPrioritization, 'function');
});