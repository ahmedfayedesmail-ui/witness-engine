import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRegressionSnapshot,
  extractBehaviorSequences,
  groupAndCountVariants,
  assessVariantConformance,
  createVariantsAnalysisOutput,
  normalizeCriticalWorkflows,
  calculateSequenceSimilarity,
  compareVariantDrifts
} from '../src/regression-memory.js';

// Helper function to create a test result with multiple pages and transitions
function createMultiPageResult() {
  return {
    runId: 'test-run-001',
    repository: { git: { head: 'abc123' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home Page',
        actions: [
          { tag: 'a', role: 'link', text: 'Categories', href: '/#shop', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'link-navigation', text: 'Categories' },
            from: 'https://app.test/',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop',
              state: 'auth-required',
              textHash: 'state-1'
            }
          }
        ]
      },
      {
        persona: 'guest',
        url: 'https://app.test/#shop',
        state: 'auth-required',
        text: 'Shop Page',
        actions: [
          { tag: 'a', role: 'link', text: 'Electronics', href: '/#shop/electronics', visible: true, disabled: false },
          { tag: 'button', role: 'button', text: 'Login', 'aria-label': 'Login', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'link-navigation', text: 'Electronics' },
            from: 'https://app.test/#shop',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop/electronics',
              state: 'success',
              text: 'Electronics Category'
            }
          },
          {
            action: { kind: 'button', text: 'Login' },
            from: 'https://app.test/#shop',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop',
              state: 'auth-required',
              text: 'Shop Page (after login attempt)',
              dialogs: [
                { label: 'Sign In', text: 'Please enter your credentials' }
              ]
            }
          }
        ]
      }
    ],
    findings: []
  };
}

// Helper function to create a simple workflow
function createTestWorkflow() {
  return {
    schema: 'witness-critical-workflows.v1',
    workflows: [
      {
        id: 'shop-navigation',
        label: 'Shop Navigation Workflow',
        steps: [
          {
            id: 'step-1',
            label: 'Navigate to Categories',
            persona: 'guest',
            route: '/#shop',
            expectedStates: ['neutral', 'auth-required'],
            action: { text: 'Categories', match: 'contains', kind: 'link-navigation' },
            expectedDestination: '/#shop'
          },
          {
            id: 'step-2',
            label: 'Navigate to Electronics',
            persona: 'guest',
            route: '/#shop/electronics',
            expectedStates: ['auth-required', 'success'],
            action: { text: 'Electronics', match: 'contains', kind: 'link-navigation' },
            expectedDestination: '/#shop/electronics'
          }
        ]
      }
    ]
  };
}

test('extractBehaviorSequences extracts ordered sequences from snapshot', async t => {
  const testResult = createMultiPageResult();
  const snapshot = buildRegressionSnapshot(testResult);

  const sequences = extractBehaviorSequences(snapshot);

  // Should have one sequence for the 'guest' persona
  assert.equal(sequences.length, 1);

  const guestSequence = sequences[0];
  // Should have 3 transitions (1 from first page, 2 from second page)
  assert.equal(guestSequence.length, 3);

  // Check first transition
  assert.equal(guestSequence[0].persona, 'guest');
  assert.equal(guestSequence[0].route, '/');
  assert.equal(guestSequence[0].action, 'link-navigation|categories');
  assert.equal(guestSequence[0].outcomeState, 'auth-required');
  assert.equal(guestSequence[0].outcomeDestination, '/#shop');
  assert.equal(guestSequence[0].outcomeStatus, 'observed');

  // Check second transition
  assert.equal(guestSequence[1].persona, 'guest');
  assert.equal(guestSequence[1].route, '/#shop');
  assert.equal(guestSequence[1].action, 'link-navigation|electronics');
  assert.equal(guestSequence[1].outcomeState, 'success');
  assert.equal(guestSequence[1].outcomeDestination, '/#shop/electronics');
  assert.equal(guestSequence[1].outcomeStatus, 'observed');

  // Check third transition
  assert.equal(guestSequence[2].persona, 'guest');
  assert.equal(guestSequence[2].route, '/#shop');
  assert.equal(guestSequence[2].action, 'button|login');
  assert.equal(guestSequence[2].outcomeState, 'auth-required');
  assert.equal(guestSequence[2].outcomeDestination, '/#shop');
  assert.equal(guestSequence[2].outcomeStatus, 'observed');
});

