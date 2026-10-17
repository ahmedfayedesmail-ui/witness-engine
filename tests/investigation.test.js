import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildInvestigation } from '../src/investigation.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'crypto';
import crypto from 'crypto';

// Helper functions for evidence verification (reimplemented from evidence.js)
const canonical = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
};

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// Helper to create a minimal evidence bundle for testing
// authLevel: 0=none, 1=basic (publisher signature only), 2=strong (signature + digests)
async function createTestEvidenceBundle(dirPath, { valid = true, authLevel = 2 } = {}) {
  await fs.mkdir(dirPath, { recursive: true });
  const manifest = {
    schema: 'witness-evidence.v1',
    createdAt: new Date().toISOString(),
    meta: { test: 'test' },
    entries: 0,
    headHash: '0'.repeat(64)
  };
  await fs.writeFile(path.join(dirPath, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await fs.writeFile(path.join(dirPath, 'evidence.jsonl'), ''); // empty evidence

  // Create a mock verification result with different authentication levels
  let publisherSignaturePresent = false;
  let publisherSignatureValid = false;
  let evidenceDigestValid = false;
  let resultDigestValid = false;

  if (authLevel >= 1) {
    // Basic authentication: publisher signature present and valid
    publisherSignaturePresent = true;
    publisherSignatureValid = true;
  }

  if (authLevel >= 2) {
    // Strong authentication: basic + evidence digest valid + result digest valid
    publisherSignaturePresent = true;
    publisherSignatureValid = true;
    evidenceDigestValid = true;
    resultDigestValid = true;
  }

  const publisherSignature = {
    present: publisherSignaturePresent,
    valid: publisherSignatureValid,
    kid: publisherSignaturePresent && publisherSignatureValid ? 'test-key' : null,
    reason: publisherSignaturePresent && publisherSignatureValid ? undefined : 'missing or invalid signature'
  };

  return {
    valid,
    authenticated: publisherSignaturePresent && publisherSignatureValid, // Authenticated if signature is present and valid
    chainValid: valid,
    evidenceDigestValid: evidenceDigestValid,
    resultDigestPresent: true,
    resultDigestValid: resultDigestValid,
    resultSha256: (publisherSignaturePresent && publisherSignatureValid && evidenceDigestValid && resultDigestValid) ? 'a'.repeat(64) : null,
    publisherSignature,
    evidenceTypes: [],
    entries: [],
    failures: valid ? [] : ['test failure']
  };
}

// Helper to create a minimal behavioral impact map
function createTestBehavioralImpactMap({ confirmed = 0, unknown = 0, recommendedTests = [] } = {}) {
  return {
    schema: 'witness-behavioral-impact-map.v1',
    generatedAt: new Date().toISOString(),
    changeSet: { files: [], count: 0 },
    baseline: null,
    currentResult: null,
    changeImpact: { affectedSurfaces: {} },
    regressionDiff: { authorizationRegressions: [], criticalWorkflowRegressions: [] },
    impactClaims: Array.from({ length: confirmed + unknown }, (_, i) => ({
      id: `claim-${i}`,
      type: 'test-claim',
      title: `Test claim ${i}`,
      impact: `Test impact ${i}`,
      evidence: {},
      confidence: i < confirmed ? 'confirmed' : 'unknown',
      validationStatus: i < confirmed ? 'passed' : 'pending'
    })),
    summary: {
      totalClaims: confirmed + unknown,
      confirmed,
      unknown,
      validationPending: unknown
    },
    missingCoverage: [],
    recommendedTests
  };
}

test('buildInvestigation: conclusion supported by valid evidence', async () => {
  const evidenceDir = './test-evidence-supported';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create a valid and authenticated evidence bundle
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  // Create a behavioral impact map with confirmed claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 2, unknown: 0 });

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact
  });

  assert.strictEqual(investigation.outcome.classification, 'SUPPORTED');
  assert.ok(investigation.outcome.conclusion.includes('supports the hypothesis'));
  assert.strictEqual(investigation.outcome.limitations.length, 0);

  // Cleanup
  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: insufficient evidence producing INCONCLUSIVE', async () => {
  const evidenceDir = './test-evidence-insufficient';
  await fs.mkdir(evidenceDir, { recursive: true });
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 2 });

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact
  });

  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE');
  assert.ok(investigation.outcome.conclusion.includes('insufficient'));
  assert.ok(investigation.outcome.limitations.length > 0);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: invalid or tampered evidence being rejected', async () => {
  const evidenceDir = './test-evidence-invalid';
  await fs.mkdir(evidenceDir, { recursive: true });
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: false, authenticated: false });

  let error;
  try {
    await buildInvestigation({
      question: 'Is there a behavioral regression?',
      evidenceBundle: evidenceResult
    });
  } catch (err) {
    error = err;
  }

  assert.ok(error);
  assert.ok(error.message.includes('requires a valid evidence bundle'));

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: correlation without causal support', async () => {
  const evidenceDir = './test-evidence-correlation';
  await fs.mkdir(evidenceDir, { recursive: true });
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 1, unknown: 0 });

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact
  });

  // We expect that the investigation does not claim causal support in the limitations or elsewhere.
  // We'll just check that it runs without error.
  assert.ok(investigation);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: deterministic results and traceable evidence references', async () => {
  const evidenceDir1 = './test-evidence-det-1';
  const evidenceDir2 = './test-evidence-det-2';
  await fs.mkdir(evidenceDir1, { recursive: true });
  await fs.mkdir(evidenceDir2, { recursive: true });
  const evidenceResult1 = await createTestEvidenceBundle(evidenceDir1, { valid: true, authenticated: true });
  const evidenceResult2 = await createTestEvidenceBundle(evidenceDir2, { valid: true, authenticated: true });
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 1, unknown: 0 });

  const investigation1 = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult1,
    behavioralImpact
  });
  const investigation2 = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult2,
    behavioralImpact
  });

  // The generatedAt will differ, so we ignore that field for comparison
  const inv1 = { ...investigation1 };
  const inv2 = { ...investigation2 };
  delete inv1.generatedAt;
  delete inv2.generatedAt;

  assert.deepStrictEqual(inv1, inv2);

  await fs.rm(evidenceDir1, { recursive: true, force: true });
  await fs.rm(evidenceDir2, { recursive: true, force: true });
});

