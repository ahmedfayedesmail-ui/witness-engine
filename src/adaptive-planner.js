import crypto from 'node:crypto';
import { classifyAction } from './exploration.js';
import { actionMatchesPreferred, prioritizeActions } from './planner.js';

export const ADAPTIVE_DECISION_SCHEMA = 'witness-adaptive-decision.v1';
export const ADAPTIVE_OUTCOME_SCHEMA = 'witness-adaptive-outcome.v1';
export const ADAPTIVE_PLANNER_VERSION = 'deterministic-lexicographic-v1';

const ALLOW = 'ALLOW';
const BLOCK = 'BLOCK';
const REVIEW_REQUIRED = 'REVIEW_REQUIRED';
const SUCCESS_OUTCOMES = new Set(['route-change-observed', 'state-change-observed']);
const NO_PROGRESS_OUTCOMES = new Set(['no-visible-change', 'execution-failed', 'unstable-ambiguous']);
const KNOWN_CREDENTIAL_PATTERN = /(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/i;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

function redactKnownCredentials(value) {
  return String(value || '').replace(new RegExp(KNOWN_CREDENTIAL_PATTERN.source, 'ig'), '[REDACTED]');
}

function isSensitivePathSegment(value) {
  let decoded = String(value || '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Preserve the raw segment for conservative classification on malformed escapes.
  }
  return /(?:token|secret|password|session|credential|reset)/i.test(decoded) ||
    /^(?:[a-f0-9-]{24,}|[a-z0-9_-]{32,}|\d{7,})$/i.test(decoded) ||
    KNOWN_CREDENTIAL_PATTERN.test(decoded) ||
    EMAIL_PATTERN.test(decoded);
}


function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function hashId(prefix, value) {
  return prefix + '-' + sha256(value).slice(0, 20);
}

function safeLabel(item = {}) {
  let value = [item.aria, item.text].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  value = value.replace(/\b(bearer)\s+[a-z0-9._~+/-]+=*/ig, '$1 [REDACTED]');
  value = redactKnownCredentials(value);
  value = value.replace(/\b(password|passcode|token|secret|api[-_ ]?key|authorization|cookie|session|access[_ -]?token|refresh[_ -]?token)\b\s*[:=]\s*["']?[^ \t,;"']+/ig, '$1=[REDACTED]');
  value = value.replace(new RegExp(EMAIL_PATTERN.source, 'ig'), '[EMAIL]');
  return value.slice(0, 120);
}

function urlParts(value, base = null) {
  try {
    const parsed = base ? new URL(String(value || ''), base) : new URL(String(value || ''));
    const rawRoute = parsed.pathname || '/';
    const route = rawRoute.split('/').map(segment => {
      if (!segment) return segment;
      if (isSensitivePathSegment(segment)) return '[REDACTED]';
      return segment.slice(0, 80);
    }).join('/').slice(0, 220);
    return {
      valid: true,
      protocol: parsed.protocol,
      origin: parsed.origin,
      route,
      searchPresent: Boolean(parsed.search),
      hashPresent: Boolean(parsed.hash)
    };
  } catch {
    return { valid: false, protocol: null, origin: null, route: null, searchPresent: false, hashPresent: false };
  }
}

function stateSignature(snapshot = {}) {
  const normalized = [
    String(snapshot.textHash || ''),
    String(snapshot.state || 'unknown'),
    String(snapshot.interactiveCount || 0),
    String(snapshot.formCount || 0),
    String(snapshot.documentLanguage || ''),
    String(snapshot.documentDirection || '')
  ].join('|');
  return hashId('state', normalized);
}

function sourceIndexOf(item = {}, fallback = 0) {
  if (Number.isInteger(item.locatorIndex)) return item.locatorIndex;
  if (Number.isInteger(item.index)) return item.index;
  return fallback;
}

function priorOutcomesFor(history, sourceRoute, semanticSignature) {
  return (Array.isArray(history) ? history : []).filter(item =>
    item && item.sourceRoute === sourceRoute && item.semanticSignature === semanticSignature
  );
}

function compareRankKeys(left, right) {
  const a = left.rankKey;
  const b = right.rankKey;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const av = Number(a[i] || 0);
    const bv = Number(b[i] || 0);
    if (av !== bv) return bv - av;
  }
  return left.sourceIndex - right.sourceIndex;
}

function selectionReasonCode(selected, runnerUp) {
  if (!runnerUp) return 'only-permitted-candidate';
  const reasons = [
    'configured-workflow-relevance',
    'unvisited-route-novelty',
    'prior-same-target-success',
    'avoids-repeat-noop',
    'existing-deterministic-priority',
    'stable-source-order-tie-break'
  ];
  for (let index = 0; index < selected.rankKey.length; index += 1) {
    if (selected.rankKey[index] !== runnerUp.rankKey[index]) return reasons[index] || 'deterministic-rank';
  }
  return 'stable-source-order-tie-break';
}

/**
 * Build an explainable next-action decision around the existing safe-action
 * classifier. This function does not execute actions or widen target scope.
 * Only actions already returned by selectSafeActions() may be ranked for use.
 */
export function planAdaptiveDecision({
  inventory = [],
  safeActions = [],
  currentUrl,
  authorizedOrigin = null,
  beforeSnapshot = {},
  preferredActions = [],
  visitedStates = [],
  previousOutcomes = [],
  excludedCandidateIds = [],
  runId = 'unknown-run',
  stepIndex = 0,
  decisionOrdinal = 0,
  maxTransitions = 8,
  authorizationScopeRef = null
} = {}) {
  const current = urlParts(currentUrl);
  const expectedOrigin = authorizedOrigin || current.origin;
  const originMismatch = !current.valid || !expectedOrigin || current.origin !== expectedOrigin;
  const sourceRoute = current.valid ? current.route : null;
  const beforeStateSignature = stateSignature(beforeSnapshot);
  const excluded = new Set(excludedCandidateIds);
  const visitedRouteSet = new Set((visitedStates instanceof Set ? [...visitedStates] : Array.isArray(visitedStates) ? visitedStates : [])
    .map(value => {
      const text = String(value || '').split('|')[0];
      return urlParts(text).valid ? urlParts(text).route : null;
    }).filter(Boolean));
  if (sourceRoute) visitedRouteSet.add(sourceRoute);

  const safeIndexSet = new Set((Array.isArray(safeActions) ? safeActions : []).map((item, index) => sourceIndexOf(item, index)));
  const safeActionByIndex = new Map((Array.isArray(safeActions) ? safeActions : []).map((item, index) => [sourceIndexOf(item, index), item]));
  const orderedSafe = prioritizeActions(Array.isArray(safeActions) ? safeActions : [], { preferredActions });
  const legacyRankByIndex = new Map(orderedSafe.map((item, index) => [sourceIndexOf(item, index), index]));
  const candidateRows = [];
  const history = Array.isArray(previousOutcomes) ? previousOutcomes : [];

  (Array.isArray(inventory) ? inventory : []).forEach((item, fallbackIndex) => {
    const sourceIndex = sourceIndexOf(item, fallbackIndex);
    const label = safeLabel(item);
    const labelOnly = [item?.aria, item?.text].filter(Boolean).join(' ');
    const baseKind = classifyAction(labelOnly, item?.tag || 'button');
    const pathKind = classifyAction([labelOnly, item?.href].filter(Boolean).join(' '), item?.tag || 'button');
    const classifiedKind = ['blocked-destructive', 'blocked-human-gate'].includes(pathKind) ? pathKind : baseKind;
    const candidateKind = safeActionByIndex.get(sourceIndex)?.kind || classifiedKind;
    const link = item?.href ? urlParts(item.href, currentUrl) : null;
    const targetOrigin = link?.valid ? link.origin : null;
    const targetRoute = link?.valid ? link.route : null;
    const semanticSignature = [
      String(item?.tag || 'unknown').toLowerCase(),
      String(classifiedKind),
      label.toLowerCase(),
      targetRoute || ''
    ].join('|');
    const candidateId = hashId('candidate', [runId, stepIndex, sourceIndex, semanticSignature].join('|'));
    let decision = ALLOW;
    let reasonCode = 'safe-action-policy-allowed';
    let allowedOriginDecision = item?.href ? 'same-origin' : 'no-explicit-navigation-target';

    if (originMismatch) {
      decision = BLOCK;
      reasonCode = 'current-origin-outside-authorized-scope';
      allowedOriginDecision = 'current-origin-mismatch';
    } else if (item?.href && !link?.valid) {
      decision = BLOCK;
      reasonCode = 'invalid-navigation-url';
      allowedOriginDecision = 'invalid-url';
    } else if (item?.href && !['http:', 'https:'].includes(link.protocol)) {
      decision = BLOCK;
      reasonCode = 'unsupported-navigation-scheme';
      allowedOriginDecision = 'unsupported-scheme';
    } else if (item?.href && targetOrigin !== expectedOrigin) {
      decision = BLOCK;
      reasonCode = 'cross-origin-navigation-not-authorized';
      allowedOriginDecision = 'origin-mismatch';
    } else if (classifiedKind === 'blocked-destructive') {
      decision = BLOCK;
      reasonCode = 'destructive-intent';
    } else if (classifiedKind === 'blocked-human-gate') {
      decision = BLOCK;
      reasonCode = 'human-authentication-gate';
    } else if (item?.disabled) {
      decision = BLOCK;
      reasonCode = 'disabled-control';
    } else if (item?.visible === false) {
      decision = BLOCK;
      reasonCode = 'not-visible';
    } else if (item?.type && String(item.type).toLowerCase() === 'submit') {
      decision = BLOCK;
      reasonCode = 'form-submit-not-eligible-for-autonomous-execution';
    } else if (classifiedKind === 'unknown' || classifiedKind === 'review-required') {
      decision = REVIEW_REQUIRED;
      reasonCode = 'action-needs-human-review';
    } else if (!safeIndexSet.has(sourceIndex)) {
      decision = BLOCK;
      reasonCode = 'outside-bounded-safe-candidate-set';
    }

    const sourceHistory = priorOutcomesFor(history, sourceRoute, semanticSignature);
    const priorSuccess = sourceHistory.filter(outcome => SUCCESS_OUTCOMES.has(outcome.outcomeStatus)).length;
    const repeatPenalty = sourceHistory.filter(outcome => NO_PROGRESS_OUTCOMES.has(outcome.outcomeStatus)).length;
    const legacyRank = legacyRankByIndex.has(sourceIndex) ? legacyRankByIndex.get(sourceIndex) : null;
    const scoringAction = safeActionByIndex.get(sourceIndex) || { ...item, kind: classifiedKind };
    const workflowRelevance = (Array.isArray(preferredActions) ? preferredActions : []).some(preferred => actionMatchesPreferred(scoringAction, preferred)) ? 1 : 0;
    const destinationNovelty = targetRoute && targetOrigin === expectedOrigin && !visitedRouteSet.has(targetRoute) ? 1 : 0;
    const previousOutcomeSuccess = priorSuccess > 0 ? 1 : 0;
    const legacyPriority = legacyRank === null ? 0 : orderedSafe.length - legacyRank;
    const executionCost = 1;
    const uncertainty = decision === ALLOW ? 0 : 1;
    const rankKey = [
      workflowRelevance,
      destinationNovelty,
      previousOutcomeSuccess,
      -repeatPenalty,
      legacyPriority,
      -sourceIndex
    ];

    const previouslyAttempted = excluded.has(candidateId);
    candidateRows.push({
      candidateId,
      sourceIndex,
      kind: candidateKind,
      semanticSignature,
      sourceRoute,
      targetRoute,
      targetOrigin,
      expectedObservationClass: item?.tag === 'a' && item?.href ? 'route-transition' : 'in-page-state-change',
      policyDecision: {
        decision,
        ruleVersion: 'adaptive-safety.v1',
        scopeReference: authorizationScopeRef || null,
        allowedOriginDecision,
        reasonCode
      },
      scores: decision === ALLOW ? {
        workflowRelevance,
        destinationNovelty,
        previousOutcomeSuccess,
        repeatPenalty,
        legacyPriority,
        executionCost,
        uncertainty,
        rankKey
      } : null,
      rankKey: decision === ALLOW ? rankKey : null,
      legacyRank,
      previouslyAttempted,
      previousAttemptReason: previouslyAttempted ? (sourceHistory.at(-1)?.outcomeStatus || 'already-attempted-this-step') : null,
      action: safeActionByIndex.get(sourceIndex) || item
    });
  });

  const eligible = candidateRows.filter(row =>
    row.policyDecision.decision === ALLOW &&
    !row.previouslyAttempted &&
    row.scores &&
    row.policyDecision.allowedOriginDecision !== 'origin-mismatch' &&
    row.policyDecision.allowedOriginDecision !== 'invalid-url' &&
    row.policyDecision.allowedOriginDecision !== 'unsupported-scheme' &&
    row.policyDecision.reasonCode !== 'current-origin-outside-authorized-scope'
  ).sort(compareRankKeys);

  const remainingTransitions = Math.max(0, Number(maxTransitions || 0) - Number(stepIndex || 0));
  let selected = null;
  let stopReasonCode = null;
  if (originMismatch) stopReasonCode = 'authorized-origin-mismatch';
  else if (remainingTransitions <= 0) stopReasonCode = 'transition-budget-exhausted';
  else if (!eligible.length) {
    const hasReview = candidateRows.some(row => row.policyDecision.decision === REVIEW_REQUIRED);
    const hasPermitted = candidateRows.some(row => row.policyDecision.decision === ALLOW);
    if (hasPermitted) stopReasonCode = 'no-unattempted-permitted-candidates';
    else if (hasReview) stopReasonCode = 'policy-review-required';
    else stopReasonCode = 'no-permitted-candidates';
  } else selected = eligible[0];

  const decisionId = hashId('decision', [
    runId,
    stepIndex,
    decisionOrdinal,
    sourceRoute || 'invalid-route',
    beforeStateSignature,
    selected?.candidateId || 'no-selection',
    stopReasonCode || 'candidate-selected'
  ].join('|'));

  const rankById = new Map(eligible.map((row, index) => [row.candidateId, index]));
  const decisionCandidates = candidateRows.map(row => {
    const rank = rankById.has(row.candidateId) ? rankById.get(row.candidateId) + 1 : null;
    let selectionStatus = row.policyDecision.decision === BLOCK ? 'BLOCKED' :
      row.policyDecision.decision === REVIEW_REQUIRED ? 'REVIEW_REQUIRED' :
      row.previouslyAttempted ? 'ALREADY_ATTEMPTED' :
      selected?.candidateId === row.candidateId ? 'SELECTED' : 'PERMITTED_NOT_SELECTED';
    let selectionReasonCode = row.policyDecision.reasonCode;
    if (selectionStatus === 'SELECTED') selectionReasonCode = selectionReasonCodeForSelected(selected, eligible[1]);
    else if (selectionStatus === 'ALREADY_ATTEMPTED') selectionReasonCode = 'not-reselected-after-' + String(row.previousAttemptReason || 'prior-attempt').replace(/[^a-z0-9-]/gi, '-').slice(0, 64);
    else if (selectionStatus === 'PERMITTED_NOT_SELECTED') selectionReasonCode = selected ? 'lower-deterministic-rank' : (stopReasonCode || 'not-selected');
    return {
      candidateId: row.candidateId,
      sourceIndex: row.sourceIndex,
      kind: row.kind,
      semanticSignature: row.semanticSignature,
      sourceRoute: row.sourceRoute,
      targetRoute: row.targetRoute,
      expectedObservationClass: row.expectedObservationClass,
      policyDecision: row.policyDecision,
      scores: row.scores,
      rank,
      selectionStatus,
      selectionReasonCode
    };
  });

  const decision = {
    schema: ADAPTIVE_DECISION_SCHEMA,
    plannerVersion: ADAPTIVE_PLANNER_VERSION,
    decisionId,
    runId: String(runId || 'unknown-run'),
    stepIndex: Number(stepIndex || 0),
    decisionOrdinal: Number(decisionOrdinal || 0),
    source: {
      origin: current.valid ? current.origin : null,
      route: sourceRoute,
      stateSignature: beforeStateSignature
    },
    budget: {
      maxTransitions: Number(maxTransitions || 0),
      transitionsRemaining: remainingTransitions,
      candidatesObserved: candidateRows.length,
      permittedCandidates: candidateRows.filter(row => row.policyDecision.decision === ALLOW).length,
      blockedCandidates: candidateRows.filter(row => row.policyDecision.decision === BLOCK).length,
      reviewRequiredCandidates: candidateRows.filter(row => row.policyDecision.decision === REVIEW_REQUIRED).length,
      policyDecisionBeforeRanking: true
    },
    candidates: decisionCandidates,
    selectedCandidateId: selected?.candidateId || null,
    decisionReasonCode: selected ? selectionReasonCode(selected, eligible[1]) : null,
    stopReasonCode,
    tieBreakRule: 'lexicographic-rank-descending-then-source-index-ascending',
    evidenceReferences: [{
      kind: 'page-snapshot',
      stateSignature: beforeStateSignature,
      route: sourceRoute
    }]
  };

  return {
    decision,
    selectedAction: selected?.action || null,
    selectedCandidate: selected ? decisionCandidates.find(row => row.candidateId === selected.candidateId) : null,
    rankedCandidateIds: eligible.map(row => row.candidateId)
  };
}

function selectionReasonCodeForSelected(selected, runnerUp) {
  return selectionReasonCode(selected, runnerUp);
}

export function buildAdaptiveOutcome({
  decision,
  candidate,
  before = {},
  after = {},
  executionStatus = 'unknown',
  settlement = null,
  authorizedOrigin = null,
  transitionIndex = 0
} = {}) {
  const beforeState = stateSignature(before);
  const afterState = stateSignature(after);
  const source = urlParts(before.url);
  const destination = urlParts(after.url);
  const sourceRoute = source.valid ? source.route : null;
  const targetRoute = destination.valid ? destination.route : null;
  const sourceOrigin = source.valid ? source.origin : null;
  const targetOrigin = destination.valid ? destination.origin : null;
  const routeChanged = Boolean(sourceRoute && targetRoute && sourceRoute !== targetRoute);
  const stateChanged = beforeState !== afterState;
  let outcomeStatus = 'no-visible-change';
  let nextChoiceReasonCode = 'replan-after-no-visible-change';

  if (authorizedOrigin && targetOrigin && targetOrigin !== authorizedOrigin) {
    outcomeStatus = 'out-of-authorized-origin';
    nextChoiceReasonCode = 'stop-on-origin-boundary';
  } else if (executionStatus !== 'observed') {
    outcomeStatus = 'execution-failed';
    nextChoiceReasonCode = 'replan-after-execution-failure';
  } else if (settlement && settlement.stable === false) {
    outcomeStatus = 'unstable-ambiguous';
    nextChoiceReasonCode = 'stop-or-review-unstable-runtime';
  } else if (routeChanged) {
    outcomeStatus = 'route-change-observed';
    nextChoiceReasonCode = 'continue-from-new-route';
  } else if (stateChanged) {
    outcomeStatus = 'state-change-observed';
    nextChoiceReasonCode = 'continue-from-new-state';
  }

  const hypothesisAnswered = candidate?.expectedObservationClass === 'route-transition'
    ? routeChanged
    : candidate?.expectedObservationClass === 'in-page-state-change' ? stateChanged : false;
  const outcomeId = hashId('outcome', [
    decision?.decisionId || '',
    candidate?.candidateId || '',
    outcomeStatus,
    beforeState,
    afterState,
    sourceRoute || '',
    targetRoute || '',
    transitionIndex
  ].join('|'));

  return {
    schema: ADAPTIVE_OUTCOME_SCHEMA,
    outcomeId,
    decisionId: decision?.decisionId || null,
    candidateId: candidate?.candidateId || null,
    semanticSignature: candidate?.semanticSignature || null,
    sourceRoute,
    targetRoute,
    beforeStateSignature: beforeState,
    afterStateSignature: afterState,
    routeChanged,
    stateChanged,
    executionStatus,
    outcomeStatus,
    settlement: settlement ? {
      stable: Boolean(settlement.stable),
      attempts: Number(settlement.attempts || 0),
      navigationRetries: Number(settlement.navigationRetries || 0)
    } : null,
    hypothesisAnswered,
    nextChoiceReasonCode,
    evidenceReferences: [{
      kind: 'journey-transition',
      transitionIndex: Number(transitionIndex || 0)
    }]
  };
}