test('groupAndCountVariants groups identical sequences and counts frequencies', async t => {
  // Create two identical sequences and one different sequence
  const sequence1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const sequence2 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const sequence3 = [
    { persona: 'guest', route: '/', action: 'button|login', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' }
  ];

  const sequences = [sequence1, sequence2, sequence3];
  const variants = groupAndCountVariants(sequences);

  // Should have 2 variants (one appearing twice, one appearing once)
  assert.equal(variants.length, 2);

  // Find the variant with frequency 2
  const variantFreq2 = variants.find(v => v.frequency === 2);
  assert.ok(variantFreq2);
  assert.deepEqual(variantFreq2.sequence, sequence1);

  // Find the variant with frequency 1
  const variantFreq1 = variants.find(v => v.frequency === 1);
  assert.ok(variantFreq1);
  assert.deepEqual(variantFreq1.sequence, sequence3);
});

test('assessVariantConformance evaluates sequences against reference workflows', async t => {
  const testResult = createMultiPageResult();
  const snapshot = buildRegressionSnapshot(testResult);
  const sequences = extractBehaviorSequences(snapshot);

  const workflow = createTestWorkflow();
  const conformance = assessVariantConformance(sequences, workflow);

  assert.equal(conformance.assessed, true);
  assert.equal(conformance.results.length, 1); // One sequence (for guest persona)

  const conformanceResult = conformance.results[0];
  // The sequence should conform to the workflow (both steps match)
  assert.equal(conformanceResult.conformsToWorkflow, 'shop-navigation');
  assert.equal(conformanceResult.conformanceStatus, 'CONFIRMED');
  assert.equal(conformanceResult.evidence.matchingSteps, 2);
  assert.equal(conformanceResult.evidence.totalSteps, 2);
  assert.deepEqual(conformanceResult.evidence.missingSteps, []);
  assert.deepEqual(conformanceResult.evidence.unexpectedSteps, []);

  // Check summary
  assert.equal(conformance.summary.totalSequences, 1);
  assert.equal(conformance.summary.confirmed, 1);
  assert.equal(conformance.summary.unexpected, 0);
  assert.equal(conformance.summary.missing, 0);
  assert.equal(conformance.summary.inconclusive, 0);
});

test('assessVariantConformance handles missing steps correctly', async t => {
  const testResult = createMultiPageResult();
  const snapshot = buildRegressionSnapshot(testResult);
  const sequences = extractBehaviorSequences(snapshot);

  // Create a workflow with a step that doesn't exist in the sequences
  const workflow = {
    schema: 'witness-critical-workflows.v1',
    workflows: [
      {
        id: 'missing-step-workflow',
        label: 'Workflow with Missing Step',
        steps: [
          {
            id: 'step-1',
            label: 'Navigate to Categories',
            persona: 'guest',
            route: '/#shop',
            expectedStates: ['neutral', 'auth-required'],
            action: { text: 'Categories', match: 'contains', kind: 'link-navigation' },
            expectedDestination: '/#shop'
          },
          {
            id: 'step-2',
            label: 'Click Non-existent Button',
            persona: 'guest',
            route: '/#shop',
            expectedStates: ['success'],
            action: { text: 'Non-existent Button', match: 'contains', kind: 'button' },
            expectedDestination: '/#shop'
          }
        ]
      }
    ]
  };

  const conformance = assessVariantConformance(sequences, workflow);
  const conformanceResult = conformance.results[0];

  // Should have one matching step (step-1) and one missing step (step-2)
  assert.equal(conformanceResult.conformsToWorkflow, 'missing-step-workflow');
  assert.equal(conformanceResult.conformanceStatus, 'UNEXPECTED'); // Some steps matched but with deviations
  assert.equal(conformanceResult.evidence.matchingSteps, 1);
  assert.equal(conformanceResult.evidence.totalSteps, 2);
  assert.deepEqual(conformanceResult.evidence.missingSteps, [1]); // Step index 1 is missing
  assert.deepEqual(conformanceResult.evidence.unexpectedSteps, []); // No unexpected steps (the extra step in sequence is not penalized in this logic)

  // Check summary
  assert.equal(conformance.summary.unexpected, 1);
});

test('createVariantsAnalysisOutput produces machine-readable output', async t => {
  const testResult = createMultiPageResult();
  const snapshot = buildRegressionSnapshot(testResult);
  const workflow = createTestWorkflow();

  const output = createVariantsAnalysisOutput(snapshot, workflow);

  // Check basic structure
  assert.equal(output.schema, 'witness-variants-analysis.v1');
  assert.equal(output.analyzable, true);
  assert.equal(output.snapshotId, 'test-run-001');
  assert.equal(output.applicationOrigin, 'https://app.test');
  assert.equal(output.repositoryHead, 'abc123');
  assert.ok(output.analysisTimestamp);

  // Check behavior sequences summary
  assert.equal(output.behaviorSequences.totalSequences, 1);
  assert.equal(output.behaviorSequences.uniquePersonas, 1);

  // Check variants
  assert.equal(output.variants.length, 1); // One unique sequence
  const variant = output.variants[0];
  assert.equal(variant.frequency, 1);
  assert.equal(variant.sequenceHash.length, 16); // SHA-256 hash truncated to 16 chars
  assert.equal(variant.sequenceSummary.length, 3); // Three actions in sequence

  // Check conformance assessment
  assert.ok(output.conformance);
  assert.equal(output.conformance.assessed, true);
  assert.equal(output.conformance.results.length, 1);
  assert.equal(output.conformance.results[0].conformanceStatus, 'CONFIRMED');
});

test('createVariantsAnalysisOutput handles invalid snapshot gracefully', async t => {
  const invalidSnapshot = { schema: 'wrong-schema' };
  const output = createVariantsAnalysisOutput(invalidSnapshot);

  assert.equal(output.schema, 'witness-variants-analysis.v1');
  assert.equal(output.analyzable, false);
  assert.equal(output.reason, 'Invalid or missing regression snapshot');
});

test('extractBehaviorSequences handles empty snapshot gracefully', async t => {
  const emptySnapshot = { schema: 'witness-regression-memory.v1', transitions: [] };
  const sequences = extractBehaviorSequences(emptySnapshot);
  assert.deepEqual(sequences, []);
});

test('groupAndCountVariants handles empty sequences gracefully', async t => {
  const variants = groupAndCountVariants([]);
  assert.deepEqual(variants, []);
});

test('assessVariantConformance handles no reference workflows', async t => {
  const result = createMultiPageResult();
  const snapshot = buildRegressionSnapshot(result);
  const sequences = extractBehaviorSequences(snapshot);

  const conformance = assessVariantConformance(sequences, []);
  assert.equal(conformance.assessed, false);
  assert.equal(conformance.reason, 'No reference workflows provided for conformance assessment');
});

test('assessVariantConformance handles empty sequences', async t => {
  const workflow = createTestWorkflow();
  const conformance = assessVariantConformance([], workflow);

  assert.equal(conformance.assessed, true);
  assert.equal(conformance.results.length, 0);
  assert.equal(conformance.summary.totalSequences, 0);
  assert.equal(conformance.summary.confirmed, 0);
  assert.equal(conformance.summary.unexpected, 0);
  assert.equal(conformance.summary.missing, 0);
  assert.equal(conformance.summary.inconclusive, 0);
});

test('assessVariantConformance correctly orders actions - ordered sequence conforms', async t => {
  // Create a result with two pages that produce a sequence matching the workflow order
  const testResult = createMultiPageResult(); // This produces a sequence: [Categories link, Electronics link, Login button] for guest
  const snapshot = buildRegressionSnapshot(testResult);
  const sequences = extractBehaviorSequences(snapshot);

  const workflow = {
    schema: 'witness-critical-workflows.v1',
    workflows: [{
      id: 'ordered-workflow',
      label: 'Ordered Workflow',
      steps: [
        {
          id: 'step-1',
          label: 'Navigate to Categories',
          persona: 'guest',
          route: '/#shop',
          expectedStates: ['neutral', 'auth-required'],
          action: { text: 'Categories', match: 'contains', kind: 'link-navigation' },
          expectedDestination: '/#shop'
        },
        {
          id: 'step-2',
          label: 'Navigate to Electronics',
          persona: 'guest',
          route: '/#shop/electronics',
          expectedStates: ['auth-required', 'success'],
          action: { text: 'Electronics', match: 'contains', kind: 'link-navigation' },
          expectedDestination: '/#shop/electronics'
        }
      ]
    }]
  };

  const conformance = assessVariantConformance(sequences, workflow);

  assert.equal(conformance.assessed, true);
  assert.equal(conformance.results.length, 1);
  const result = conformance.results[0];
  // The sequence should conform to the workflow (both steps match in order)
  assert.equal(result.conformsToWorkflow, 'ordered-workflow');
  assert.equal(result.conformanceStatus, 'CONFIRMED');
  assert.equal(result.evidence.matchingSteps, 2);
  assert.equal(result.evidence.totalSteps, 2);
  assert.deepEqual(result.evidence.missingSteps, []);
  assert.deepEqual(result.evidence.unexpectedSteps, []);
});

test('assessVariantConformance correctly orders actions - reverse order does not conform', async t => {
  // Define three distinct actions for the workflow
  const workflow = {
    schema: 'witness-critical-workflows.v1',
    workflows: [{
      id: 'reverse-workflow',
      label: 'Reverse Workflow',
      steps: [
        {
          id: 'step-1',
          label: 'Action A',
          persona: 'guest',
          route: '/route-a',
          expectedStates: ['state-a'],
          action: { text: 'Action A', match: 'exact', kind: 'action-a' },
          expectedDestination: '/route-a'
        },
        {
          id: 'step-2',
          label: 'Action B',
          persona: 'guest',
          route: '/route-b',
          expectedStates: ['state-b'],
          action: { text: 'Action B', match: 'exact', kind: 'action-b' },
          expectedDestination: '/route-b'
        },
        {
          id: 'step-3',
          label: 'Action C',
          persona: 'guest',
          route: '/route-c',
          expectedStates: ['state-c'],
          action: { text: 'Action C', match: 'exact', kind: 'action-c' },
          expectedDestination: '/route-c'
        }
      ]
      }
    ]
  };

  // Create a result that produces the sequence [stepC, stepB, stepA] for guest
  function createReverseSequenceResult() {
    return {
      runId: 'test-run-003',
      repository: { git: { head: 'ghi789' } },
      authorization: { origin: 'https://app.test' },
      pages: [
        // Page1: transition stepC
        {
          persona: 'guest',
          url: 'https://app.test/start',
          state: 'state-start',
          text: 'Start Page',
          actions: [
            { tag: 'a', role: 'link', text: 'Action C', href: '/route-c', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-c', text: 'Action C' },
              from: 'https://app.test/start',
              status: 'observed',
              after: {
                url: 'https://app.test/route-c',
                state: 'state-c',
                text: 'C Page'
              }
            }
          ]
        },
        {
          persona: 'guest',
          url: 'https://app.test/route-c',
          state: 'state-c',
          text: 'C Page',
          actions: [
            { tag: 'a', role: 'link', text: 'Action B', href: '/route-b', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-b', text: 'Action B' },
              from: 'https://app.test/route-c',
              status: 'observed',
              after: {
                url: 'https://app.test/route-b',
                state: 'state-b',
                text: 'B Page'
              }
            }
          ]
        },
        {
          persona: 'guest',
          url: 'https://app.test/route-b',
          state: 'state-b',
          text: 'B Page',
          actions: [
            { tag: 'a', role: 'link', text: 'Action A', href: '/route-a', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-a', text: 'Action A' },
              from: 'https://app.test/route-b',
              status: 'observed',
              after: {
                url: 'https://app.test/route-a',
                state: 'state-a',
                text: 'A Page'
              }
            }
          ]
        }
      ],
      findings: []
    };
  }

  const testResult = createReverseSequenceResult();
  const snapshot = buildRegressionSnapshot(testResult);
  const sequences = extractBehaviorSequences(snapshot);

  const conformance = assessVariantConformance(sequences, workflow);

  assert.equal(conformance.assessed, true);
  assert.equal(conformance.results.length, 1);
  const result = conformance.results[0];
  // The sequence is [stepC, stepB, stepA] but workflow expects [stepA, stepB, stepC]
  // With ordered matching:
  // stepA: search from index0: we see stepC (no), stepB (no), stepA (index2) -> found at index2 -> matchingSteps=1, sequenceIndex=3
  // stepB: search from index3: not found -> missingSteps=[1]
  // stepC: search from index3: not found -> missingSteps=[1,2]
  // So matchingSteps=1, missingSteps=[1,2] -> status should be UNEXPECTED (since matchingSteps>0)
  assert.notEqual(result.conformanceStatus, 'CONFIRMED');
  assert.equal(result.conformanceStatus, 'UNEXPECTED');
  assert.equal(result.evidence.matchingSteps, 1);
  assert.equal(result.evidence.totalSteps, 3);
  assert.deepEqual(result.evidence.missingSteps, [1, 2]); // step indices 1 and 2 (stepB and stepC) are missing
});

test('assessVariantConformance correctly orders actions - missing middle step recognized', async t => {
  // Workflow: [stepA, stepB, stepC]
  // Sequence: [stepA, stepC]  (missing stepB)
  const workflow = {
    schema: 'witness-critical-workflows.v1',
    workflows: [{
      id: 'missing-middle-workflow',
      label: 'Missing Middle Workflow',
      steps: [
        {
          id: 'step-1',
          label: 'Action A',
          persona: 'guest',
          route: '/route-a',
          expectedStates: ['state-a'],
          action: { text: 'Action A', match: 'exact', kind: 'action-a' },
          expectedDestination: '/route-a'
        },
        {
          id: 'step-2',
          label: 'Action B',
          persona: 'guest',
          route: '/route-b',
          expectedStates: ['state-b'],
          action: { text: 'Action B', match: 'exact', kind: 'action-b' },
          expectedDestination: '/route-b'
        },
        {
          id: 'step-3',
          label: 'Action C',
          persona: 'guest',
          route: '/route-c',
          expectedStates: ['state-c'],
          action: { text: 'Action C', match: 'exact', kind: 'action-c' },
          expectedDestination: '/route-c'
        }
      ]
      }
    ]
  };

  function createMissingMiddleResult() {
    return {
      runId: 'test-run-004',
      repository: { git: { head: 'jkl012' } },
      authorization: { origin: 'https://app.test' },
      pages: [
        // Page1: transition stepA
        {
          persona: 'guest',
          url: 'https://app.test/start-a',
          state: 'state-start',
          text: 'Start A',
          actions: [
            { tag: 'a', role: 'link', text: 'Action A', href: '/route-a', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-a', text: 'Action A' },
              from: 'https://app.test/start-a',
              status: 'observed',
              after: {
                url: 'https://app.test/route-a',
                state: 'state-a',
                text: 'A Page'
              }
            }
          ]
        },
        // Page2: transition stepC (we skip stepB)
        {
          persona: 'guest',
          url: 'https://app.test/route-a',
          state: 'state-a',
          text: 'A Page',
          actions: [
            { tag: 'a', role: 'link', text: 'Action C', href: '/route-c', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-c', text: 'Action C' },
              from: 'https://app.test/route-a',
              status: 'observed',
              after: {
                url: 'https://app.test/route-c',
                state: 'state-c',
                text: 'C Page'
              }
            }
          ]
        }
      ],
      findings: []
    };
  }

  const testResult = createMissingMiddleResult();
  const snapshot = buildRegressionSnapshot(testResult);
  const sequences = extractBehaviorSequences(snapshot);

  const conformance = assessVariantConformance(sequences, workflow);

  assert.equal(conformance.assessed, true);
  assert.equal(conformance.results.length, 1);
  const result = conformance.results[0];
  // Expected: stepA matched, stepB missing, stepC matched
  // With ordered matching:
  // stepA: found at index0 -> matchingSteps=1, sequenceIndex=1
  // stepB: search from index1: we see stepC (doesn't match stepB) -> not found -> missingSteps=[1]
  // stepC: search from index1: found at index1 -> matchingSteps=2, sequenceIndex=2
  assert.equal(result.conformanceStatus, 'UNEXPECTED'); // because missingSteps>0 and matchingSteps>0
  assert.equal(result.evidence.matchingSteps, 2);
  assert.equal(result.evidence.totalSteps, 3);
  assert.deepEqual(result.evidence.missingSteps, [1]); // stepB (index1) missing
  assert.deepEqual(result.evidence.unexpectedSteps, []); // stepC matched and outcome matched
});

test('assessVariantConformance correctly orders actions - repeated actions do not cause false conformance', async t => {
  // Workflow: [stepA, stepB, stepC]
  // Sequence: [stepA, stepB, stepA, stepC]
  const workflow = {
    schema: 'witness-critical-workflows.v1',
    workflows: [{
      id: 'repeated-action-workflow',
      label: 'Repeated Action Workflow',
      steps: [
        {
          id: 'step-1',
          label: 'Action A',
          persona: 'guest',
          route: '/route-a',
          expectedStates: ['state-a'],
          action: { text: 'Action A', match: 'exact', kind: 'action-a' },
          expectedDestination: '/route-a'
        },
        {
          id: 'step-2',
          label: 'Action B',
          persona: 'guest',
          route: '/route-b',
          expectedStates: ['state-b'],
          action: { text: 'Action B', match: 'exact', kind: 'action-b' },
          expectedDestination: '/route-b'
        },
        {
          id: 'step-3',
          label: 'Action C',
          persona: 'guest',
          route: '/route-c',
          expectedStates: ['state-c'],
          action: { text: 'Action C', match: 'exact', kind: 'action-c' },
          expectedDestination: '/route-c'
        }
      ]
      }
    ]
  };

  function createRepeatedActionResult() {
    return {
      runId: 'test-run-005',
      repository: { git: { head: 'mno345' } },
      authorization: { origin: 'https://app.test' },
      pages: [
        // Page1: transition stepA (first occurrence)
        {
          persona: 'guest',
          url: 'https://app.test/start',
          state: 'state-start',
          text: 'Start',
          actions: [
            { tag: 'a', role: 'link', text: 'Action A', href: '/route-a', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-a', text: 'Action A' },
              from: 'https://app.test/start',
              status: 'observed',
              after: {
                url: 'https://app.test/route-a',
                state: 'state-a',
                text: 'A Page'
              }
            }
          ]
        },
        // Page2: transition stepB
        {
          persona: 'guest',
          url: 'https://app.test/route-a',
          state: 'state-a',
          text: 'A Page',
          actions: [
            { tag: 'a', role: 'link', text: 'Action B', href: '/route-b', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-b', text: 'Action B' },
              from: 'https://app.test/route-a',
              status: 'observed',
              after: {
                url: 'https://app.test/route-b',
                state: 'state-b',
                text: 'B Page'
              }
            }
          ]
        },
        // Page3: transition stepA (second occurrence)
        {
          persona: 'guest',
          url: 'https://app.test/route-b',
          state: 'state-b',
          text: 'B Page',
          actions: [
            { tag: 'a', role: 'link', text: 'Action A', href: '/route-a', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-a', text: 'Action A' },
              from: 'https://app.test/route-b',
              status: 'observed',
              after: {
                url: 'https://app.test/route-a',
                state: 'state-a',
                text: 'A Page (again)'
              }
            }
          ]
        },
        // Page4: transition stepC
        {
          persona: 'guest',
          url: 'https://app.test/route-a',
          state: 'state-a',
          text: 'A Page (again)',
          actions: [
            { tag: 'a', role: 'link', text: 'Action C', href: '/route-c', visible: true, disabled: false }
          ],
          transitions: [
            {
              action: { kind: 'action-c', text: 'Action C' },
              from: 'https://app.test/route-a',
              status: 'observed',
              after: {
                url: 'https://app.test/route-c',
                state: 'state-c',
                text: 'C Page'
              }
            }
          ]
        }
      ],
      findings: []
    };
  }

  const testResult = createRepeatedActionResult();
  const snapshot = buildRegressionSnapshot(testResult);
  const sequences = extractBehaviorSequences(snapshot);

  const conformance = assessVariantConformance(sequences, workflow);

  assert.equal(conformance.assessed, true);
  assert.equal(conformance.results.length, 1);
  const result = conformance.results[0];
  // Expected: all three steps matched in order
  assert.equal(result.conformanceStatus, 'CONFIRMED');
  assert.equal(result.evidence.matchingSteps, 3);
  assert.equal(result.evidence.totalSteps, 3);
  assert.deepEqual(result.evidence.missingSteps, []);
  assert.deepEqual(result.evidence.unexpectedSteps, []);
});

/* Phase 2A: Behavioral Variant Similarity Tests */

test('calculateSequenceSimilarity handles identical sequences', async t => {
  const seq1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const seq2 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const similarity = calculateSequenceSimilarity(seq1, seq2);
  assert.equal(similarity, 1.0); // Identical sequences should have similarity 1.0
});

test('calculateSequenceSimilarity handles completely different sequences', async t => {
  const seq1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' }
  ];

  const seq2 = [
    { persona: 'admin', route: '/admin', action: 'button|delete', outcomeState: 'success', outcomeDestination: '/admin/deleted', outcomeStatus: 'observed' }
  ];

  const similarity = calculateSequenceSimilarity(seq1, seq2);
  // Only outcomeStatus matches: 1 out of 6 fields
  assert.equal(similarity, 1/6);
});