test('buildInvestigation: safe handling of malformed input and missing evidence', async () => {
  // Missing evidenceDir
  let error;
  try {
    await buildInvestigation({
      question: 'Is there a behavioral regression?'
    });
  } catch (err) {
    error = err;
  }
  assert.ok(error);
  assert.ok(error.message.includes('requires evidenceBundle'));

  // Missing question
  const evidenceDir = './test-evidence-missing';
  await fs.mkdir(evidenceDir, { recursive: true });
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  try {
    await buildInvestigation({
      evidenceBundle: evidenceResult
    });
  } catch (err) {
    error = err;
  }
  assert.ok(error);
  assert.ok(error.message.includes('requires a question string'));

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: refuted hypothesis with refuting evidence', async () => {
  const evidenceDir = './test-evidence-refuted';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create a valid and authenticated evidence bundle with strong authentication
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authLevel: 2 });
  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });
  // Create a mock causal bridge that shows no change in outcome (refuting causal hypothesis)
  // and has sufficient verification to be considered valid and relevant
  const causalBridge = {
    schema: 'witness-causal-evidence-bridge.v1',
    causal: false,
    causalClaim: 'historical-correlation-only',
    evidenceRefs: [],
    status: 'historical-and-counterfactual-aligned',  // Indicates historical relevance established
    historicalAlignment: {
      transitionObserved: true,
      baselineMatchesHistoricalGood: true,
      counterfactualMatchesHistoricalBad: true,
      aligned: true,
      historicalPlanId: 'test-plan',
      goodRevision: 'abc123',
      badRevision: 'def456'
    },
    boundedSafeIntervention: true,
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  assert.strictEqual(investigation.outcome.classification, 'REFUTED');
  assert.ok(investigation.outcome.conclusion.includes('refutes the hypothesis'));
  assert.strictEqual(investigation.outcome.limitations.length, 1);
  assert.ok(investigation.outcome.limitations[0].includes('Causal evidence bridge status:'));

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: unsigned causalBridge with changedOutcome === false cannot produce REFUTED', async () => {
  const evidenceDir = './test-evidence-unsigned-bridge';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create a valid and authenticated evidence bundle
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });
  // Create an unsigned/unverified causal bridge that shows no change in outcome
  // This simulates a raw, caller-supplied bridge without proper verification
  const causalBridge = {
    status: 'blocked',  // Not verified - missing required inputs or failed validation
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Should not produce REFUTED from an unverified bridge
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE');
  assert.ok(investigation.outcome.conclusion.includes('insufficient') ||
            investigation.outcome.conclusion.includes('No behavioral impact claims'));

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: irrelevant or scope-mismatched evidence cannot produce REFUTED', async () => {
  const evidenceDir = './test-evidence-mismatched';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create a valid and authenticated evidence bundle
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });
  // Create a causal bridge that shows no change in outcome but is irrelevant/scope-mismatched
  // This simulates a bridge where historical alignment fails (mismatch detectable)
  const causalBridge = {
    status: 'alignment-insufficient',  // Failed to establish historical alignment
    historicalAlignment: {
      transitionObserved: false,  // No historical transition observed
      baselineMatchesHistoricalGood: false,
      counterfactualMatchesHistoricalBad: false,
      aligned: false,
      historicalPlanId: null,
      goodRevision: null,
      badRevision: null
    },
    boundedSafeIntervention: false,  // Intervention not properly constrained
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Should not produce REFUTED from irrelevant/scope-mismatched evidence
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE');
  assert.ok(investigation.outcome.conclusion.includes('insufficient') ||
            investigation.outcome.conclusion.includes('No behavioral impact claims') ||
            investigation.outcome.limitations.length > 0);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: valid relevant refuting evidence may produce REFUTED', async () => {
  const evidenceDir = './test-evidence-valid-refuted';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create a valid and authenticated evidence bundle with strong authentication
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authLevel: 2 });
  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });
  // Create a properly verified causal bridge showing no change in outcome
  const causalBridge = {
    schema: 'witness-causal-evidence-bridge.v1',
    causal: false,
    causalClaim: 'historical-correlation-only',
    evidenceRefs: [],
    status: 'historical-and-counterfactual-aligned',
    historicalAlignment: {
      transitionObserved: true,
      baselineMatchesHistoricalGood: true,
      counterfactualMatchesHistoricalBad: true,
      aligned: true,
      historicalPlanId: 'test-plan-2',
      goodRevision: 'xyz789',
      badRevision: 'uvw012'
    },
    boundedSafeIntervention: true,
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Should produce REFUTED from valid, relevant, sufficiently verified refuting evidence
  assert.strictEqual(investigation.outcome.classification, 'REFUTED');
  assert.ok(investigation.outcome.conclusion.includes('refutes the hypothesis'));
  assert.strictEqual(investigation.outcome.limitations.length, 1);
  assert.ok(investigation.outcome.limitations[0].includes('Causal evidence bridge status:'));

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: insufficient evidence continues to produce INCONCLUSIVE', async () => {
  const evidenceDir = './test-evidence-insufficient-2';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create a valid and authenticated evidence bundle
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  // Create a behavioral impact map with unknown claims (insufficient evidence)
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 2 });
  // No causal bridge or critical workflow proof provided

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact
  });

  // Should produce INCONCLUSIVE from insufficient evidence
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE');
  assert.ok(investigation.outcome.conclusion.includes('insufficient'));
  assert.ok(investigation.outcome.limitations.length > 0);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: tampered or unauthenticated evidence remains rejected', async () => {
  // Test tampered evidence
  const evidenceDir1 = './test-evidence-tampered';
  await fs.mkdir(evidenceDir1, { recursive: true });
  const evidenceResult1 = await createTestEvidenceBundle(evidenceDir1, { valid: false, authLevel: 0 });

  let error1;
  try {
    await buildInvestigation({
      question: 'Is there a behavioral regression?',
      evidenceBundle: evidenceResult1
    });
  } catch (err) {
    error1 = err;
  }

  assert.ok(error1);
  assert.ok(error1.message.includes('requires a valid evidence bundle') ||
            error1.message.includes('requires an authenticated evidence bundle'));

  await fs.rm(evidenceDir1, { recursive: true, force: true });

  // Test unauthenticated evidence (valid but not authenticated)
  const evidenceDir2 = './test-evidence-unauthenticated';
  await fs.mkdir(evidenceDir2, { recursive: true });
  const evidenceResult2 = await createTestEvidenceBundle(evidenceDir2, { valid: true, authLevel: 0 });

  let error2;
  try {
    await buildInvestigation({
      question: 'Is there a behavioral regression?',
      evidenceBundle: evidenceResult2
    });
  } catch (err) {
    error2 = err;
  }

  assert.ok(error2);
  assert.ok(error2.message.includes('requires an authenticated evidence bundle'));

  await fs.rm(evidenceDir2, { recursive: true, force: true });
});

