import fs from 'node:fs/promises';
import path from 'node:path';

import {
  analyzeCounterfactual,
  behaviorDigest,
  findReachableInvalidStates,
  normalizeBehaviorTimeline,
  stateViolatesForbiddenInvariant
} from './deep-behavioral.js';
import { buildAlignedCausalProof } from './aligned-causal-proof.js';

export const DEEP_BEHAVIOR_CASE_SCHEMA = 'witness-deep-behavior-case.v1';

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))];
}

function sha(value) {
  return behaviorDigest(value);
}

function summarizeInput(name, value, filePath) {
  return {
    name,
    file: filePath ? path.resolve(filePath) : null,
    present: value !== null && value !== undefined,
    digest: value === null || value === undefined ? null : sha(value)
  };
}

function blocked(reason, extra = {}) {
  return {
    schema: DEEP_BEHAVIOR_CASE_SCHEMA,
    status: 'blocked',
    causal: false,
    causalClaim: 'historical-correlation-only',
    reason,
    proof: null,
    evidenceRefs: [],
    ...extra
  };
}

export async function readDeepBehaviorCaseInputs({
  historicalWindowFile = null,
  counterfactualExecutionFile = null,
  replayEvidenceFile = null,
  invalidStateEvidenceFile = null,
  invariantFile = null,
  initialStateFile = null
} = {}) {
  const specs = [
    ['historicalWindow', historicalWindowFile],
    ['counterfactualExecution', counterfactualExecutionFile],
    ['replayEvidence', replayEvidenceFile],
    ['invalidStateEvidence', invalidStateEvidenceFile],
    ['invariant', invariantFile],
    ['initialState', initialStateFile]
  ];

  const result = {};
  for (const [name, file] of specs) {
    if (!file) {
      result[name] = null;
      continue;
    }
    const resolved = path.resolve(file);
    try {
      result[name] = JSON.parse(await fs.readFile(resolved, 'utf8'));
    } catch (error) {
      throw new Error('Unable to read ' + name + ' JSON from "' + resolved + '": ' + String(error?.message || error).slice(0, 300));
    }
  }
  return result;
}