test('calculateSequenceSimilarity handles partially similar sequences', async t => {
  const seq1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const seq2 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'failure', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' } // Different outcomeState
  ];

  const similarity = calculateSequenceSimilarity(seq1, seq2);
  // First element: all 6 fields match = 6/6 weight
  // Second element: 5/6 fields match (outcomeState differs)
  // Total: (6 + 5) / (6 + 6) = 11/12 ≈ 0.9167
  const expectedSimilarity = 11/12;
  assert.ok(Math.abs(similarity - expectedSimilarity) < 0.001);
});

test('calculateSequenceSimilarity handles different length sequences', async t => {
  const seq1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' }
  ];

  const seq2 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const similarity = calculateSequenceSimilarity(seq1, seq2);
  assert.equal(similarity, 0.0); // Different length sequences should have similarity 0.0 (avoid inventing meaning)
});

test('calculateSequenceSimilarity handles empty sequences', async t => {
  const seq1 = [];
  const seq2 = [];

  const similarity = calculateSequenceSimilarity(seq1, seq2);
  assert.equal(similarity, 1.0); // Two empty sequences should be identical
});

test('calculateSequenceSimilarity handles one empty sequence', async t => {
  const seq1 = [];
  const seq2 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' }
  ];

  const similarity = calculateSequenceSimilarity(seq1, seq2);
  assert.equal(similarity, 0.0); // Empty vs non-empty should have similarity 0.0
});

