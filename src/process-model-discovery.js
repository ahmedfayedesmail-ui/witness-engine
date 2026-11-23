import { createHash } from 'node:crypto';
import { PROCESS_ANALYSIS_SCHEMA } from './process-mining.js';
import { PROCESS_REFERENCE_MODEL_SCHEMA } from './process-conformance.js';

export const PROCESS_MODEL_DISCOVERY_SCHEMA = 'witness-process-model-discovery.v1';
export const PROCESS_MODEL_DISCOVERY_METHOD = 'directly-follows-structure-v1';
export const MAX_MODEL_ACTIVITIES = 1_000;
export const MAX_MODEL_TRANSITIONS = 20_000;
export const MAX_REPORTED_RARE_TRANSITIONS = 500;

const LIMITATIONS = Object.freeze([
  'A directly-follows model records which activity was observed immediately after another; it cannot distinguish exclusive choice from concurrency or interleaving.',
  'The model describes only the supplied observations: unobserved paths are not shown as impossible, and observed paths are not shown as correct.',
  'Transitions below the configured case filters are listed as rare and excluded from the structure and from the candidate reference model.',
  'The candidate reference model is unreviewed. Checking the same event log against it is conformant by construction and does not validate the process.'
]);
const EXPLORATION_LIMITATION = 'Activities come from WITNESS exploration sessions; they describe exploration steps, not a business process.';

export class ProcessModelDiscoveryError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessModelDiscoveryError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessModelDiscoveryError(code, message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validActivity(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
}

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function boundedLimit(value, ceiling, name) {
  const limit = value ?? ceiling;
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > ceiling) {
    fail('MODEL_LIMIT_INVALID', `${name} must be a safe integer between 0 and ${ceiling}.`);
  }
  return limit;
}

function validatedFilters(options) {
  const minTransitionCases = options.minTransitionCases ?? 1;
  if (!Number.isSafeInteger(minTransitionCases) || minTransitionCases < 1) {
    fail('MODEL_FILTER_INVALID', 'minTransitionCases must be a positive safe integer.');
  }
  const minTransitionShare = options.minTransitionShare ?? 0;
  if (typeof minTransitionShare !== 'number' || !Number.isFinite(minTransitionShare) || minTransitionShare < 0 || minTransitionShare > 1) {
    fail('MODEL_FILTER_INVALID', 'minTransitionShare must be a finite number between 0 and 1.');
  }
  return { minTransitionCases, minTransitionShare };
}

/** Validate the directly-follows graph that analyzeProcessEventLog already emits. */
function readProcessModel(analysis, { maxActivities, maxTransitions }) {
  const totalCases = analysis.summary?.totalCases;
  if (!validCount(totalCases) || totalCases === 0) {
    fail('MODEL_COUNT_INVALID', 'Analysis summary.totalCases must be a positive integer.');
  }
  const model = analysis.processModel;
  if (!isRecord(model) || !Array.isArray(model.activities) || !Array.isArray(model.transitions)) {
    fail('PROCESS_MODEL_MISSING', 'Analysis does not contain a processModel with activities and transitions. Re-run "witness process analyze".');
  }
  if (model.activities.length > maxActivities) {
    fail('MODEL_ACTIVITY_LIMIT_EXCEEDED', `Process model has ${model.activities.length} activities; limit is ${maxActivities}.`, { actual: model.activities.length, limit: maxActivities });
  }
  if (model.transitions.length > maxTransitions) {
    fail('MODEL_TRANSITION_LIMIT_EXCEEDED', `Process model has ${model.transitions.length} transitions; limit is ${maxTransitions}.`, { actual: model.transitions.length, limit: maxTransitions });
  }

  const activities = new Map();
  model.activities.forEach((item, index) => {
    if (!isRecord(item) || !validActivity(item.activity)) {
      fail('MODEL_ACTIVITY_INVALID', `Activity at index ${index} must contain a non-empty activity name.`);
    }
    for (const field of ['eventCount', 'caseCount', 'startCaseCount', 'endCaseCount']) {
      if (!validCount(item[field])) fail('MODEL_COUNT_INVALID', `Activity ${item.activity} has an invalid ${field}.`);
    }
    if (item.caseCount > totalCases || item.startCaseCount > item.caseCount || item.endCaseCount > item.caseCount) {
      fail('MODEL_COUNT_INVALID', `Activity ${item.activity} has case counts inconsistent with ${totalCases} total cases.`);
    }
    if (activities.has(item.activity)) fail('MODEL_ACTIVITY_DUPLICATE', `Duplicate activity: ${item.activity}.`);
    activities.set(item.activity, {
      activity: item.activity,
      eventCount: item.eventCount,
      caseCount: item.caseCount,
      startCaseCount: item.startCaseCount,
      endCaseCount: item.endCaseCount
    });
  });

  const seen = new Set();
  const transitions = model.transitions.map((item, index) => {
    if (!isRecord(item) || !validActivity(item.from) || !validActivity(item.to)) {
      fail('MODEL_TRANSITION_INVALID', `Transition at index ${index} must contain valid from and to activities.`);
    }
    if (!activities.has(item.from) || !activities.has(item.to)) {
      fail('MODEL_TRANSITION_ACTIVITY_UNKNOWN', `Transition ${item.from} -> ${item.to} references an activity that is not declared.`);
    }
    if (!validCount(item.frequency) || !validCount(item.caseCount) || item.caseCount === 0
        || item.caseCount > item.frequency || item.caseCount > totalCases) {
      fail('MODEL_COUNT_INVALID', `Transition ${item.from} -> ${item.to} has inconsistent frequency or case counts.`);
    }
    const key = stableJson([item.from, item.to]);
    if (seen.has(key)) fail('MODEL_TRANSITION_DUPLICATE', `Duplicate transition ${item.from} -> ${item.to}.`);
    seen.add(key);
    return {
      from: item.from,
      to: item.to,
      frequency: item.frequency,
      caseCount: item.caseCount,
      waitingTime: isRecord(item.waitingTime) ? item.waitingTime : null
    };
  }).sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to));

  return { totalCases, activities, transitions };
}

