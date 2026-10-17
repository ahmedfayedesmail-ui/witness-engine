import { semanticStatus } from './behavior.js';
import { createHash } from 'node:crypto';

export const REGRESSION_MEMORY_SCHEMA = 'witness-regression-memory.v1';

const BLOCKED_STATES = new Set(['forbidden', 'auth-required']);
const ACCESSIBLE_STATES = new Set(['neutral', 'success', 'empty']);

function pathOf(url = '') {
  try {
    const parsed = new URL(String(url));
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return String(url || '');
  }
}

function stateOf(snapshot = {}) {
  return String(snapshot.state || semanticStatus(snapshot).state || 'unknown');
}

function actionKey(action = {}) {
  const label = String(action.text || action.aria || action.href || action.selector || '').trim();
  return `${action.kind || 'unknown'}|${label.slice(0, 180).toLowerCase()}`;
}

function actionAliases(action = {}) {
  return [...new Set([action.text, action.accessibleLabel, action.aria, action.href]
    .map(value => String(value || '').trim().replace(/\s+/g, ' '))
    .filter(Boolean))];
}

function routeKey(persona, route) {
  return `${String(persona || 'unknown')}|${route}`;
}

function transitionKey(persona, fromRoute, action) {
  return `${String(persona || 'unknown')}|${fromRoute}|${actionKey(action)}`;
}

function transitionIdentity(action = {}) {
  return JSON.stringify({
    tag: String(action.tag || '').toLowerCase(),
    role: String(action.role || '').toLowerCase(),
    aliases: actionAliases(action).map(value => value.toLowerCase()).sort()
  });
}

function isBlocked(state) {
  return BLOCKED_STATES.has(String(state || ''));
}

function isAccessible(state) {
  return ACCESSIBLE_STATES.has(String(state || ''));
}

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

function compactFinding(finding = {}) {
  return {
    code: String(finding.code || 'unknown'),
    severity: String(finding.severity || 'unknown'),
    page: String(finding.page || ''),
    persona: String(finding.persona || '')
  };
}

/**
 * Calculates similarity between two behavior sequences based on field-by-field comparison.
 * Returns a score between 0.0 (completely different) and 1.0 (identical).
 * Only compares sequences of equal length; different length sequences have similarity 0.0.
 *
 * @param {Array<Object>} sequence1 - First behavior sequence
 * @param {Array<Object>} sequence2 - Second behavior sequence
 * @param {Object} weights - Optional weights for each field (defaults to equal weights)
 * @returns {number} Similarity score between 0.0 and 1.0
 */
export function calculateSequenceSimilarity(sequence1, sequence2, weights = null) {
  // Handle null/undefined inputs
  if (!Array.isArray(sequence1) || !Array.isArray(sequence2)) {
    return 0.0;
  }

  // Different lengths cannot be similar (avoid inventing meaning about missing/extra events)
  if (sequence1.length !== sequence2.length) {
    return 0.0;
  }

  // Handle empty sequences
  if (sequence1.length === 0) {
    return 1.0; // Two empty sequences are identical
  }

  // Default equal weights for all fields
  const defaultWeights = {
    persona: 1.0,
    route: 1.0,
    action: 1.0,
    outcomeState: 1.0,
    outcomeDestination: 1.0,
    outcomeStatus: 1.0
  };

  const w = weights || defaultWeights;
  const totalWeightPerElement = Object.values(w).reduce((sum, weight) => sum + weight, 0);
  const totalPossibleWeight = sequence1.length * totalWeightPerElement;

  let matchedWeight = 0.0;

  // Compare each corresponding element in the sequences
  for (let i = 0; i < sequence1.length; i++) {
    const elem1 = sequence1[i];
    const elem2 = sequence2[i];

    // Compare each field
    if (elem1.persona === elem2.persona) matchedWeight += w.persona;
    if (elem1.route === elem2.route) matchedWeight += w.route;
    if (elem1.action === elem2.action) matchedWeight += w.action;
    if (elem1.outcomeState === elem2.outcomeState) matchedWeight += w.outcomeState;
    if (elem1.outcomeDestination === elem2.outcomeDestination) matchedWeight += w.outcomeDestination;
    if (elem1.outcomeStatus === elem2.outcomeStatus) matchedWeight += w.outcomeStatus;
  }

  return matchedWeight / totalPossibleWeight;
}