test('groupAndCountVariants with similarity function groups similar sequences', async t => {
  const seq1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const seq2 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const seq3 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'failure', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' } // Different outcomeState
  ];

  const sequences = [seq1, seq2, seq3];

  // Test with high threshold (should behave like exact match for identical sequences only)
  const variantsExact = groupAndCountVariants(sequences, calculateSequenceSimilarity, 0.99);
  assert.equal(variantsExact.length, 2); // Identical sequences grouped, different sequence separate

  // Test with medium threshold (should group all sequences due to high similarity)
  const variantsMedium = groupAndCountVariants(sequences, calculateSequenceSimilarity, 0.9);
  assert.equal(variantsMedium.length, 1); // All sequences grouped together (similarity >= 0.9 for all pairs)

  // Find the grouped variant
  const groupedVariant = variantsMedium[0];
  assert.ok(groupedVariant);
  assert.equal(groupedVariant.frequency, 3);
  assert.deepEqual(groupedVariant.sequence, seq1); // Should use first sequence as representative

  // Test with low threshold (should group all three)
  const variantsLow = groupAndCountVariants(sequences, calculateSequenceSimilarity, 0.8);
  assert.equal(variantsLow.length, 1); // All should be grouped together

  const lowVariant = variantsLow[0];
  assert.equal(lowVariant.frequency, 3);
});