export function buildDeepBehaviorCase({
  historicalWindow = null,
  counterfactualExecution = null,
  replayEvidence = null,
  invalidStateEvidence = null,
  invariant = null,
  initialState = {},
  minimizeReplay = null,
  inputFiles = {},
  commercialDepth = 'full'
} = {}) {
  if (!historicalWindow || historicalWindow.schema !== 'witness-historical-replay-window.v1') {
    return blocked('HISTORICAL_WINDOW_REQUIRED');
  }
  if (!counterfactualExecution || counterfactualExecution.schema !== 'witness-counterfactual-execution.v1') {
    return blocked('COUNTERFACTUAL_EXECUTION_REQUIRED');
  }

  if (commercialDepth === 'basic') {
    if (!invariant?.id || invariant.type !== 'forbidden-state') {
      return blocked('BASIC_REACHABILITY_INPUTS_REQUIRED', {
        commercialDepth: 'basic'
      });
    }
    // Same execution and digest checks as the full path's evidence bridge.
    if (counterfactualExecution.execution !== 'completed' || counterfactualExecution.valid !== true) {
      return blocked('INVALID_COUNTERFACTUAL_EXECUTION', { commercialDepth: 'basic' });
    }
    const baselineTimeline = normalizeBehaviorTimeline(counterfactualExecution.baselineEvents || []);
    const counterfactualTimeline = normalizeBehaviorTimeline(counterfactualExecution.counterfactualEvents || []);
    if (!baselineTimeline.length || !counterfactualTimeline.length) {
      return blocked('COUNTERFACTUAL_TIMELINE_MISSING', { commercialDepth: 'basic' });
    }
    if (
      counterfactualExecution.baselineDigest !== behaviorDigest(baselineTimeline) ||
      counterfactualExecution.counterfactualDigest !== behaviorDigest(counterfactualTimeline)
    ) {
      return blocked('CURRENT_EXECUTION_DIGEST_MISMATCH', { commercialDepth: 'basic' });
    }
    // A state that is invalid before any transition was not reached by the counterfactual.
    if (stateViolatesForbiddenInvariant(initialState, invariant)) {
      return blocked('INITIAL_STATE_ALREADY_INVALID', { commercialDepth: 'basic' });
    }
    const comparison = analyzeCounterfactual({
      baseline: baselineTimeline,
      variant: counterfactualTimeline,
      intervention: counterfactualExecution.intervention || null
    });
    const causalClaim = comparison.causalSupport === true ? 'intervention-supported' : 'observed';

    const snapshots = new Map(
      (Array.isArray(counterfactualExecution.stateSnapshots) ? counterfactualExecution.stateSnapshots : [])
        .map(snapshot => [String(snapshot.eventId), snapshot])
    );
    const transitions = (Array.isArray(counterfactualExecution.counterfactualEvents)
      ? counterfactualExecution.counterfactualEvents
      : []
    ).map(event => ({
      id: String(event.id),
      afterState: snapshots.get(String(event.id))?.state,
      evidenceRefs: [
        ...(event.evidenceRefs || []),
        ...(snapshots.get(String(event.id))?.evidenceRefs || [])
      ]
    }));

    const reachability = findReachableInvalidStates({
      initialState,
      transitions,
      invariants: [invariant]
    });

    const evidenceRefs = unique([
      ...(historicalWindow.evidenceRefs || []),
      ...(counterfactualExecution.executorEvidenceRefs || []),
      ...(invalidStateEvidence?.evidenceRefs || []),
      ...(reachability.reachableInvalidStates || []).flatMap(candidate => candidate.evidenceRefs || [])
    ]);

    return {
      schema: DEEP_BEHAVIOR_CASE_SCHEMA,
      status: 'evidence-aligned',
      execution: 'analysis-only',
      safety: 'fail-closed',
      causal: false,
      causalClaim,
      inputs: [
        summarizeInput('historicalWindow', historicalWindow, inputFiles.historicalWindow),
        summarizeInput('counterfactualExecution', counterfactualExecution, inputFiles.counterfactualExecution),
        summarizeInput('replayEvidence', replayEvidence, inputFiles.replayEvidence),
        summarizeInput('invalidStateEvidence', invalidStateEvidence, inputFiles.invalidStateEvidence),
        summarizeInput('invariant', invariant, inputFiles.invariant),
        summarizeInput('initialState', initialState, inputFiles.initialState)
      ],
      historical: {
        planId: historicalWindow.planId || null,
        status: historicalWindow.status || null,
        anchors: clone(historicalWindow.anchors || null),
        transition: clone(historicalWindow.transition || null),
        fingerprint: historicalWindow.fingerprint || null
      },
      counterfactual: {
        execution: counterfactualExecution.execution || null,
        valid: counterfactualExecution.valid === true,
        planId: counterfactualExecution.planId || null,
        planLimits: clone(counterfactualExecution.planLimits || null),
        intervention: clone(counterfactualExecution.intervention || null),
        baselineDigest: counterfactualExecution.baselineDigest || null,
        counterfactualDigest: counterfactualExecution.counterfactualDigest || null
      },
      reachability: {
        summary: clone(reachability.summary || null),
        reachableInvalidStates: clone(reachability.reachableInvalidStates || [])
      },
      bridge: null,
      proof: null,
      verification: null,
      proofPipeline: null,
      evidenceRefs,
      nextAction: reachability.summary?.reachableInvalidStates
        ? 'Use Enterprise Shield full deep behavior proof for independent replay, minimized-path verification, and causal proof handoff.'
        : 'No reachable invalid state was established by the supplied invariant and transition evidence.',
      fingerprint: sha({
        schema: DEEP_BEHAVIOR_CASE_SCHEMA,
        commercialDepth: 'basic',
        historical: historicalWindow.fingerprint || null,
        counterfactual: counterfactualExecution.counterfactualDigest || null,
        reachability: reachability.summary || null,
        evidenceRefs
      }),
      limitation: 'Pro Deep Behavioral analysis is bounded and evidence-backed. It can plan/analyze interventions and establish reachable invalid states from explicit invariants, but it does not expose Enterprise full causal-proof promotion.'
    };
  }

  const aligned = buildAlignedCausalProof({
    historicalWindow,
    counterfactualExecution,
    replayEvidence,
    invalidStateEvidence,
    invariant,
    initialState,
    minimizeReplay
  });

  const evidenceRefs = unique([
    ...(historicalWindow.evidenceRefs || []),
    ...(counterfactualExecution.executorEvidenceRefs || []),
    ...(replayEvidence?.evidenceRefs || []),
    ...(invalidStateEvidence?.evidenceRefs || []),
    ...(aligned.bridge?.evidenceRefs || []),
    ...(aligned.proof?.evidenceRefs || [])
  ]);

  const inputSummary = [
    summarizeInput('historicalWindow', historicalWindow, inputFiles.historicalWindow),
    summarizeInput('counterfactualExecution', counterfactualExecution, inputFiles.counterfactualExecution),
    summarizeInput('replayEvidence', replayEvidence, inputFiles.replayEvidence),
    summarizeInput('invalidStateEvidence', invalidStateEvidence, inputFiles.invalidStateEvidence),
    summarizeInput('invariant', invariant, inputFiles.invariant),
    summarizeInput('initialState', initialState, inputFiles.initialState)
  ];

  let status = 'evidence-aligned';
  if (aligned.status === 'verified' && aligned.causalClaim === 'full-causal-proof') {
    status = 'full-causal-proof-verified';
  } else if (aligned.status === 'verified' && aligned.causalClaim === 'replay-proven') {
    status = 'replay-proven-verified';
  } else if (aligned.status === 'blocked') {
    status = 'evidence-incomplete';
  }

  const nextAction = status === 'full-causal-proof-verified'
    ? 'Review and publish the verified proof through the existing proof publication path.'
    : status === 'replay-proven-verified'
      ? 'Collect and align the remaining invalid-state evidence before claiming full causal proof.'
      : 'Supply the missing or inconsistent evidence identified by the nested bridge/proof result.';

  const result = {
    schema: DEEP_BEHAVIOR_CASE_SCHEMA,
    status,
    execution: 'analysis-only',
    safety: 'fail-closed',
    causal: aligned.status === 'verified' ? aligned.causal : false,
    causalClaim: aligned.status === 'verified'
      ? aligned.causalClaim
      : 'historical-correlation-only',
    inputs: inputSummary,
    historical: {
      planId: historicalWindow.planId || null,
      status: historicalWindow.status || null,
      anchors: clone(historicalWindow.anchors || null),
      transition: clone(historicalWindow.transition || null),
      fingerprint: historicalWindow.fingerprint || null
    },
    counterfactual: {
      execution: counterfactualExecution.execution || null,
      valid: counterfactualExecution.valid === true,
      planId: counterfactualExecution.planId || null,
      planLimits: clone(counterfactualExecution.planLimits || null),
      intervention: clone(counterfactualExecution.intervention || null),
      baselineDigest: counterfactualExecution.baselineDigest || null,
      counterfactualDigest: counterfactualExecution.counterfactualDigest || null
    },
    bridge: clone(aligned.bridge || null),
    proof: clone(aligned.proof || null),
    verification: clone(aligned.verification || null),
    proofPipeline: clone(aligned.proofPipeline || aligned.pipeline || null),
    evidenceRefs,
    nextAction,
    fingerprint: sha({
      schema: DEEP_BEHAVIOR_CASE_SCHEMA,
      status,
      causalClaim: aligned.status === 'verified' ? aligned.causalClaim : 'historical-correlation-only',
      inputs: inputSummary.map((item) => ({name: item.name, digest: item.digest})),
      evidenceRefs
    }),
    limitation: 'This case workflow composes existing bounded evidence and proof components. It performs no browser exploration, Git replay, production mutation, signing, or billing action. Causal claims are emitted only when the existing verified proof handoff accepts the supplied evidence.'
  };

  return result;
}

export async function buildDeepBehaviorCaseFromFiles(options = {}) {
  const inputs = await readDeepBehaviorCaseInputs(options);
  return buildDeepBehaviorCase({
    ...inputs,
    initialState: inputs.initialState || {},
    inputFiles: {
      historicalWindow: options.historicalWindowFile,
      counterfactualExecution: options.counterfactualExecutionFile,
      replayEvidence: options.replayEvidenceFile,
      invalidStateEvidence: options.invalidStateEvidenceFile,
      invariant: options.invariantFile,
      initialState: options.initialStateFile
    },
    minimizeReplay: options.minimizeReplay || null,
    commercialDepth: options.commercialDepth || 'full'
  });
}
