import { semanticStatus } from './behavior.js';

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
  const label = String(action.text || action.aria || action.href || action.selector || '').trim().toLowerCase();
  return `${action.kind || 'unknown'}|${label.slice(0, 180)}`;
}

function routeKey(persona, route) {
  return `${String(persona || 'unknown')}|${route}`;
}

function transitionKey(persona, fromRoute, action) {
  return `${String(persona || 'unknown')}|${fromRoute}|${actionKey(action)}`;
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
      const key = transitionKey(persona, fromRoute, transition.action);
      const t = transitionMap.get(key) || {
        key,
        persona,
        route: fromRoute,
        action: actionKey(transition.action),
        outcomes: []
      };
      const afterState = stateOf(transition.after || {});
      t.outcomes.push({
        state: afterState,
        destination: pathOf(transition.after?.url || ''),
        status: String(transition.status || 'unknown'),
        type: String(transition.type || 'interaction'),
        dialogs: Array.isArray(transition.after?.dialogs)
          ? transition.after.dialogs.map(dialog => ({
              label: String(dialog?.label || '').trim().replace(/\s+/g, ' ').slice(0, 160),
              text: String(dialog?.text || '').trim().replace(/\s+/g, ' ').slice(0, 1200)
            }))
          : []
      });
      transitionMap.set(key, t);
    }
  }

  const routes = [...routeMap.values()]
    .map(row => ({
      ...row,
      states: sortedUnique(row.states),
      actions: sortedUnique(row.actions.map(action => JSON.stringify(action))).map(raw => JSON.parse(raw))
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const transitions = [...transitionMap.values()]
    .map(row => ({
      ...row,
      outcomes: sortedUnique(
        row.outcomes.map(outcome =>
          JSON.stringify({
            state: outcome.state,
            destination: outcome.destination,
            status: outcome.status,
            type: outcome.type,
            dialogs: outcome.dialogs
          })
        )
      ).map(raw => JSON.parse(raw))
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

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
  return route === String(pattern || '');
}

export function normalizeCriticalWorkflows(value) {
  const raw = Array.isArray(value) ? value : value?.workflows;
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error('Critical workflow configuration must contain a workflows array.');

  const seenWorkflowIds = new Set();
  return raw.map((workflow, workflowIndex) => {
    if (!workflow?.id) throw new Error(`Critical workflow ${workflowIndex + 1} is missing id.`);
    const normalizedWorkflowId = String(workflow.id);
    if (seenWorkflowIds.has(normalizedWorkflowId)) {
      throw new Error(`Critical workflow id ${normalizedWorkflowId} is duplicated; workflow ids must be unique.`);
    }
    seenWorkflowIds.add(normalizedWorkflowId);
    if (!Array.isArray(workflow.steps) || workflow.steps.length === 0) {
      throw new Error(`Critical workflow ${workflow.id} must contain at least one step.`);
    }
    const seenStepIds = new Set();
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
      const normalizedStepId = String(step.id || `${workflow.id}-step-${stepIndex + 1}`);
      if (seenStepIds.has(normalizedStepId)) {
        throw new Error(`Critical workflow ${workflow.id} step ${stepIndex + 1} id ${normalizedStepId} is duplicated; step ids must be unique within a workflow.`);
      }
      seenStepIds.add(normalizedStepId);
      return {
        id: normalizedStepId,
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

  const status = authorizationRegressions.length || criticalWorkflowRegressions.length
    ? 'FAIL'
    : (behaviorDrifts.length || findings.newFindings.length ? 'REVIEW' : 'PASS');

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
    newFindings: findings.newFindings,
    resolvedFindings: findings.resolvedFindings,
    summary: {
      authorizationRegressions: authorizationRegressions.length,
      criticalWorkflowRegressions: criticalWorkflowRegressions.length,
      behaviorDrifts: behaviorDrifts.length,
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
            const actionText = String(row.action || '').split('|').slice(1).join('|').trim().toLowerCase();
            const expected = step.action.text.toLowerCase();
            const textMatch = step.action.match === 'exact' ? actionText === expected : actionText.includes(expected);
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