test('groupAndCountVariants maintains deterministic ordering', async t => {
  const seq1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const seq2 = [
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'failure', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' }
  ];

  const sequences = [seq1, seq2];

  // Run multiple times to ensure deterministic output
  const results = [];
  for (let i = 0; i < 5; i++) {
    const variants = groupAndCountVariants(sequences, calculateSequenceSimilarity, 0.5);
    results.push(variants.map(v => v.frequency));
  }

  // All results should be identical
  for (let i = 1; i < results.length; i++) {
    assert.deepEqual(results[i], results[0]);
  }
});

test('createVariantsAnalysisOutput supports similarity-based clustering', async t => {
  const testResult = {
    runId: 'test-run-similarity',
    repository: { git: { head: 'sim123' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      // First sequence: Categories -> Electronics
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home Page',
        actions: [
          { tag: 'a', role: 'link', text: 'Categories', href: '/#shop', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'link-navigation', text: 'Categories' },
            from: 'https://app.test/',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop',
              state: 'auth-required',
              textHash: 'state-1'
            }
          }
        ]
      },
      {
        persona: 'guest',
        url: 'https://app.test/#shop',
        state: 'auth-required',
        text: 'Shop Page',
        actions: [
          { tag: 'a', role: 'link', text: 'Electronics', href: '/#shop/electronics', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'link-navigation', text: 'Electronics' },
            from: 'https://app.test/#shop',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop/electronics',
              state: 'success',
              text: 'Electronics Category'
            }
          }
        ]
      },
      // Second sequence: Categories -> Electronics (same as first)
      {
        persona: 'guest',
        url: 'https://app.test/other',
        state: 'neutral',
        text: 'Other Home Page',
        actions: [
          { tag: 'a', role: 'link', text: 'Categories', href: '/#shop', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'link-navigation', text: 'Categories' },
            from: 'https://app.test/other',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop',
              state: 'auth-required',
              textHash: 'state-2'
            }
          }
        ]
      },
      {
        persona: 'guest',
        url: 'https://app.test/#shop',
        state: 'auth-required',
        text: 'Shop Page',
        actions: [
          { tag: 'a', role: 'link', text: 'Electronics', href: '/#shop/electronics', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'link-navigation', text: 'Electronics' },
            from: 'https://app.test/#shop',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop/electronics',
              state: 'success',
              text: 'Electronics Category'
            }
          }
        ]
      },
      // Third sequence: Categories -> Login (different second action)
      {
        persona: 'guest',
        url: 'https://app.test/third',
        state: 'neutral',
        text: 'Third Home Page',
        actions: [
          { tag: 'a', role: 'link', text: 'Categories', href: '/#shop', visible: true, disabled: false },
          { tag: 'button', role: 'button', text: 'Login', 'aria-label': 'Login', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'link-navigation', text: 'Categories' },
            from: 'https://app.test/third',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop',
              state: 'auth-required',
              textHash: 'state-3'
            }
          }
        ]
      },
      {
        persona: 'guest',
        url: 'https://app.test/#shop',
        state: 'auth-required',
        text: 'Shop Page',
        actions: [
          { tag: 'button', role: 'button', text: 'Login', 'aria-label': 'Login', visible: true, disabled: false }
        ],
        transitions: [
          {
            action: { kind: 'button', text: 'Login' },
            from: 'https://app.test/#shop',
            status: 'observed',
            after: {
              url: 'https://app.test/#shop',
              state: 'auth-required',
              text: 'Shop Page (after login attempt)',
              dialogs: [
                { label: 'Sign In', text: 'Please enter your credentials' }
              ]
            }
          }
        ]
      }
    ],
    findings: []
  };

  const snapshot = buildRegressionSnapshot(testResult);

  // Test exact match behavior (default)
  const outputExact = createVariantsAnalysisOutput(snapshot);
  assert.equal(outputExact.variants.length, 1); // All transitions form single sequence due to journey boundary detection

  // Test similarity-based clustering with medium threshold
  const outputSimilar = createVariantsAnalysisOutput(snapshot, [], calculateSequenceSimilarity, 0.8);
  assert.equal(outputSimilar.variants.length, 1); // Single sequence remains as one variant

  // Check that the variant has frequency 1 (single sequence)
  const freq1Variant = outputSimilar.variants[0];
  assert.ok(freq1Variant);
  assert.equal(freq1Variant.frequency, 1);

  // Test similarity-based clustering with low threshold
  const outputLowSimilar = createVariantsAnalysisOutput(snapshot, [], calculateSequenceSimilarity, 0.5);
  assert.equal(outputLowSimilar.variants.length, 1); // All should be grouped (they share first step)

  const lowFreqVariant = outputLowSimilar.variants[0];
  assert.equal(lowFreqVariant.frequency, 1);
});