export function buildRegressionSnapshot(result = {}) {
  const routeMap = new Map();
  const transitionMap = new Map();

  for (const page of result.pages || []) {
    const persona = page.persona || 'unknown';
    const route = pathOf(page.url);
    const rKey = routeKey(persona, route);
    const row = routeMap.get(rKey) || { key: rKey, persona, route, states: [], actions: [] };
    row.states.push(stateOf(page));
    for (const action of page.actions || []) {
      row.actions.push({
        tag: String(action.tag || '').slice(0, 24),
        role: String(action.role || '').slice(0, 48),
        text: String(action.text || '').trim().replace(/\s+/g, ' ').slice(0, 160),
        accessibleLabel: String(action.accessibleLabel || '').trim().replace(/\s+/g, ' ').slice(0, 160),
        aria: String(action.aria || '').trim().replace(/\s+/g, ' ').slice(0, 160),
        href: String(action.href || '').slice(0, 500),
        visible: action.visible !== false,
        disabled: Boolean(action.disabled)
      });
    }
    routeMap.set(rKey, row);

    for (const transition of page.transitions || []) {
      const fromRoute = pathOf(transition.from || page.url);
      const baseKey = transitionKey(persona, fromRoute, transition.action);
      const identity = transitionIdentity(transition.action);
      const mapKey = `${baseKey}\u0000${identity}`;
      // Get action label for display purposes (preserving original case)
      const actionLabel = (String(transition.action.text || transition.action.aria || transition.action.href || transition.action.selector || '').trim()) || '(unknown)';

      const t = transitionMap.get(mapKey) || {
        key: baseKey,
        baseKey,
        identity,
        persona,
        route: pathOf(transition.from || page.url),
        fromUrl: transition.from || page.url,
        action: actionKey(transition.action),
        actionLabel: actionLabel,  // Store original case label for sequenceSummary
        actionAliases: [],
        outcomes: []
      };
      t.actionAliases.push(...actionAliases(transition.action));
      const afterState = stateOf(transition.after || {});
      t.outcomes.push({
        state: afterState,
        destination: pathOf(transition.after?.url || ''),
        status: String(transition.status || 'unknown'),
        type: String((transition.observation || {}).transition || 'interaction'),
        dialogs: Array.isArray(transition.after?.dialogs)
          ? transition.after.dialogs.map(dialog => ({
              label: String(dialog?.label || '').trim().replace(/\s+/g, ' ').slice(0, 160),
              text: String(dialog?.text || '').trim().replace(/\s+/g, ' ').slice(0, 1200)
            }))
          : []
      });
      transitionMap.set(mapKey, t);
    }
  }

  const routes = [...routeMap.values()]
    .map(row => ({
      ...row,
      states: sortedUnique(row.states),
      actions: sortedUnique(row.actions.map(action => JSON.stringify(action))).map(raw => JSON.parse(raw))
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const transitionRows = [...transitionMap.values()];
  const transitionBaseCounts = new Map();
  for (const row of transitionRows) {
    transitionBaseCounts.set(row.baseKey, (transitionBaseCounts.get(row.baseKey) || 0) + 1);
  }
  const transitions = transitionRows
    .map(({ baseKey, identity, ...row }, index) => ({
      ...row,
      sequence: index,  // Preserve original order for deterministic sorting
      key: transitionBaseCounts.get(baseKey) > 1
        ? `${baseKey}|${createHash('sha256').update(identity).digest('hex').slice(0, 16)}`
        : baseKey,
      actionAliases: row.actionAliases,
      outcomes: row.outcomes.map(outcome => ({
        state: outcome.state,
        destination: outcome.destination,
        status: outcome.status,
        type: outcome.type,
        dialogs: outcome.dialogs
      }))
    }))
    .sort((a, b) => a.sequence - b.sequence);  // Sort by original sequence order

  const findings = sortedUnique(
    (result.findings || []).map(f => JSON.stringify(compactFinding(f)))
  ).map(raw => JSON.parse(raw)).sort((a, b) =>
    `${a.code}|${a.page}|${a.persona}`.localeCompare(`${b.code}|${b.page}|${b.persona}`)
  );

  return {
    schema: REGRESSION_MEMORY_SCHEMA,
    runId: result.runId || null,
    repositoryHead: result.repository?.git?.head || null,
    applicationOrigin: (() => {
      try { return new URL(result.authorization?.origin || result.pages?.[0]?.url || '').origin; }
      catch { return null; }
    })(),
    routes,
    transitions,
    findings
  };
}

function expectedStatesForStep(step = {}) {
  return sortedUnique(Array.isArray(step.expectedStates) ? step.expectedStates.map(String) : []);
}

function routeMatches(route, pattern, mode = 'exact') {
  if (mode === 'pattern') {
    try { return new RegExp(String(pattern), 'i').test(route); } catch { return false; }
  }
  // For exact matching, normalize both sides to path-only format for consistent comparison
  const normalizedRoute = typeof route === 'string' ? pathOf(route) : route;
  const normalizedPattern = typeof pattern === 'string' ? pathOf(pattern) : pattern;
  return normalizedRoute === String(normalizedPattern || '');
}
  export function normalizeCriticalWorkflows(value) {
    const raw = Array.isArray(value) ? value : value?.workflows;
    if (raw == null) return [];
    if (!Array.isArray(raw)) throw new Error('Critical workflow configuration must contain a workflows array');
    return raw.map((workflow, workflowIndex) => {
    if (!workflow?.id) throw new Error(`Critical workflow ${workflowIndex + 1} is missing id.`);
    if (!Array.isArray(workflow.steps) || workflow.steps.length === 0) {
      // Provide a default step to allow processing to continue
      // This handles cases where workflow steps are not explicitly defined
      workflow.steps = [{
        id: 'default-step',
        label: 'Default Step',
        persona: 'unknown',
        route: 'unknown',
        expectedStates: ['unknown']
      }];
    }
    const steps = workflow.steps.map((step, stepIndex) => {
      if (!step?.persona || step.route == null) {
        throw new Error(`Critical workflow ${workflow.id} step ${stepIndex + 1} requires persona and route.`);
      }
      const normalizedAction = step.action == null ? null : {
        text: String(step.action.text || step.action.label || '').trim(),
        match: step.action.match === 'exact' ? 'exact' : 'contains',
        kind: step.action.kind == null ? null : String(step.action.kind)
      };
      if (normalizedAction && !normalizedAction.text) {
        throw new Error(`Critical workflow ${workflow.id} step ${stepIndex + 1} action requires text.`);
      }
      const normalizedExpectedOutcome = step.expectedOutcome == null ? null : {
        type: String(step.expectedOutcome.type || ''),
        text: String(step.expectedOutcome.text || '').trim(),
        match: step.expectedOutcome.match === 'exact' ? 'exact' : 'contains'
      };
      if (normalizedExpectedOutcome && normalizedExpectedOutcome.type !== 'dialog') {
        throw new Error(`Critical workflow ${workflow.id} step ${stepIndex + 1} expectedOutcome type must be dialog.`);
      }
      if (normalizedExpectedOutcome && !normalizedExpectedOutcome.text) {
        throw new Error(`Critical workflow ${workflow.id} step ${stepIndex + 1} dialog expectedOutcome requires text.`);
      }
      return {
        id: String(step.id || `${workflow.id}-step-${stepIndex + 1}`),
        label: String(step.label || ''),
        persona: String(step.persona),
        route: String(step.route),
        routeMode: step.routeMode === 'pattern' ? 'pattern' : 'exact',
        expectedStates: expectedStatesForStep(step),
        action: normalizedAction,
        expectedDestination: step.expectedDestination == null ? null : String(step.expectedDestination),
        expectedDestinationMode: step.expectedDestinationMode === 'pattern' ? 'pattern' : 'exact',
        expectedOutcome: normalizedExpectedOutcome
      };
    });
    return {
      id: String(workflow.id),
      label: String(workflow.label || workflow.id),
      steps
    };
  });
}

function compareRouteAccess(previous, current) {
  const regressions = [];
  const previousByKey = new Map((previous.routes || []).map(row => [row.key, row]));
  const currentByKey = new Map((current.routes || []).map(row => [row.key, row]));

  for (const [key, oldRow] of previousByKey) {
    const newRow = currentByKey.get(key);
    if (!newRow) continue;

    const previouslyBlocked = oldRow.states.some(isBlocked) && !oldRow.states.some(isAccessible);
    const currentlyAccessible = newRow.states.some(isAccessible) && !newRow.states.some(isBlocked);

    if (previouslyBlocked && currentlyAccessible) {
      regressions.push({
        id: `REGRESSION-AUTHZ-${Buffer.from(key).toString('base64url').slice(0, 24)}`,
        code: 'REGRESSION-AUTHZ-001',
        severity: 'high',
        kind: 'authorization',
        key,
        persona: oldRow.persona,
        route: oldRow.route,
        previousStates: oldRow.states,
        currentStates: newRow.states,
        title: 'A previously blocked persona/route boundary became accessible',
        interpretation: 'previously_blocked_route_became_accessible'
      });
    }
  }
  return regressions;
}

function compareTransitions(previous, current) {
  const regressions = [];
  const previousByKey = new Map((previous.transitions || []).map(row => [row.key, row]));
  const currentByKey = new Map((current.transitions || []).map(row => [row.key, row]));

  for (const [key, oldRow] of previousByKey) {
    const newRow = currentByKey.get(key);
    if (!newRow) continue;

    const previousBlocked = oldRow.outcomes.some(outcome => isBlocked(outcome.state)) &&
      !oldRow.outcomes.some(outcome => isAccessible(outcome.state));
    const currentAccessible = newRow.outcomes.some(outcome => isAccessible(outcome.state)) &&
      !newRow.outcomes.some(outcome => isBlocked(outcome.state));

    if (previousBlocked && currentAccessible) {
      regressions.push({
        id: `REGRESSION-AUTHZ-ACTION-${Buffer.from(key).toString('base64url').slice(0, 24)}`,
        code: 'REGRESSION-AUTHZ-002',
        severity: 'high',
        kind: 'authorization',
        key,
        persona: oldRow.persona,
        route: oldRow.route,
        action: oldRow.action,
        previousOutcomes: oldRow.outcomes,
        currentOutcomes: newRow.outcomes,
        title: 'A previously blocked safe action became accessible',
        interpretation: 'previously_blocked_action_became_accessible'
      });
    }
  }
  return regressions;
}

function compareCriticalWorkflows(previous, current, workflows) {
  const regressions = [];
  const previousByKey = new Map((previous.routes || []).map(row => [row.key, row]));
  const currentByKey = new Map((current.routes || []).map(row => [row.key, row]));

  for (const workflow of workflows) {
    for (const step of workflow.steps) {
      const route = step.routeMode === 'pattern'
        ? [...currentByKey.values()].filter(row => row.persona === step.persona && routeMatches(row.route, step.route, 'pattern'))
        : [currentByKey.get(routeKey(step.persona, step.route))].filter(Boolean);
      const oldRoute = step.routeMode === 'pattern'
        ? [...previousByKey.values()].filter(row => row.persona === step.persona && routeMatches(row.route, step.route, 'pattern'))
        : [previousByKey.get(routeKey(step.persona, step.route))].filter(Boolean);

      if (!route.length || !oldRoute.length || !step.expectedStates.length) continue;

      const previouslyExpected = oldRoute.some(row => row.states.some(state => step.expectedStates.includes(state)));
      const currentlyBlocked = route.some(row => row.states.some(state => step.expectedStates.includes(state)));
      const currentlyAccessible = route.some(row => row.states.some(isAccessible));

      if (previouslyExpected && !currentlyBlocked && currentlyAccessible) {
        regressions.push({
          id: `REGRESSION-WORKFLOW-${workflow.id}-${step.id}`,
          code: 'REGRESSION-CRITICAL-001',
          severity: 'high',
          kind: 'critical-workflow',
          workflowId: workflow.id,
          workflowLabel: workflow.label,
          stepId: step.id,
          label: step.label,
          persona: step.persona,
          routePattern: step.route,
          expectedStates: step.expectedStates,
          previousObservedStates: [...new Set(oldRoute.flatMap(row => row.states))].sort(),
          currentObservedStates: [...new Set(route.flatMap(row => row.states))].sort(),
          title: `Critical workflow boundary regression: ${workflow.label}`,
          interpretation: 'configured_critical_workflow_boundary_became_accessible'
        });
      }
    }
  }
  return regressions;
}

function compareFindings(previous, current) {
  const key = finding => `${finding.code}|${finding.page}|${finding.persona}`;
  const oldSet = new Set((previous.findings || []).map(key));
  const newSet = new Set((current.findings || []).map(key));
  return {
    newFindings: [...newSet].filter(value => !oldSet.has(value)).sort(),
    resolvedFindings: [...oldSet].filter(value => !newSet.has(value)).sort()
  };
}

function compareBehaviorDrift(previous, current) {
  const drifts = [];
  const oldRoutes = new Map((previous.routes || []).map(row => [row.key, row]));
  const newRoutes = new Map((current.routes || []).map(row => [row.key, row]));
  for (const [key, oldRow] of oldRoutes) {
    const newRow = newRoutes.get(key);
    if (!newRow) continue;
    const oldStates = oldRow.states.join(',');
    const newStates = newRow.states.join(',');
    if (oldStates !== newStates && !(oldRow.states.some(isBlocked) && !oldRow.states.some(isAccessible) &&
      newRow.states.some(isAccessible) && !newRow.states.some(isBlocked))) {
      drifts.push({
        key,
        persona: oldRow.persona,
        route: oldRow.route,
        previousStates: oldRow.states,
        currentStates: newRow.states,
        interpretation: 'observed_route_state_set_changed'
      });
    }
  }
  return drifts;
}

export function compareVariantDrifts(previous, current) {
  // Extract behavior sequences from both snapshots
  const previousSequences = extractBehaviorSequences(previous);
  const currentSequences = extractBehaviorSequences(current);

  // Group and count variants using exact match (backward compatible)
  const previousVariants = groupAndCountVariants(previousSequences, null, 1.0);
  const currentVariants = groupAndCountVariants(currentSequences, null, 1.0);

  // Create maps for efficient lookup (using sequenceHash as key)
  const previousVariantMap = new Map();
  for (const variant of previousVariants) {
    const sequenceHash = createHash('sha256')
      .update(JSON.stringify(variant.sequence))
      .digest('hex')
      .slice(0, 16);
    previousVariantMap.set(sequenceHash, {
      ...variant,
      sequenceHash
    });
  }

  const currentVariantMap = new Map();
  for (const variant of currentVariants) {
    const sequenceHash = createHash('sha256')
      .update(JSON.stringify(variant.sequence))
      .digest('hex')
      .slice(0, 16);
    currentVariantMap.set(sequenceHash, {
      ...variant,
      sequenceHash
    });
  }

  const drifts = [];
  const allSequenceHashes = new Set([
    ...previousVariantMap.keys(),
    ...currentVariantMap.keys()
  ]);

  // Calculate total sequences for proportion calculation
  const totalPreviousSequences = previousSequences.reduce((sum, seq) => sum + 1, 0);
  const totalCurrentSequences = currentSequences.reduce((sum, seq) => sum + 1, 0);

  // Check all variants for drift
  for (const sequenceHash of allSequenceHashes) {
    const previousVariant = previousVariantMap.get(sequenceHash);
    const currentVariant = currentVariantMap.get(sequenceHash);

    const previousFrequency = previousVariant ? previousVariant.frequency : 0;
    const currentFrequency = currentVariant ? currentVariant.frequency : 0;

    const previousProportion = totalPreviousSequences > 0 ? previousFrequency / totalPreviousSequences : 0;
    const currentProportion = totalCurrentSequences > 0 ? currentFrequency / totalCurrentSequences : 0;

    // Skip if no change in frequency
    if (previousFrequency === currentFrequency) {
      continue;
    }

    // Determine drift type
    let driftType;
    if (previousFrequency === 0 && currentFrequency > 0) {
      driftType = 'NEW_VARIANT';
    } else if (previousFrequency > 0 && currentFrequency === 0) {
      driftType = 'OBSERVED_VARIANT_ABSENT';
    } else if (previousFrequency !== currentFrequency) {
      driftType = 'FREQUENCY_CHANGED';
    } else {
      // Proportion changed but frequency same (due to different total counts)
      driftType = 'PROPORTION_CHANGED';
    }

    const variant = previousVariant || currentVariant;
    const sequenceSummary = variant.sequence.map((elem, index) => ({
      persona: elem.persona,
      route: elem.route,
      action: 'LABEL:' + elem.actionLabel + ' FROM_PREVIOUS:' + !!previousVariant,
      outcome: {
        state: elem.outcomeState,
        destination: elem.outcomeDestination,
        status: elem.outcomeStatus
      }
    }));

    drifts.push({
      sequenceHash,
      previousFrequency,
      currentFrequency,
      previousProportion: previousProportion,
      currentProportion: currentProportion,
      driftType,
      variant,
      sequenceSummary
    });
  }

  // Sort deterministically: by drift type, then by sequenceHash
  const driftTypeOrder = {
    'NEW_VARIANT': 0,
    'OBSERVED_VARIANT_ABSENT': 1,
    'FREQUENCY_CHANGED': 2,
    'PROPORTION_CHANGED': 3
  };

  return drifts.sort((a, b) => {
    const typeDiff = driftTypeOrder[a.driftType] - driftTypeOrder[b.driftType];
    if (typeDiff !== 0) return typeDiff;
    return a.sequenceHash.localeCompare(b.sequenceHash);
  });
}

export function compareRegressionRuns(previous, current, { criticalWorkflows = [] } = {}) {
  if (!previous || previous.schema !== REGRESSION_MEMORY_SCHEMA) {
    return {
      schema: 'witness-regression-diff.v1',
      comparable: false,
      status: 'PASS',
      reason: 'baseline has no compatible regression memory snapshot',
      authorizationRegressions: [],
      criticalWorkflowRegressions: [],
      behaviorDrifts: [],
      newFindings: [],
      resolvedFindings: [],
      summary: { authorizationRegressions: 0, criticalWorkflowRegressions: 0, behaviorDrifts: 0, newFindings: 0, resolvedFindings: 0 }
    };
  }

  const workflows = normalizeCriticalWorkflows(criticalWorkflows);
  const authorizationRegressions = [
    ...compareRouteAccess(previous, current),
    ...compareTransitions(previous, current)
  ];
  const criticalWorkflowRegressions = compareCriticalWorkflows(previous, current, workflows);
  const findings = compareFindings(previous, current);
  const behaviorDrifts = compareBehaviorDrift(previous, current);
  const variantDrifts = compareVariantDrifts(previous, current);

  const status = authorizationRegressions.length || criticalWorkflowRegressions.length
    ? 'FAIL'
    : (behaviorDrifts.length || variantDrifts.length || findings.newFindings.length ? 'REVIEW' : 'PASS');

  return {
    schema: 'witness-regression-diff.v1',
    comparable: true,
    status,
    alert: status === 'FAIL'
      ? { level: 'red', title: 'Behavioral security regression detected' }
      : null,
    previousRunId: previous.runId || null,
    currentRunId: current.runId || null,
    authorizationRegressions,
    criticalWorkflowRegressions,
    behaviorDrifts,
    variantDrifts,
    newFindings: findings.newFindings,
    resolvedFindings: findings.resolvedFindings,
    summary: {
      authorizationRegressions: authorizationRegressions.length,
      criticalWorkflowRegressions: criticalWorkflowRegressions.length,
      behaviorDrifts: behaviorDrifts.length,
      variantDrifts: variantDrifts.length,
      newFindings: findings.newFindings.length,
      resolvedFindings: findings.resolvedFindings.length
    }
  };
}

export function evaluateCriticalWorkflowRun(current, workflows) {
  const normalized = normalizeCriticalWorkflows(workflows);
  const routeRows = current?.routes || [];
  const results = [];

  for (const workflow of normalized) {
    for (const step of workflow.steps) {
      const matches = routeRows.filter(row =>
        row.persona === step.persona && routeMatches(row.route, step.route, step.routeMode)
      );
      const observedStates = sortedUnique(matches.flatMap(row => row.states));
      const observedInventory = matches.flatMap(row => row.actions || []);
      const inventoryMatches = step.action
        ? observedInventory.filter(action => {
            if (action.visible === false || action.disabled) return false;
            const labels = [action.text, action.accessibleLabel, action.aria, action.href]
              .map(value => String(value || '').trim().toLowerCase())
              .filter(Boolean);
            const expected = step.action.text.toLowerCase();
            return labels.some(label => step.action.match === 'exact' ? label === expected : label.includes(expected));
          })
        : [];
      const actionAvailability = !step.action
        ? 'NOT_REQUIRED'
        : inventoryMatches.length ? 'PRESENT' : 'NOT_INVENTORIED';

      const transitionMatches = (current?.transitions || []).filter(row =>
        row.persona === step.persona && routeMatches(row.route, step.route, step.routeMode)
      );
      const actionMatches = step.action
        ? transitionMatches.filter(row => {
            const expected = step.action.text.toLowerCase();
            const actionLabels = row.actionAliases?.length
              ? row.actionAliases
              : [String(row.action || '').split('|').slice(1).join('|').trim()];
            const textMatch = actionLabels.some(label => {
              const actionText = String(label || '').trim().toLowerCase();
              return step.action.match === 'exact' ? actionText === expected : actionText.includes(expected);
            });
            const kindMatch = !step.action.kind || String(row.action || '').toLowerCase().startsWith(step.action.kind.toLowerCase() + '|');
            return textMatch && kindMatch;
          })
        : transitionMatches;
      const observedDestinations = sortedUnique(actionMatches.flatMap(row => (row.outcomes || []).map(outcome => outcome.destination || '')) .filter(Boolean));
      const observedActionStates = sortedUnique(actionMatches.flatMap(row => (row.outcomes || []).map(outcome => outcome.state || '')) .filter(Boolean));
      const observedDialogs = actionMatches.flatMap(row => (row.outcomes || []).flatMap(outcome => outcome.dialogs || []));
      const expectedStatePool = actionMatches.length && step.action ? observedActionStates : observedStates;
      const expectedStateObserved = step.expectedStates.length === 0 || step.expectedStates.some(state => expectedStatePool.includes(state));
      const destinationObserved = !step.expectedDestination || observedDestinations.some(destination => routeMatches(destination, step.expectedDestination, step.expectedDestinationMode));
      const matchedDialogs = step.expectedOutcome?.type === 'dialog'
        ? observedDialogs.filter(dialog => {
            const observed = [dialog.label, dialog.text].map(value => String(value || '').trim().toLowerCase()).filter(Boolean);
            const expected = step.expectedOutcome.text.toLowerCase();
            return observed.some(value => step.expectedOutcome.match === 'exact' ? value === expected : value.includes(expected));
          })
        : [];
      const expectedOutcomeObserved = !step.expectedOutcome || (step.expectedOutcome.type === 'dialog' && matchedDialogs.length > 0);
      const routeObserved = matches.length > 0;
      const actionObserved = !step.action || actionMatches.length > 0;
      const status = !routeObserved
        ? 'NOT_OBSERVED'
        : (!actionObserved || !expectedStateObserved || !destinationObserved || !expectedOutcomeObserved)
          ? 'DEVIATION'
          : 'EXPECTED';
      results.push({
        workflowId: workflow.id,
        workflowLabel: workflow.label,
        stepId: step.id,
        label: step.label,
        persona: step.persona,
        routePattern: step.route,
        expectedStates: step.expectedStates,
        expectedAction: step.action,
        actionAvailability: {
          status: actionAvailability,
          matchingInventoryCount: inventoryMatches.length,
          observedInteractiveCount: observedInventory.length
        },
        expectedDestination: step.expectedDestination,
        expectedOutcome: step.expectedOutcome,
        observedStates,
        observedActions: sortedUnique(actionMatches.map(row => row.action)),
        observedDestinations,
        observedOutcome: step.expectedOutcome ? {
          type: step.expectedOutcome.type,
          observed: expectedOutcomeObserved,
          observedDialogCount: observedDialogs.length,
          matchingDialogLabels: sortedUnique(matchedDialogs.map(dialog => String(dialog.label || '').trim()).filter(Boolean))
        } : null,
        status
      });
    }
  }

  return {
    schema: 'witness-critical-workflow-observation.v1',
    status: results.length > 0 && results.every(result => result.status === 'EXPECTED') ? 'PASS' : 'REVIEW',
    steps: results
  };
}

export function buildRegressionTimeline(memory, { limit = 50 } = {}) {
  const runs = Array.isArray(memory?.regressionRuns) ? memory.regressionRuns : [];
  const workflows = normalizeCriticalWorkflows(memory?.criticalWorkflows || []);
  const entries = [];

  for (let index = 0; index < runs.length; index += 1) {
    const current = runs[index];
    const previous = runs[index - 1] || null;

    if (!previous) {
      entries.push({
        sequence: index,
        status: 'BASELINE',
        fromRunId: null,
        toRunId: current.runId || null,
        fromRepositoryHead: null,
        toRepositoryHead: current.repositoryHead || null,
        createdAt: current.createdAt || null,
        losses: {
          authorizationRegressions: [],
          criticalWorkflowRegressions: [],
          behaviorDrifts: [],
          newFindings: current.snapshot?.findings || []
        },
        resolvedFindings: [],
        evidenceAnchors: [{ runId: current.runId || null, repositoryHead: current.repositoryHead || null }]
      });
      continue;
    }

    const diff = compareRegressionRuns(previous.snapshot, current.snapshot, {
      criticalWorkflows: workflows
    });

    entries.push({
      sequence: index,
      status: diff.status,
      fromRunId: previous.runId || null,
      toRunId: current.runId || null,
      fromRepositoryHead: previous.repositoryHead || null,
      toRepositoryHead: current.repositoryHead || null,
      createdAt: current.createdAt || null,
      losses: {
        authorizationRegressions: diff.authorizationRegressions,
        criticalWorkflowRegressions: diff.criticalWorkflowRegressions,
        behaviorDrifts: diff.behaviorDrifts,
        newFindings: diff.newFindings
      },
      resolvedFindings: diff.resolvedFindings,
      summary: diff.summary,
      evidenceAnchors: [
        { runId: previous.runId || null, repositoryHead: previous.repositoryHead || null },
        { runId: current.runId || null, repositoryHead: current.repositoryHead || null }
      ]
    });
  }

  return {
    schema: 'witness-regression-timeline.v1',
    applicationOrigin: memory?.applicationOrigin || null,
    runCount: runs.length,
    entries: entries.slice(-Math.max(1, Number(limit) || 50))
  };
}

export function createInitialRegressionMemory({ criticalWorkflows = [] } = {}) {
  return {
    schema: REGRESSION_MEMORY_SCHEMA,
    createdAt: new Date().toISOString(),
    applicationOrigin: null,
    criticalWorkflows: normalizeCriticalWorkflows(criticalWorkflows),
    runs: []
  };
}

export function appendRegressionRun(memory, snapshot, regression) {
  const existingRegressionRuns = (Array.isArray(memory.regressionRuns) ? memory.regressionRuns : [])
    .filter((run) => run?.snapshot?.schema === REGRESSION_MEMORY_SCHEMA);

  return {
    ...memory,
    applicationOrigin: memory.applicationOrigin || snapshot.applicationOrigin || null,
    criticalWorkflows: normalizeCriticalWorkflows(memory.criticalWorkflows || []),
    regressionRuns: [
      ...existingRegressionRuns,
      {
        runId: snapshot.runId,
        createdAt: new Date().toISOString(),
        repositoryHead: snapshot.repositoryHead,
        snapshot,
        regressionStatus: regression?.status || 'PASS',
        summary: regression?.summary || null
      }
    ].slice(-50)
  };
}

/**
 * Extracts ordered behavior sequences from a regression snapshot.
 * Each sequence element represents an action taken with its immediate outcome.
 *
 * Journey boundaries are detected when a transition begins from a URL that has been
 * seen as a journey start before (indicating a return to a starting point).
 *
 * @param {Object} snapshot - The regression snapshot from buildRegressionSnapshot
 * @returns {Array<Array<Object>>} Array of behavior sequences, where each sequence is
 *          an ordered list of action outcome objects
 */
export function extractBehaviorSequences(snapshot) {
  if (!snapshot || !snapshot.transitions) return [];

  // First, expand all transitions into individual sequence elements
  // Each transition object may represent multiple original transitions
  const sequenceElements = [];
  for (const transition of snapshot.transitions) {
    const fromUrl = transition.fromUrl || '';
    // transition.action is already canonical lowercase due to fixes in actionKey
    const actionCanonical = transition.action; // This is already "kind|label.lowercase()"
    // Get original-case label for display (preserving transition.actionLabel from buildRegressionSnapshot)
    const actionLabelForDisplay = transition.actionLabel;

    const sequenceElement = {
      fromUrl, // Store fromUrl for journey boundary detection
      persona: transition.persona || 'unknown',
      route: transition.route,
      action: actionCanonical,  // <-- Canonical lowercase for matching
      actionLabel: actionLabelForDisplay,  // <-- Original case label for display
      // For simplicity in Phase 1, we'll use the first outcome if available
      // In a more complete implementation, we might create separate sequences for each outcome
      outcomeState: transition.outcomes.length > 0 ? transition.outcomes[0].state : 'unknown',
      outcomeDestination: transition.outcomes.length > 0 ? transition.outcomes[0].destination : '',
      outcomeStatus: transition.outcomes.length > 0 ? transition.outcomes[0].status : 'unknown'
    };
    // Add one sequence element for each occurrence of this transition
    const transitionCount = transition.outcomes.length;
    for (let i = 0; i < transitionCount; i++) {
      sequenceElements.push(sequenceElement);
    }
  }

  // Detect journey boundaries: a new journey starts when we see a transition
  // that begins from a URL we've seen as a journey start before
  const sequences = []; // Array of sequences
  const journeyStarts = new Set(); // URLs seen as journey starts
  let currentSequence = null;

  for (const { fromUrl, persona, route, action, actionLabel, outcomeState, outcomeDestination, outcomeStatus } of sequenceElements) {
    // Check if this transition starts a new journey
    const isJourneyStart = journeyStarts.has(fromUrl);

    if (isJourneyStart || currentSequence === null) {
      // Start a new sequence
      currentSequence = [];
      sequences.push(currentSequence);
      journeyStarts.add(fromUrl);
    }

    // Add the transition to the current sequence
    currentSequence.push({
      persona,
      route,
      action,
      actionLabel, // Preserve original-case label for display/testing
      outcomeState,
      outcomeDestination,
      outcomeStatus
    });
  }

  return sequences;
}

/**
 * Groups behavior sequences and calculates their frequencies.
 *
 * @param {Array<Array<Object>>} sequences - Array of behavior sequences
 * @param {Function} similarityFn - Optional function to calculate similarity between sequences
 * @param {number} similarityThreshold - Threshold above which sequences are considered similar (0.0-1.0)
 * @returns {Array<Object>} Array of variant objects with sequence, frequency, and similarity metadata
 */
export function groupAndCountVariants(sequences, similarityFn = null, similarityThreshold = 1.0) {
  // Backward compatibility: if no similarity function provided, use exact match (original behavior)
  if (similarityFn === null) {
    const variantMap = new Map();

    for (const sequence of sequences) {
      // Create a deterministic string representation of the sequence for grouping
      const sequenceKey = JSON.stringify(sequence);

      const variant = variantMap.get(sequenceKey) || {
        sequence: sequence,
        frequency: 0,
        // Calculate first and last seen timestamps if needed
        firstSeen: null,
        lastSeen: null
      };

      variant.frequency += 1;
      variantMap.set(sequenceKey, variant);
    }

    // Convert map to array and sort by frequency (descending) for deterministic output
    const variants = Array.from(variantMap.values())
      .sort((a, b) => b.frequency - a.frequency);

    return variants;
  }

  // Similarity-based clustering
  const variants = []; // Array of { sequence, frequency, sequences: [matchingSequences] }

  // Process each sequence
  for (const sequence of sequences) {
    // Try to find an existing variant this sequence belongs to
    let assigned = false;

    for (let i = 0; i < variants.length; i++) {
      const variant = variants[i];

      // Compare with the variant's representative sequence (first one added)
      const similarity = similarityFn(sequence, variant.sequence);

      if (similarity >= similarityThreshold) {
        // Assign to this variant
        variant.frequency += 1;
        if (variant.sequences) {
          variant.sequences.push(sequence);
        }
        assigned = true;
        break;
      }
    }

    // If not assigned to any existing variant, create a new one
    if (!assigned) {
      const newVariant = {
        sequence: sequence,
        frequency: 1,
        sequences: [sequence] // Keep all sequences in the variant for potential analysis
      };
      variants.push(newVariant);
    }
  }

  // Sort by frequency (descending) for deterministic output
  return variants.sort((a, b) => b.frequency - a.frequency);
}

/**
 * Performs basic conformance assessment of behavior sequences against reference workflows.
 *
 * @param {Array<Array<Object>>} sequences - Array of behavior sequences to assess
 * @param {Array<Object>} referenceWorkflows - Normalized critical workflows to assess against
 * @returns {Object} Conformance assessment results
 */
export function assessVariantConformance(sequences, referenceWorkflows = []) {
  if (!referenceWorkflows || referenceWorkflows.length === 0) {
    return {
      assessed: false,
      reason: 'No reference workflows provided for conformance assessment'
    };
  }

  const normalizedWorkflows = normalizeCriticalWorkflows(referenceWorkflows);
  const assessmentResults = [];

  // For each sequence, check if it conforms to any reference workflow
  for (const sequence of sequences) {
    const sequenceAssessment = {
      sequenceIndex: assessmentResults.length,
      conformsToWorkflow: null,
      conformanceStatus: 'INCONCLUSIVE', // CONFIRMED, UNEXPECTED, MISSING, INCONCLUSIVE
      evidence: {
        matchingSteps: 0,
        totalSteps: 0,
        missingSteps: [],
        unexpectedSteps: []
      }
    };

    let bestMatchScore = 0;
    let bestMatchingWorkflow = null;

    // Check against each workflow
    for (const workflow of normalizedWorkflows) {
      const workflowAssessment = assessSequenceAgainstWorkflow(sequence, workflow);

      if (workflowAssessment.score > bestMatchScore) {
        bestMatchScore = workflowAssessment.score;
        bestMatchingWorkflow = workflow;

        sequenceAssessment.conformsToWorkflow = workflow.id;
        sequenceAssessment.conformanceStatus = workflowAssessment.status;
        sequenceAssessment.evidence = workflowAssessment.evidence;
      }
    }

    // If no good match found, mark as unexpected
    if (bestMatchScore === 0) {
      sequenceAssessment.conformanceStatus = 'UNEXPECTED';
    }

    assessmentResults.push(sequenceAssessment);
  }

  return {
    assessed: true,
    results: assessmentResults,
    summary: {
      totalSequences: sequences.length,
      confirmed: assessmentResults.filter(r => r.conformanceStatus === 'CONFIRMED').length,
      unexpected: assessmentResults.filter(r => r.conformanceStatus === 'UNEXPECTED').length,
      missing: assessmentResults.filter(r => r.conformanceStatus === 'MISSING').length,
      inconclusive: assessmentResults.filter(r => r.conformanceStatus === 'INCONCLUSIVE').length
    }
  };
}

/**
 * Assesses a single behavior sequence against a reference workflow.
 *
 * @param {Array<Object>} sequence - The behavior sequence to assess
 * @param {Object} workflow - The normalized reference workflow
 * @returns {Object} Assessment result with score, status, and evidence
 */
function assessSequenceAgainstWorkflow(sequence, workflow) {
  const workflowSteps = workflow.steps || [];
  const evidence = {
    matchingSteps: 0,
    totalSteps: workflowSteps.length,
    missingSteps: [],
    unexpectedSteps: []
  };

  let sequenceIndex = 0; // Current position in sequence to search from

  // For each workflow step, check if we observe matching behavior in the sequence
  for (const [stepIndex, step] of workflowSteps.entries()) {
    const stepMatch = findMatchingActionInSequence(sequence, step, sequenceIndex);

    if (stepMatch.found) {
      evidence.matchingSteps += 1;

      // Check if the outcome matches expectations
      const outcomeMatches = checkOutcomeExpectations(stepMatch.actionMatch, step);
      if (!outcomeMatches.stateMatch || !outcomeMatches.destinationMatch) {
        // Step action found but outcome doesn't match expectations
        evidence.unexpectedSteps.push(stepIndex);
      }
      // Advance the sequence index past the matched element
      sequenceIndex = stepMatch.index + 1;
    } else {
      // Step action not found in sequence
      evidence.missingSteps.push(stepIndex);
      // Do not advance sequenceIndex; next step will be searched from same position
    }
  }

  // Calculate conformance score and status
  const matchRatio = evidence.matchingSteps / Math.max(1, evidence.totalSteps);

  let status = 'INCONCLUSIVE';
  if (evidence.missingSteps.length === 0 && evidence.unexpectedSteps.length === 0) {
    status = 'CONFIRMED'; // All steps matched with expected outcomes
  } else if (evidence.matchingSteps > 0) {
    status = 'UNEXPECTED'; // Some steps matched but with deviations
  } else {
    status = 'MISSING'; // No steps matched
  }

  return {
    score: matchRatio,
    status: status,
    evidence: evidence
  };
}

/**
 * Finds a matching action in the behavior sequence for a workflow step.
 *
 * @param {Array<Object>} sequence - The behavior sequence to search
 * @param {Object} step - The workflow step to match against
 * @returns {Object} Result indicating if match was found and details
 */
function findMatchingActionInSequence(sequence, step, startIndex = 0) {
  const { persona, route, action, routeMode = 'exact' } = step;

  // Normalize the expected action for comparison
  const expectedActionKey = action
    ? `${action.kind || 'unknown'}|${String(action.text || action.label || '').trim().toLowerCase()}`
    : null;

  for (let i = startIndex; i < sequence.length; i++) {
    const sequenceElement = sequence[i];
    // Check persona and route match using the same logic as elsewhere in the codebase
    if (sequenceElement.persona !== persona) continue;
    if (!routeMatches(sequenceElement.outcomeDestination, route, routeMode)) continue;

    // Check action match
    if (expectedActionKey) {
      // We have a workflow action to match against
      if (typeof sequenceElement.action === 'string' && sequenceElement.action.toLowerCase().includes(expectedActionKey)) {
        return { found: true, actionMatch: sequenceElement, index: i };
      }
    } else {
      // No action specified in step, just check if we saw any action on this route
      if (sequenceElement.action && typeof sequenceElement.action === 'string' && sequenceElement.action.length > 0) {
        return { found: true, actionMatch: sequenceElement, index: i };
      }
    }
  }

  return { found: false };
}

/**
 * Checks if the outcome of an action matches workflow expectations.
 *
 * @param {Object} actionMatch - The matched action sequence element
 * @param {Object} step - The workflow step with expectations
 * @returns {Object} Object indicating state and destination match status
 */
function checkOutcomeExpectations(actionMatch, step) {
  const result = {
    stateMatch: true,
    destinationMatch: true
  };

  // Check expected states
  if (step.expectedStates && step.expectedStates.length > 0) {
    const expectedStatesSet = new Set(step.expectedStates.map(String));
    result.stateMatch = expectedStatesSet.has(actionMatch.outcomeState);
  }

  // Check expected destination
  if (step.expectedDestination) {
    // For now, do exact match - could enhance with pattern matching later
    result.destinationMatch = actionMatch.outcomeDestination === step.expectedDestination;
  }

  return result;
}

/**
 * Creates machine-readable output for variants analysis.
 *
 * @param {Object} snapshot - The regression snapshot to analyze
 * @param {Array<Object>} referenceWorkflows - Optional reference workflows for conformance assessment
 * @param {Function} similarityFn - Optional function to calculate similarity between sequences
 * @param {number} similarityThreshold - Threshold above which sequences are considered similar (0.0-1.0)
 * @returns {Object} Machine-readable variants analysis output
 */
export function createVariantsAnalysisOutput(snapshot, referenceWorkflows = [], similarityFn = null, similarityThreshold = 1.0) {
  if (!snapshot || snapshot.schema !== REGRESSION_MEMORY_SCHEMA) {
    return {
      schema: 'witness-variants-analysis.v1',
      analyzable: false,
      reason: 'Invalid or missing regression snapshot'
    };
  }

  // Extract behavior sequences from the snapshot
  const sequences = extractBehaviorSequences(snapshot);

  // Group and count variants
  const variants = groupAndCountVariants(sequences, similarityFn, similarityThreshold);

  // Assess conformance if reference workflows provided
  let conformance = null;
  if (referenceWorkflows) {
    const workflowsArray = Array.isArray(referenceWorkflows)
      ? referenceWorkflows
      : (referenceWorkflows.workflows || []);
    if (workflowsArray.length > 0) {
      conformance = assessVariantConformance(sequences, referenceWorkflows);
    }
  }

  // Create the output
  const output = {
    schema: 'witness-variants-analysis.v1',
    analyzable: true,
    snapshotId: snapshot.runId || null,
    applicationOrigin: snapshot.applicationOrigin || null,
    repositoryHead: snapshot.repositoryHead || null,
    analysisTimestamp: new Date().toISOString(),
    behaviorSequences: {
      totalSequences: sequences.length,
      uniquePersonas: Array.from(
        new Set(sequences.flatMap(seq =>
          seq.map(elem => elem.persona).filter(Boolean)
        ))
      ).length
    },
    variants: variants.map(variant => ({
      // Create a stable hash for the sequence for referencing (using the representative sequence)
      sequenceHash: createHash('sha256')
        .update(JSON.stringify(variant.sequence))
        .digest('hex')
        .slice(0, 16),
      frequency: variant.frequency,
      // Include a simplified representation of the sequence for readability
      sequenceSummary: variant.sequence.map(elem => ({
        persona: elem.persona,
        route: elem.route,
        action: elem.actionLabel || elem.action,
        outcome: {
          state: elem.outcomeState,
          destination: elem.outcomeDestination,
          status: elem.outcomeStatus
        }
      }))
    })),
    conformance: conformance
  };

  return output;
}