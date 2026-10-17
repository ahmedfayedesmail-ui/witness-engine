import { buildChangeImpact } from './change-impact.js';
import { buildBehavioralImpactMap } from './behavioral-impact-map.js';
import fs from 'node:fs/promises';
import path from 'node:path';

export const TEST_PRIORITIZATION_SCHEMA = 'witness-test-prioritization.v1';

/**
 * Infer component name from test file path using naming conventions.
 * Maps test files to the components they likely test.
 * @param {string} testFilePath - Path to test file
 * @returns {string|null} - Inferred component name or null if cannot be determined
 */
function inferComponentFromTestFile(testFilePath) {
  const fileName = path.basename(testFilePath);

  // Handle common test file naming patterns
  if (fileName.endsWith('.test.js')) {
    const baseName = fileName.slice(0, -8); // Remove '.test.js'

    // Map test file names to component names
    const testToComponentMap = {
      'behavioral-impact-map': 'behavioral-impact-map',
      'investigation': 'investigation',
      'causal-evidence-bridge': 'causal-evidence-bridge',
      'aligned-causal-proof': 'aligned-causal-proof',
      'persona-collision': 'persona-collision',
      'compatibility-contract': 'compatibility-contract',
      'release-gate-regression': 'release-gate',
      'release-decision-proof': 'release-decision-proof',
      'release-enforcement': 'release-enforcement',
      'deep-behavioral-rnd': 'deep-behavioral',
      'deep-behavior-case': 'deep-behavior-case',
      'evidence': 'evidence',
      'evidence-authenticity': 'evidence-signing',
      'historical-replay-window': 'historical-replay',
      'behavior': 'behavior',
      'proof-report': 'proof-report',
      'proof-execution': 'proof-execution',
      'proof-intake': 'proof-intake',
      'proof-engagement': 'proof-engagement',
      'proof-friction': 'proof-friction',
      'proof-pack': 'proof-pack',
      'public-proof-feed': 'public-proof-feed',
      'license': 'license',
      'license-authority': 'license-authority',
      'value-proof': 'value-proof',
      'protection-engine': 'protection-engine',
      'navigation-boundary': 'navigation-boundary',
      'scanner': 'scanner',
      'repository': 'repository',
      'doctor': 'doctor',
      'onboarding': 'onboarding',
      'billing-contract': 'billing-contract',
      'billing-fulfillment': 'billing-fulfillment',
      'lemon-squeezy-adapter': 'lemon-squeezy-adapter',
      'lemon-fulfillment-integration': 'lemon-fulfillment-integration',
      'lemon-squeezy-checkout': 'lemon-squeezy-checkout',
      'lemon-squeezy-live-preflight': 'lemon-squeezy-live-preflight',
      'lemon-squeezy-webhook-handler': 'lemon-squeezy-webhook-handler',
      'stripe-billing-adapter': 'stripe-billing-adapter',
      'stripe-lease-orchestration': 'stripe-lease-orchestration',
      'api-scan': 'api-scan',
      'business-truth': 'business-truth',
      'business-truth-drafts': 'business-truth-drafts',
      'contracts': 'contracts',
      'contradictions': 'contradictions',
      'detectors': 'detectors',
      'entitlements': 'entitlements',
      'identity-observation': 'identity-observation',
      'intelligence-gate': 'intelligence-gate',
      'memory': 'memory',
      'owner-auth-manual-override': 'owner-auth-manual-override',
      'owner-authority-chain': 'owner-authority-chain',
      'proof-report-cli': 'proof-report-cli',
      'proof-execution-cli': 'proof-execution-cli',
      'proof-intake-cli': 'proof-intake-cli',
      'proof-engagement-cli': 'proof-engagement-cli',
      'proof-friction-cli': 'proof-friction-cli',
      'proof-pack-cli': 'proof-pack-cli',
      'public-commercial-security': 'public-commercial-security',
      'real-world-corpus': 'real-world-corpus',
      'real-world-repeatability': 'real-world-repeatability',
      'real-world-repeatability-cli': 'real-world-repeatability-cli',
      'regression-memory': 'regression-memory',
      'report': 'report',
      'site-pricing': 'site-pricing',
      'value-proof-cli': 'value-proof-cli'
    };

    // Check for exact match first
    if (testToComponentMap[baseName]) {
      return testToComponentMap[baseName];
    }

    // Handle special cases and variations
    if (baseName.includes('behavioral-impact')) {
      return 'behavioral-impact-map';
    }
    if (baseName.includes('investigation')) {
      return 'investigation';
    }
    if (baseName.includes('causal')) {
      if (baseName.includes('bridge')) {
        return 'causal-evidence-bridge';
      }
      return 'aligned-causal-proof';
    }
    if (baseName.includes('persona') && baseName.includes('collision')) {
      return 'persona-collision';
    }
    if (baseName.includes('compatibility')) {
      return 'compatibility-contract';
    }
    if (baseName.includes('release')) {
      if (baseName.includes('gate')) {
        return 'release-gate';
      }
      if (baseName.includes('decision')) {
        return 'release-decision-proof';
      }
      if (baseName.includes('enforcement')) {
        return 'release-enforcement';
      }
    }
    if (baseName.includes('deep')) {
      if (baseName.includes('case')) {
        return 'deep-behavior-case';
      }
      if (baseName.includes('behavioral')) {
        return 'deep-behavioral';
      }
    }
    if (baseName.includes('historical') && baseName.includes('replay')) {
      return 'historical-replay';
    }
    if (baseName.includes('evidence')) {
      if (baseName.includes('authenticity')) {
        return 'evidence-signing';
      }
      return 'evidence';
    }
    if (baseName.includes('proof')) {
      if (baseName.includes('report')) {
        return 'proof-report';
      }
      if (baseName.includes('execution')) {
        return 'proof-execution';
      }
      if (baseName.includes('intake')) {
        return 'proof-intake';
      }
      if (baseName.includes('engagement')) {
        return 'proof-engagement';
      }
      if (baseName.includes('friction')) {
        return 'proof-friction';
      }
      if (baseName.includes('pack')) {
        return 'proof-pack';
      }
    }
    if (baseName.includes('license')) {
      if (baseName.includes('authority')) {
        return 'license-authority';
      }
      return 'license';
    }
    if (baseName.includes('value')) {
      return 'value-proof';
    }
    if (baseName.includes('protection')) {
      return 'protection-engine';
    }
    if (baseName.includes('navigation')) {
      return 'navigation-boundary';
    }
    if (baseName.includes('scanner')) {
      return 'scanner';
    }
  }

  return null;
}