test('similarity threshold boundaries work correctly', async t => {
  const seq1 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'success', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const seq2 = [
    { persona: 'guest', route: '/', action: 'link-navigation|categories', outcomeState: 'auth-required', outcomeDestination: '/#shop', outcomeStatus: 'observed' },
    { persona: 'guest', route: '/#shop', action: 'link-navigation|electronics', outcomeState: 'failure', outcomeDestination: '/#shop/electronics', outcomeStatus: 'observed' }
  ];

  const sequences = [seq1, seq2];

  // Test threshold exactly at similarity boundary
  // Similarity should be 11/12 ≈ 0.9167 (5/6 fields match in second element)
  const similarity = calculateSequenceSimilarity(seq1, seq2);
  const expectedSimilarity = 11/12;
  assert.ok(Math.abs(similarity - expectedSimilarity) < 0.001);

  // At threshold = similarity, should group (>= comparison)
  const variantsAtThreshold = groupAndCountVariants(sequences, calculateSequenceSimilarity, similarity);
  assert.equal(variantsAtThreshold.length, 1); // Should be grouped

  // Just above threshold, should not group
  const variantsAboveThreshold = groupAndCountVariants(sequences, calculateSequenceSimilarity, similarity + 0.001);
  assert.equal(variantsAboveThreshold.length, 2); // Should be separate

  // Just below threshold, should group
  const variantsBelowThreshold = groupAndCountVariants(sequences, calculateSequenceSimilarity, similarity - 0.001);
  assert.equal(variantsBelowThreshold.length, 1); // Should be grouped
});