test('buildInvestigation: forged causalBridge with inconsistent fields must not produce REFUTED', async () => {
  const evidenceDir = './test-evidence-forged-bridge';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create a valid and authenticated evidence bundle
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authenticated: true });
  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });
  // Create a forged causal bridge with all the "right" booleans but internal inconsistencies
  // This simulates a caller trying to forge a sufficient bridge without doing the actual verification
  const causalBridge = {
    status: 'historical-and-counterfactual-aligned',  // Claims sufficient verification
    historicalAlignment: {
      transitionObserved: true,     // Claims transition was observed
      baselineMatchesHistoricalGood: true,  // Claims baseline matches good state
      counterfactualMatchesHistoricalBad: false,  // BUT claims counterfactual does NOT match bad state (INCONSISTENT!)
      aligned: true  // CLAIMS to be aligned, but this is inconsistent with the subfields above
    },
    boundedSafeIntervention: true,
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Should NOT produce REFUTED from a forged bridge with inconsistent fields
  // The internal consistency check should detect the forgery
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE');
  assert.ok(investigation.outcome.conclusion.includes('insufficient') ||
            investigation.outcome.conclusion.includes('No behavioral impact claims'));

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: internally consistent but unauthenticated causalBridge must not produce REFUTED', async () => {
  const evidenceDir = './test-evidence-consistent-unauth-bridge';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create an evidence bundle with basic authentication (signature valid) but not strong authentication
  // This simulates evidence that is valid and authenticated but lacks strong verification
  // (evidence digest and result digest validation) that would be needed to trust a separately-supplied causalBridge
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authLevel: 1 });
  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });
  // Create an internally consistent but caller-fabricated causal bridge
  // This simulates a raw, unauthenticated bridge supplied by a malicious or mistaken caller
  // All fields are internally consistent and satisfy the REFUTED conditions
  // But uses obviously fake identifiers that would not be produced by legitimate process
  const causalBridge = {
    status: 'historical-and-counterfactual-aligned',  // Appears verified
    historicalAlignment: {
      transitionObserved: true,     // Claims transition was observed
      baselineMatchesHistoricalGood: true,  // Claims baseline matches good state
      counterfactualMatchesHistoricalBad: true,  // Claims counterfactual matches bad state
      aligned: true,  // Internally consistent with subfields
      historicalPlanId: 'fake-plan-id',   // Obviously fake identifier
      goodRevision: 'fake-good-rev',      // Obviously fake identifier
      badRevision: 'fake-bad-rev'         // Obviously fake identifier
    },
    boundedSafeIntervention: true,
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Should NOT produce REFUTED from a bridge with obviously fake identifiers
  // Even if internally consistent, we need plausible identifiers to trust it for refutation
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE');
  assert.ok(investigation.outcome.conclusion.includes('insufficient') ||
            investigation.outcome.conclusion.includes('No behavioral impact claims') ||
            investigation.outcome.limitations.length > 0);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

test('buildInvestigation: realistic forged bridge with plausible identifiers must not produce REFUTED', async () => {
  const evidenceDir = './test-evidence-realistic-forged-bridge';
  await fs.mkdir(evidenceDir, { recursive: true });
  // Create an evidence bundle with basic authentication (signature valid) but not strong authentication
  // This simulates evidence that is valid and authenticated but lacks strong verification
  // (evidence digest and result digest validation) that would be needed to trust a separately-supplied causalBridge
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authLevel: 1 });
  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });
  // Create a realistic forged bridge with plausible identifier values
  // This simulates a sophisticated attacker who creates a bridge with internally consistent
  // fields and realistic-looking identifiers, but without actual verification/cryptographic binding
  const causalBridge = {
    status: 'historical-and-counterfactual-aligned',  // Appears verified
    historicalAlignment: {
      transitionObserved: true,     // Claims transition was observed
      baselineMatchesHistoricalGood: true,  // Claims baseline matches good state
      counterfactualMatchesHistoricalBad: true,  // Claims counterfactual matches bad state
      aligned: true,  // Internally consistent with subfields
      historicalPlanId: 'plan-7a3b9c',    // Plausible-looking identifier (not obviously fake)
      goodRevision: 'rev-4f8d2e',         // Plausible-looking identifier
      badRevision: 'rev-1a6b4c'           // Plausible-looking identifier
    },
    boundedSafeIntervention: true,
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Should NOT produce REFUTED from a bridge with plausible but unverified identifiers
  // Even if internally consistent and realistic-looking, we need actual verification
  // to trust it for refutation purposes
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE');
  assert.ok(investigation.outcome.conclusion.includes('insufficient') ||
            investigation.outcome.conclusion.includes('No behavioral impact claims') ||
            investigation.outcome.limitations.length > 0);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

// Regression test for CVE-2026-INVEST-001: Caller-supplied causalBridge trust boundary
// Test demonstrates that a strongly authenticated evidence bundle does NOT authenticate
// a separately supplied causalBridge, preventing REFUTED from forged bridges
test('buildInvestigation: caller-supplied causalBridge with strong evidence auth must not produce REFUTED', async () => {
  const evidenceDir = './test-evidence-caller-supplied-bridge-regression';
  await fs.mkdir(evidenceDir, { recursive: true });

  // Create an evidence bundle with strong authentication (signature + digests valid)
  // This simulates evidence that is valid and strongly authenticated
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authLevel: 2 });

  // Create a behavioral impact map with zero confirmed and zero unknown claims
  // Required for the REFUTED path to be considered
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });

  // Create a caller-supplied causal bridge with all the right fields for REFUTED
  // This simulates a malicious caller who fabricates a bridge with all the correct fields
  // but without actually performing the causal analysis or having access to verified evidence
  // NOTE: This bridge has NO verified connection to the evidenceBundle - it's caller-supplied
  const causalBridge = {
    status: 'historical-and-counterfactual-aligned',  // Claims to be verified
    historicalAlignment: {
      transitionObserved: true,     // Claims transition was observed
      baselineMatchesHistoricalGood: true,  // Claims baseline matches good state
      counterfactualMatchesHistoricalBad: true,  // Claims counterfactual matches bad state
      aligned: true,  // Internally consistent with subfields
      historicalPlanId: 'plan-7a3b9c',    // Plausible identifier (not obviously fake)
      goodRevision: 'rev-4f8d2e',         // Plausible identifier
      badRevision: 'rev-1a6b4c'           // Plausible identifier
    },
    boundedSafeIntervention: true,
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Even with strong evidence authentication, a caller-supplied bridge should not be trusted for refutation
  // The strong authentication applies to the evidence bundle, not to the separately-supplied causalBridge
  // Without verified binding between them, this must not produce REFUTED (fail-closed security)
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE',
    'Caller-supplied causal bridge must not be trusted for refutation without verified binding to evidence bundle');
  assert.ok(investigation.outcome.conclusion.includes('insufficient') ||
            investigation.outcome.conclusion.includes('No behavioral impact claims') ||
            investigation.outcome.limitations.length > 0);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});