function adjacency(transitions, direction) {
  const map = new Map();
  for (const transition of transitions) {
    if (transition.from === transition.to) continue;
    const [key, value] = direction === 'forward' ? [transition.from, transition.to] : [transition.to, transition.from];
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  for (const list of map.values()) list.sort(compareText);
  return map;
}

function reachable(roots, neighbours) {
  const visited = new Set(roots);
  const queue = [...roots];
  while (queue.length) {
    const node = queue.shift();
    for (const next of neighbours.get(node) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

/** Iterative Tarjan so deep graphs cannot exhaust the call stack. */
function stronglyConnectedComponents(nodes, successors) {
  let counter = 0;
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  for (const root of nodes) {
    if (index.has(root)) continue;
    index.set(root, counter); low.set(root, counter); counter += 1;
    stack.push(root); onStack.add(root);
    const work = [[root, 0]];
    while (work.length) {
      const frame = work[work.length - 1];
      const [node, position] = frame;
      const next = successors.get(node) ?? [];
      if (position < next.length) {
        frame[1] = position + 1;
        const target = next[position];
        if (!index.has(target)) {
          index.set(target, counter); low.set(target, counter); counter += 1;
          stack.push(target); onStack.add(target);
          work.push([target, 0]);
        } else if (onStack.has(target)) {
          low.set(node, Math.min(low.get(node), index.get(target)));
        }
        continue;
      }
      work.pop();
      if (low.get(node) === index.get(node)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while (member !== node);
        components.push(component.sort(compareText));
      }
      if (work.length) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent), low.get(node)));
      }
    }
  }
  return components;
}

/**
 * Discover the structure of the directly-follows graph in a comparable process
 * analysis: branches, merges, self-loops, cycles, reachability and outcomes.
 * Nothing is inferred beyond the observed transitions; an incomplete analysis
 * yields a NON_COMPARABLE diagnostic instead of a model.
 */