test('backward compatibility maintained with existing output consumers', async t => {
  const testResult = createMultiPageResult();
  const snapshot = buildRegressionSnapshot(testResult);
  const workflow = createTestWorkflow();

  // Test that existing calls still work exactly as before
  const outputOriginal = createVariantsAnalysisOutput(snapshot, workflow);
  const outputNewParams = createVariantsAnalysisOutput(snapshot, workflow, null, 1.0);

  // Should be identical except for analysisTimestamp (which varies by call time)
  const outputOriginalCopy = { ...outputOriginal };
  const outputNewParamsCopy = { ...outputNewParams };
  delete outputOriginalCopy.analysisTimestamp;
  delete outputNewParamsCopy.analysisTimestamp;
  assert.deepStrictEqual(outputOriginalCopy, outputNewParamsCopy);

  // Also verify that both timestamps are valid ISO strings
  assert.match(outputOriginal.analysisTimestamp, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/);
  assert.match(outputNewParams.analysisTimestamp, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/);

  // Check specific fields that existing consumers rely on
  assert.equal(outputOriginal.schema, 'witness-variants-analysis.v1');
  assert.equal(outputOriginal.analyzable, true);
  assert.equal(outputOriginal.variants.length, 1);
  assert.equal(outputOriginal.variants[0].frequency, 1);
  assert.equal(outputOriginal.variants[0].sequenceHash.length, 16);
  assert.equal(outputOriginal.variants[0].sequenceSummary.length, 3);

  assert.equal(outputOriginal.conformance.assessed, true);
  assert.equal(outputOriginal.conformance.results[0].conformanceStatus, 'CONFIRMED');
});

test('compareVariantDrifts detects new variants', async () => {
  // Create previous snapshot with one behavior sequence
  const previousResult = {
    runId: 'previous',
    repository: { git: { head: 'previous-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [{
      persona: 'guest',
      url: 'https://app.test/',
      state: 'neutral',
      text: 'Home',
      actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
      transitions: [{
        action: { kind: 'link-navigation', text: 'Go' },
        from: 'https://app.test/',
        status: 'observed',
        after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
      }]
    }],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  // Create current snapshot with an additional new behavior sequence
  const currentResult = {
    runId: 'current',
    repository: { git: { head: 'current-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
        transitions: [{
          action: { kind: 'link-navigation', text: 'Go' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
        }]
      },
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'button', role: 'button', text: 'Click', href: '/click' }],
        transitions: [{
          action: { kind: 'button', text: 'Click' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/click', state: 'success', text: 'Clicked' }
        }]
      }
    ],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const previousSnapshot = buildRegressionSnapshot(previousResult);
  const currentSnapshot = buildRegressionSnapshot(currentResult);

  const drifts = compareVariantDrifts(previousSnapshot, currentSnapshot);

  // Should detect one new variant
  assert.equal(drifts.length, 1);
  assert.equal(drifts[0].driftType, 'NEW_VARIANT');
  assert.equal(drifts[0].previousFrequency, 0);
  assert.equal(drifts[0].currentFrequency, 1);
  assert.equal(drifts[0].previousProportion, 0);
  assert.equal(drifts[0].currentProportion, 0.5); // 1 out of 2 sequences
});

test('compareVariantDrifts detects absent variants', async () => {
  // Create previous snapshot with two behavior sequences
  const previousResult = {
    runId: 'previous',
    repository: { git: { head: 'previous-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
        transitions: [{
          action: { kind: 'link-navigation', text: 'Go' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
        }]
      },
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'button', role: 'button', text: 'Click', href: '/click' }],
        transitions: [{
          action: { kind: 'button', text: 'Click' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/click', state: 'success', text: 'Clicked' }
        }]
      }
    ],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  // Create current snapshot with only one behavior sequence (the click variant is absent)
  const currentResult = {
    runId: 'current',
    repository: { git: { head: 'current-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [{
      persona: 'guest',
      url: 'https://app.test/',
      state: 'neutral',
      text: 'Home',
      actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
      transitions: [{
        action: { kind: 'link-navigation', text: 'Go' },
        from: 'https://app.test/',
        status: 'observed',
        after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
      }]
    }],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const previousSnapshot = buildRegressionSnapshot(previousResult);
  const currentSnapshot = buildRegressionSnapshot(currentResult);

  const drifts = compareVariantDrifts(previousSnapshot, currentSnapshot);

  // Should detect one absent variant
  assert.equal(drifts.length, 1);
  assert.equal(drifts[0].driftType, 'OBSERVED_VARIANT_ABSENT');
  assert.equal(drifts[0].previousFrequency, 1);
  assert.equal(drifts[0].currentFrequency, 0);
  assert.equal(drifts[0].previousProportion, 0.5); // 1 out of 2 sequences
  assert.equal(drifts[0].currentProportion, 0);
});

test('compareVariantDrifts detects frequency changes', async () => {
  // Create previous snapshot with 2 instances of variant A, 1 of variant B
  const previousResult = {
    runId: 'previous',
    repository: { git: { head: 'previous-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      // Variant A - sequence 1
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
        transitions: [{
          action: { kind: 'link-navigation', text: 'Go' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
        }]
      },
      // Variant A - sequence 2 (same as sequence 1)
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
        transitions: [{
          action: { kind: 'link-navigation', text: 'Go' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
        }]
      },
      // Variant B
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'button', role: 'button', text: 'Click', href: '/click' }],
        transitions: [{
          action: { kind: 'button', text: 'Click' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/click', state: 'success', text: 'Clicked' }
        }]
      }
    ],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  // Create current snapshot with 1 instance of variant A, 2 of variant B
  const currentResult = {
    runId: 'current',
    repository: { git: { head: 'current-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      // Variant A - sequence 1
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
        transitions: [{
          action: { kind: 'link-navigation', text: 'Go' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
        }]
      },
      // Variant B - sequence 1
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'button', role: 'button', text: 'Click', href: '/click' }],
        transitions: [{
          action: { kind: 'button', text: 'Click' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/click', state: 'success', text: 'Clicked' }
        }]
      },
      // Variant B - sequence 2 (same as sequence 1)
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'button', role: 'button', text: 'Click', href: '/click' }],
        transitions: [{
          action: { kind: 'button', text: 'Click' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/click', state: 'success', text: 'Clicked' }
        }]
      }
    ],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const previousSnapshot = buildRegressionSnapshot(previousResult);
  const currentSnapshot = buildRegressionSnapshot(currentResult);

  const drifts = compareVariantDrifts(previousSnapshot, currentSnapshot);

  // Should detect frequency changes for both variants
  assert.equal(drifts.length, 2);

  // Check that we have both FREQUENCY_CHANGED drift types
  const frequencyChanges = drifts.filter(d => d.driftType === 'FREQUENCY_CHANGED');
  assert.equal(frequencyChanges.length, 2);

  // Check specific frequency changes
  const variantADrift = frequencyChanges.find(d =>
    d.sequenceSummary && d.sequenceSummary[0].action.includes('Go')
  );
  const variantBDrift = frequencyChanges.find(d =>
    d.sequenceSummary && d.sequenceSummary[0].action.includes('Click')
  );

  assert.ok(variantADrift);
  assert.ok(variantBDrift);

  // Variant A: went from 2→1 frequency
  assert.equal(variantADrift.previousFrequency, 2);
  assert.equal(variantADrift.currentFrequency, 1);
  assert.equal(variantADrift.previousProportion, 2/3);
  assert.equal(variantADrift.currentProportion, 1/3);

  // Variant B: went from 1→2 frequency
  assert.equal(variantBDrift.previousFrequency, 1);
  assert.equal(variantBDrift.currentFrequency, 2);
  assert.equal(variantBDrift.previousProportion, 1/3);
  assert.equal(variantBDrift.currentProportion, 2/3);
});