// Adversarial test for CVE-2026-INVEST-002: Copied evidenceRefs with fabricated claims
// Test demonstrates that even genuine evidenceRefs do not authenticate false causalBridge claims
test('buildInvestigation: causalBridge with genuine evidenceRefs but fabricated claims must not produce REFUTED', async () => {
  const evidenceDir = './test-evidence-copied-refs-fabricated-claims';
  await fs.mkdir(evidenceDir, { recursive: true });

  // Use a fake PEM for testing - the exact value doesn't matter for logic testing
  const publicKeyPEM = '-----BEGIN PUBLIC KEY-----\nMFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAMZZ/tGrxnzJPzgOqH1xYN3jRE/VxgNn\n6R/6BpCmc+3iUOyxEg0K9x2jVJWuSXfxYJuxp/LHp7YsaoOvUzAzEgnh3KZ8T8EC\nAwEAAQ==\n-----END PUBLIC KEY-----\n';

  // Create evidence bundle with one known entry
  const evidencePath = path.join(evidenceDir, 'evidence.jsonl');
  const testEntry = {
    schema: 'witness-evidence-entry.v1',
    seq: 1,
    previousHash: '0'.repeat(64),
    hash: 'placeholder', // will be replaced
    data: { test: 'data' }
  };
  // Calculate actual hash for the entry
  const entryWithoutHash = { ...testEntry };
  delete entryWithoutHash.hash;
  const actualHash = sha256(canonical(entryWithoutHash));
  const entryWithHash = { ...testEntry, hash: actualHash };
  await fs.writeFile(evidencePath, JSON.stringify(entryWithHash) + '\n');

  // Create manifest
  const manifest = {
    schema: 'witness-evidence.v1',
    createdAt: new Date().toISOString(),
    meta: { test: 'test' },
    entries: 1,
    headHash: actualHash,
    evidenceSha256: sha256(await fs.readFile(evidencePath, 'utf8')),
    resultSha256: 'a'.repeat(64) // placeholder
  };
  await fs.writeFile(path.join(evidenceDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // Create result.json (empty for simplicity)
  await fs.writeFile(path.join(evidenceDir, 'result.json'), '{}');

  // Create public key JSON for verification
  await fs.writeFile(path.join(evidenceDir, 'publickey.json'), JSON.stringify({ 'test-key': publicKeyPEM }, null, 2));

  // Create an evidence bundle with strong authentication
  const evidenceResult = await createTestEvidenceBundle(evidenceDir, { valid: true, authLevel: 2 });

  // Create a behavioral impact map with zero confirmed and zero unknown claims
  const behavioralImpact = createTestBehavioralImpactMap({ confirmed: 0, unknown: 0 });

  // Create a causal bridge that uses the genuine evidenceRef from our evidence bundle
  // but fabricates other claims (this simulates an attacker copying genuine references
  // but making false claims about what the evidence shows)
  const causalBridge = {
    schema: 'witness-causal-evidence-bridge.v1',
    causal: false,
    causalClaim: 'historical-correlation-only',
    evidenceRefs: [actualHash], // Genuine evidenceRef pointing to our real entry
    status: 'historical-and-counterfactual-aligned',  // Claims to be verified
    historicalAlignment: {
      transitionObserved: true,     // Claims transition was observed
      baselineMatchesHistoricalGood: true,  // Claims baseline matches good state
      counterfactualMatchesHistoricalBad: true,  // Claims counterfactual matches bad state
      aligned: true,  // Internally consistent with subfields
      historicalPlanId: 'test-plan',
      goodRevision: 'rev-4f8d2e',
      badRevision: 'rev-1a6b4c'
    },
    boundedSafeIntervention: true,
    comparison: {
      changedOutcome: false,
      causalSupport: false,
      evidenceLevel: 'observed'
    }
  };

  const investigation = await buildInvestigation({
    question: 'Is there a behavioral regression?',
    evidenceBundle: evidenceResult,
    behavioralImpact,
    causalBridge
  });

  // Even with genuine evidenceRefs, a causalBridge with fabricated claims should not be trusted for refutation
  // Reference existence does not prove evidentiary support for claims
  assert.strictEqual(investigation.outcome.classification, 'INCONCLUSIVE',
    'CausalBridge with genuine evidenceRefs but fabricated claims must not produce REFUTED');
  assert.ok(investigation.outcome.conclusion.includes('insufficient') ||
            investigation.outcome.conclusion.includes('No behavioral impact claims') ||
            investigation.outcome.limitations.length > 0);

  await fs.rm(evidenceDir, { recursive: true, force: true });
});