export function discoverProcessModel(analysis, options = {}) {
  const filters = validatedFilters(options);
  const maxActivities = boundedLimit(options.maxActivities, MAX_MODEL_ACTIVITIES, 'maxActivities');
  const maxTransitions = boundedLimit(options.maxTransitions, MAX_MODEL_TRANSITIONS, 'maxTransitions');
  if (!isRecord(analysis)) fail('MODEL_ANALYSIS_INVALID', 'Process analysis must be a JSON object.');
  if (analysis.schema !== PROCESS_ANALYSIS_SCHEMA) fail('MODEL_ANALYSIS_SCHEMA_INVALID', `Expected schema ${PROCESS_ANALYSIS_SCHEMA}.`);

  const analysisFingerprint = sha256(stableJson(analysis));
  const semanticScope = analysis.sourceAdapter?.semanticScope ?? null;
  const source = {
    schema: analysis.schema,
    runId: typeof analysis.runId === 'string' ? analysis.runId : null,
    analysisFingerprint,
    activityLabelPolicy: analysis.activityLabelPolicy ?? null,
    semanticScope
  };
  const limitations = semanticScope === 'witness-exploration-session' ? [...LIMITATIONS, EXPLORATION_LIMITATION] : [...LIMITATIONS];

  if (analysis.comparable !== true || analysis.status !== 'complete') {
    return {
      schema: PROCESS_MODEL_DISCOVERY_SCHEMA,
      method: PROCESS_MODEL_DISCOVERY_METHOD,
      status: 'NON_COMPARABLE',
      comparable: false,
      reasons: ['analysis_not_comparable'],
      source,
      filters,
      coverage: null,
      model: null,
      structure: null,
      complexity: null,
      rareTransitions: [],
      referenceModelCandidate: null,
      referenceModelUnavailableReason: 'analysis_not_comparable',
      limitations
    };
  }

  const { totalCases, activities, transitions } = readProcessModel(analysis, { maxActivities, maxTransitions });
  const kept = [];
  const rare = [];
  for (const transition of transitions) {
    const caseShare = transition.caseCount / totalCases;
    const entry = { ...transition, caseShare };
    if (transition.caseCount >= filters.minTransitionCases && caseShare >= filters.minTransitionShare) kept.push(entry);
    else rare.push({ from: entry.from, to: entry.to, frequency: entry.frequency, caseCount: entry.caseCount, caseShare });
  }

  const names = [...activities.keys()].sort(compareText);
  const forward = adjacency(kept, 'forward');
  const backward = adjacency(kept, 'backward');
  const startNames = names.filter((name) => activities.get(name).startCaseCount > 0);
  const endNames = names.filter((name) => activities.get(name).endCaseCount > 0);
  const fromStart = reachable(startNames, forward);
  const toEnd = reachable(endNames, backward);

  const selfLoops = kept.filter((item) => item.from === item.to)
    .map((item) => ({ activity: item.from, frequency: item.frequency, caseCount: item.caseCount }));
  const cycles = stronglyConnectedComponents(names, forward)
    .filter((component) => component.length > 1)
    .map((component) => {
      const members = new Set(component);
      return {
        activities: component,
        transitionCount: kept.filter((item) => item.from !== item.to && members.has(item.from) && members.has(item.to)).length
      };
    })
    .sort((a, b) => compareText(a.activities[0], b.activities[0]));
  const branchPoints = names.filter((name) => (forward.get(name)?.length ?? 0) >= 2)
    .map((name) => ({ activity: name, successors: forward.get(name) }));
  const mergePoints = names.filter((name) => (backward.get(name)?.length ?? 0) >= 2)
    .map((name) => ({ activity: name, predecessors: backward.get(name) }));

  const totalOccurrences = transitions.reduce((sum, item) => sum + item.frequency, 0);
  const keptOccurrences = kept.reduce((sum, item) => sum + item.frequency, 0);
  const boundary = (name, field) => ({
    activity: name,
    caseCount: activities.get(name)[field],
    caseShare: activities.get(name)[field] / totalCases
  });

  const referenceModelCandidate = kept.length === 0 ? null : {
    schema: PROCESS_REFERENCE_MODEL_SCHEMA,
    modelId: `discovered:${source.runId ?? 'unknown-run'}:${analysisFingerprint.slice(0, 16)}`,
    activities: names,
    transitions: kept.map((item) => ({ from: item.from, to: item.to })),
    startActivities: startNames,
    endActivities: endNames,
    discovery: {
      schema: PROCESS_MODEL_DISCOVERY_SCHEMA,
      method: PROCESS_MODEL_DISCOVERY_METHOD,
      analysisFingerprint,
      filters,
      reviewStatus: 'UNREVIEWED_CANDIDATE'
    }
  };

  return {
    schema: PROCESS_MODEL_DISCOVERY_SCHEMA,
    method: PROCESS_MODEL_DISCOVERY_METHOD,
    status: 'DISCOVERED',
    comparable: true,
    reasons: [],
    source,
    filters,
    coverage: {
      totalCases,
      transitionOccurrences: totalOccurrences,
      retainedTransitionOccurrences: keptOccurrences,
      retainedOccurrenceShare: totalOccurrences === 0 ? null : keptOccurrences / totalOccurrences,
      rareTransitionCount: rare.length,
      rareTransitionsTruncated: rare.length > MAX_REPORTED_RARE_TRANSITIONS
    },
    model: {
      activities: names.map((name) => ({
        ...activities.get(name),
        successors: forward.get(name) ?? [],
        predecessors: backward.get(name) ?? []
      })),
      transitions: kept,
      startActivities: startNames.map((name) => boundary(name, 'startCaseCount')),
      endActivities: endNames.map((name) => boundary(name, 'endCaseCount'))
    },
    structure: {
      branchPoints,
      mergePoints,
      selfLoops,
      cycles,
      unreachableFromStart: names.filter((name) => !fromStart.has(name)),
      noPathToEnd: names.filter((name) => !toEnd.has(name))
    },
    complexity: {
      activityCount: names.length,
      transitionCount: kept.length,
      branchPointCount: branchPoints.length,
      mergePointCount: mergePoints.length,
      selfLoopCount: selfLoops.length,
      cycleCount: cycles.length,
      density: names.length === 0 ? 0 : kept.length / (names.length * names.length)
    },
    rareTransitions: rare.slice(0, MAX_REPORTED_RARE_TRANSITIONS),
    referenceModelCandidate,
    referenceModelUnavailableReason: referenceModelCandidate ? null : 'no_transitions_retained',
    limitations
  };
}
