import crypto from 'node:crypto';
import { semanticStatus, contentFingerprint } from './behavior.js';

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 20);
}

function pathOf(url = '') {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return String(url || '');
  }
}

function actionKey(action = {}) {
  const label = String(action.text || action.aria || action.href || action.selector || '').trim().toLowerCase();
  return `${action.kind || 'unknown'}|${label.slice(0, 180)}`;
}

function stateKey(persona, snapshot) {
  const semantic = semanticStatus(snapshot);
  const route = pathOf(snapshot?.url);
  const fingerprint = contentFingerprint(snapshot);
  return `state:${hash(`${persona}|${route}|${semantic.state}|${fingerprint}`)}`;
}

export function buildStateModel({ pages = [], repository = null, changedFiles = [] } = {}) {
  const states = new Map();
  const transitions = [];
  const actionOutcomes = new Map();
  const routePersonas = new Map();

  const upsertState = (persona, snapshot, source = 'page') => {
    if (!snapshot?.url) return null;
    const semantic = semanticStatus(snapshot);
    const id = stateKey(persona, snapshot);
    const route = pathOf(snapshot.url);
    const existing = states.get(id);
    if (existing) {
      existing.observedCount += 1;
      existing.sources.add(source);
      existing.personas.add(persona);
      existing.locales.add(snapshot.locale || null);
      return id;
    }
    states.set(id, {
      id,
      route,
      urlExample: String(snapshot.url),
      semanticState: semantic.state,
      fingerprint: contentFingerprint(snapshot),
      observedCount: 1,
      sources: new Set([source]),
      personas: new Set([persona]),
      locales: new Set([snapshot.locale || null])
    });
    return id;
  };

  for (const page of pages) {
    const persona = page.persona || 'unknown';
    routePersonas.set(`${persona}|${pathOf(page.url)}`, true);
    const fromId = upsertState(persona, {
      ...page,
      url: page.url,
      title: page.title,
      text: page.text || '',
      textHash: page.textHash,
      locale: page.locale
    }, 'page');

    for (const transition of page.transitions || []) {
      const beforeId = upsertState(persona, transition.before, 'transition-before');
      const afterId = upsertState(persona, transition.after, 'transition-after');
      const aKey = actionKey(transition.action);
      const key = `${persona}|${pathOf(transition.from || page.url)}|${aKey}`;
      if (!actionOutcomes.has(key)) actionOutcomes.set(key, new Set());
      actionOutcomes.get(key).add(afterId || 'unknown');
      transitions.push({
        id: `transition:${hash(`${persona}|${beforeId}|${aKey}|${afterId}`)}`,
        persona,
        fromState: beforeId || fromId,
        toState: afterId || null,
        fromRoute: pathOf(transition.from || page.url),
        action: {
          key: aKey,
          kind: transition.action?.kind || null,
          text: String(transition.action?.text || transition.action?.aria || '').slice(0, 180)
        },
        status: transition.status || 'unknown',
        error: transition.error || null,
        type: transition.type || 'interaction'
      });
    }
  }

  const divergentActions = [];
  for (const [key, outcomes] of actionOutcomes.entries()) {
    if (outcomes.size > 1) {
      const [persona, route, action] = key.split('|');
      divergentActions.push({
        id: `divergence:${hash(key)}`,
        persona,
        route,
        action,
        outcomeCount: outcomes.size,
        outcomes: [...outcomes].sort(),
        interpretation: 'same persona/action signature reached more than one observed state; review whether the difference is intentional or state-dependent'
      });
    }
  }

  const routeStateCounts = {};
  for (const state of states.values()) {
    if (!routeStateCounts[state.route]) routeStateCounts[state.route] = new Set();
    routeStateCounts[state.route].add(state.semanticState);
  }

  const stateRows = [...states.values()].map(s => ({
    ...s,
    sources: [...s.sources].sort(),
    personas: [...s.personas].sort(),
    locales: [...s.locales].filter(Boolean).sort()
  })).sort((a, b) => a.route.localeCompare(b.route) || a.semanticState.localeCompare(b.semanticState));

  return {
    schema: 'witness-state-model.v1',
    repositoryHead: repository?.git?.head || null,
    changedFiles: [...changedFiles],
    summary: {
      states: stateRows.length,
      transitions: transitions.length,
      routesWithObservedState: Object.keys(routeStateCounts).length,
      divergentActions: divergentActions.length,
      personasObserved: [...new Set(stateRows.flatMap(s => s.personas))].length
    },
    states: stateRows,
    transitions,
    divergentActions,
    routeStateCounts: Object.fromEntries(Object.entries(routeStateCounts).map(([route, values]) => [route, [...values].sort()]))
  };
}

export function compareStateModels(current, previous) {
  if (!previous || previous.schema !== 'witness-state-model.v1') {
    return { schema: 'witness-state-diff.v1', comparable: false, reason: 'baseline has no compatible state model' };
  }
  const currentStates = new Set((current.states || []).map(s => s.id));
  const previousStates = new Set((previous.states || []).map(s => s.id));
  const currentTransitions = new Set((current.transitions || []).map(t => t.id));
  const previousTransitions = new Set((previous.transitions || []).map(t => t.id));
  const currentDivergence = new Set((current.divergentActions || []).map(d => d.id));
  const previousDivergence = new Set((previous.divergentActions || []).map(d => d.id));
  return {
    schema: 'witness-state-diff.v1',
    comparable: true,
    statesAdded: [...currentStates].filter(id => !previousStates.has(id)).sort(),
    statesRemoved: [...previousStates].filter(id => !currentStates.has(id)).sort(),
    transitionsAdded: [...currentTransitions].filter(id => !previousTransitions.has(id)).sort(),
    transitionsRemoved: [...previousTransitions].filter(id => !currentTransitions.has(id)).sort(),
    newDivergences: [...currentDivergence].filter(id => !previousDivergence.has(id)).sort(),
    resolvedDivergences: [...previousDivergence].filter(id => !currentDivergence.has(id)).sort()
  };
}