test('compareVariantDrifts returns deterministic output', async () => {
  // Create two snapshots with the same sequences but different ordering
  const result1 = {
    runId: 'result1',
    repository: { git: { head: 'head1' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
        transitions: [{
          action: { kind: 'link-navigation', text: 'Go' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
        }]
      },
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'button', role: 'button', text: 'Click', href: '/click' }],
        transitions: [{
          action: { kind: 'button', text: 'Click' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/click', state: 'success', text: 'Clicked' }
        }]
      }
    ],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const result2 = {
    runId: 'result2',
    repository: { git: { head: 'head2' } },
    authorization: { origin: 'https://app.test' },
    pages: [
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'button', role: 'button', text: 'Click', href: '/click' }],
        transitions: [{
          action: { kind: 'button', text: 'Click' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/click', state: 'success', text: 'Clicked' }
        }]
      },
      {
        persona: 'guest',
        url: 'https://app.test/',
        state: 'neutral',
        text: 'Home',
        actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
        transitions: [{
          action: { kind: 'link-navigation', text: 'Go' },
          from: 'https://app.test/',
          status: 'observed',
          after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
        }]
      }
    ],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const snapshot1 = buildRegressionSnapshot(result1);
  const snapshot2 = buildRegressionSnapshot(result2);

  // Get drifts in both orders
  const drifts12 = compareVariantDrifts(snapshot1, snapshot2);
  const drifts21 = compareVariantDrifts(snapshot2, snapshot1);

  // Should be identical (same sequences, just different order in input)
  assert.deepStrictEqual(drifts12, drifts21);

  // Should have no drifts since sequences are identical
  assert.equal(drifts12.length, 0);
});

test('compareVariantDrifts handles empty snapshots', async () => {
  const emptyResult = {
    runId: 'empty',
    repository: { git: { head: 'empty-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const snapshotWithData = {
    runId: 'with-data',
    repository: { git: { head: 'data-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [{
      persona: 'guest',
      url: 'https://app.test/',
      state: 'neutral',
      text: 'Home',
      actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
      transitions: [{
        action: { kind: 'link-navigation', text: 'Go' },
        from: 'https://app.test/',
        status: 'observed',
        after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
      }]
    }],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const emptySnapshot = buildRegressionSnapshot(emptyResult);
  const dataSnapshot = buildRegressionSnapshot(snapshotWithData);

  // Empty to data: should detect new variant
  let drifts = compareVariantDrifts(emptySnapshot, dataSnapshot);
  assert.equal(drifts.length, 1);
  assert.equal(drifts[0].driftType, 'NEW_VARIANT');
  assert.equal(drifts[0].previousFrequency, 0);
  assert.equal(drifts[0].currentFrequency, 1);

  // Data to empty: should detect absent variant
  drifts = compareVariantDrifts(dataSnapshot, emptySnapshot);
  assert.equal(drifts.length, 1);
  assert.equal(drifts[0].driftType, 'OBSERVED_VARIANT_ABSENT');
  assert.equal(drifts[0].previousFrequency, 1);
  assert.equal(drifts[0].currentFrequency, 0);
});

test('compareVariantDrifts works with identical snapshots', async () => {
  const result = {
    runId: 'test',
    repository: { git: { head: 'test-head' } },
    authorization: { origin: 'https://app.test' },
    pages: [{
      persona: 'guest',
      url: 'https://app.test/',
      state: 'neutral',
      text: 'Home',
      actions: [{ tag: 'a', role: 'link', text: 'Go', href: '/next' }],
      transitions: [{
        action: { kind: 'link-navigation', text: 'Go' },
        from: 'https://app.test/',
        status: 'observed',
        after: { url: 'https://app.test/next', state: 'success', text: 'Next Page' }
      }]
    }],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const snapshot1 = buildRegressionSnapshot(result);
  const snapshot2 = buildRegressionSnapshot(result); // Same input

  const drifts = compareVariantDrifts(snapshot1, snapshot2);

  // Should detect no drift between identical snapshots
  assert.equal(drifts.length, 0);
});