/**
 * Build test prioritization based on change impact and behavioral impact.
 * @param {Object} options - Options object
 * @param {string[]} options.changedFiles - List of changed file paths
 * @param {Object} options.repository - Repository object (optional)
 * @param {Object} options.stateModel - Current state model (optional)
 * @param {Object} options.baseline - Baseline regression memory object (required for behavioral impact)
 * @param {Object} options.currentResult - Current scan result object (required for behavioral impact)
 * @param {string[]} options.testFiles - List of test file paths to prioritize (optional, defaults to all tests in tests/ directory)
 * @returns {Promise<Object>} Test prioritization artifact
 */
export async function buildTestPrioritization({
  changedFiles = [],
  repository = null,
  stateModel = null,
  baseline = null,
  currentResult = null,
  testFiles = null
} = {}) {
  // Validate required inputs
  if (!Array.isArray(changedFiles)) {
    throw new Error('Test prioritization requires changedFiles array');
  }

  if (!baseline) {
    throw new Error('Test prioritization requires baseline regression memory for behavioral impact analysis');
  }

  if (!currentResult) {
    throw new Error('Test prioritization requires current scan result for behavioral impact analysis');
  }

  // Step 1: Analyze change impact
  const changeImpact = buildChangeImpact({
    changedFiles,
    repository,
    stateModel
  });

  // Step 2: Build behavioral impact map
  const behavioralImpact = await buildBehavioralImpactMap({
    changedFiles,
    repository,
    stateModel,
    baseline,
    currentResult
  });

  // Step 3: Discover test files if not provided
  let discoveredTestFiles = [];
  if (testFiles && Array.isArray(testFiles)) {
    discoveredTestFiles = [...new Set(testFiles.map(String).filter(Boolean))];
  } else {
    // Auto-discover test files in tests/ directory
    try {
      const testDir = path.join(process.cwd(), 'tests');
      const files = await fs.readdir(testDir);
      discoveredTestFiles = files
        .filter(file => file.endsWith('.test.js'))
        .map(file => path.join(testDir, file));
    } catch (err) {
      // If tests directory doesn't exist or can't be read, continue with empty list
      discoveredTestFiles = [];
    }
  }

  // Step 4: Map test files to components
  const testComponentMap = new Map();
  const unmappedTests = [];

  for (const testFile of discoveredTestFiles) {
    const component = inferComponentFromTestFile(testFile);
    if (component) {
      if (!testComponentMap.has(component)) {
        testComponentMap.set(component, []);
      }
      testComponentMap.get(component).push(testFile);
    } else {
      unmappedTests.push(testFile);
    }
  }

  // Step 5: Calculate risk scores for each test
  const testPriorities = [];

  // Get behaviorally impacted components from impact claims
  const impactedComponents = new Set();
  for (const claim of behavioralImpact.impactClaims || []) {
    if (claim.confidence === 'confirmed' || claim.confidence === 'likely') {
      // Extract component from claim (format: "component" or "workflow.component")
      const componentMatch = claim.component.match(/^([^.]+)(?:\.(.+))?$/);
      if (componentMatch) {
        impactedComponents.add(componentMatch[1]);
      }
    }
  }

  // Get changed surfaces from change impact
  const changedSurfaces = new Set(Object.keys(changeImpact.affectedSurfaces || {}));

  // Score each test file
  for (const testFile of discoveredTestFiles) {
    const component = inferComponentFromTestFile(testFile);

    // Base score
    let riskScore = 0;
    const reasons = [];

    // Factor 1: Test covers a changed component (from change impact)
    if (component && changedSurfaces.has(component)) {
      riskScore += 30;
      reasons.append(`Tests changed component: ${component}`);
    }

    // Factor 2: Test covers a behaviorally impacted component
    if (component && impactedComponents.has(component)) {
      riskScore += 40;
      reasons.append(`Tests behaviorally impacted component: ${component}`);
    }

    // Factor 3: Test covers both changed and impacted component (synergy bonus)
    if (component && changedSurfaces.has(component) && impactedComponents.has(component)) {
      riskScore += 20; // Bonus for double impact
      reasons.append(`Tests component that is both changed and behaviorally impacted`);
    }

    // Factor 4: Test file itself was changed
    if (changedFiles.some(changedFile =>
      path.resolve(changedFile) === path.resolve(testFile) ||
      path.relative(process.cwd(), changedFile) === path.relative(process.cwd(), testFile) ||
      changedFile === testFile
    )) {
      riskScore += 25;
      reasons.append(`Test file was directly changed`);
    }

    // Ensure score is in valid range
    riskScore = Math.min(100, Math.max(0, riskScore));

    // Determine risk band
    let riskBand = 'low';
    if (riskScore >= 70) {
      riskBand = 'high';
    } else if (riskScore >= 35) {
      riskBand = 'medium';
    }

    testPriorities.push({
      testFile: path.relative(process.cwd(), testFile),
      component: component || 'unknown',
      riskScore,
      riskBand,
      reasons: reasons.length > 0 ? reasons : ['No specific risk factors identified'],
      // Indicate data limitations
      limitations: {
        historicalTestData: 'unavailable', // We don't have test history
        testComponentMapping: component ? 'inferred' : 'unavailable' // Based on naming convention
      }
    });
  }

  // Sort by risk score descending (highest risk first), then by test file name for tie-breaking
  testPriorities.sort((a, b) => {
    if (a.riskScore !== b.riskScore) {
      return b.riskScore - a.riskScore; // Descending
    }
    return a.testFile.localeCompare(b.testFile); // Alphabetical for tie-breaking
  });

  // Summary statistics
  const highRiskCount = testPriorities.filter(t => t.riskBand === 'high').length;
  const mediumRiskCount = testPriorities.filter(t => t.riskBand === 'medium').length;
  const lowRiskCount = testPriorities.filter(t => t.riskBand === 'low').length;

  return {
    schema: TEST_PRIORITIZATION_SCHEMA,
    generatedAt: new Date().toISOString(),
    changeImpact,
    behavioralImpactSummary: {
      totalClaims: behavioralImpact.summary.totalClaims,
      confirmed: behavioralImpact.summary.confirmed,
      likely: behavioralImpact.summary.likely,
      unknown: behavioralImpact.summary.unknown
    },
    testPriorities,
    summary: {
      totalTests: testPriorities.length,
      highRisk: highRiskCount,
      mediumRisk: mediumRiskCount,
      lowRisk: lowRiskCount,
      unmappedTests: unmappedTests.map(t => path.relative(process.cwd(), t))
    },
    // Explicitly state limitations
    limitations: {
      historicalTestFrequency: 'Not available - system does not track historical test execution results',
      testToComponentMapping: 'Inferred from file naming conventions - explicit mapping not available',
      changeImpactAnalysis: 'Available',
      behavioralImpactAnalysis: 'Available'
    }
  };
}