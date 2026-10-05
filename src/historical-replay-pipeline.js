import { behaviorDigest } from './deep-behavioral.js';
import { executeHistoricalReplayPlan } from './historical-replay-executor.js';
import { compareHistoricalReplay } from './historical-replay-comparison.js';

export const HISTORICAL_REPLAY_PIPELINE_SCHEMA = 'witness-historical-replay-pipeline.v1';

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))];
}

export async function runHistoricalReplayPipeline({
  archaeology = null,
  plan = null,
  replayId = null,
  repo = null,
  execute = null
} = {}) {
  const base = {
    schema: HISTORICAL_REPLAY_PIPELINE_SCHEMA,
    causal: false,
    causalClaim: 'historical-correlation-only',
    execution: 'not-run',
    safety: 'fail-closed'
  };

  if (!archaeology || archaeology.schema !== 'witness-behavior-archaeology.v1') {
    return { ...base, status: 'blocked', reason: 'INVALID_ARCHAEOLOGY_INPUT' };
  }
  if (!plan || plan.schema !== 'witness-historical-replay-plan.v1') {
    return { ...base, status: 'blocked', reason: 'INVALID_REPLAY_PLAN' };
  }
  if (plan.execution !== 'not-run' || plan.safety !== 'fail-closed') {
    return { ...base, status: 'blocked', reason: 'PLAN_NOT_EXECUTABLE' };
  }

  const candidate = (plan.candidates || []).find((item) => item.replayId === replayId);
  if (!candidate) {
    return { ...base, status: 'blocked', reason: 'REPLAY_CANDIDATE_NOT_FOUND' };
  }

  const execution = await executeHistoricalReplayPlan({
    plan,
    replayId,
    repo,
    execute
  });

  if (execution.execution !== 'completed' || execution.valid !== true) {
    return {
      ...base,
      status: execution.execution === 'blocked' ? 'blocked' : 'failed',
      execution: execution.execution,
      candidate,
      executionResult: execution,
      evidenceRefs: unique(execution.evidenceRefs),
      comparison: null
    };
  }

  const comparison = compareHistoricalReplay({
    archaeology,
    execution,
    replayId
  });

  const comparable = comparison.status === 'reproduced-known-behavior'
    || comparison.status === 'reproduced-known-bad-behavior';

  return {
    ...base,
    status: comparable ? 'reproduced' : 'completed',
    execution: 'completed',
    candidate,
    executionResult: execution,
    comparison,
    evidenceRefs: unique([
      ...execution.evidenceRefs,
      ...comparison.evidenceRefs
    ]),
    fingerprint: behaviorDigest({
      replayId,
      revision: execution.resolvedRevision,
      observedBehaviorDigest: comparison.observedBehaviorDigest || null,
      status: comparison.status
    }),
    limitation: 'This pipeline closes the historical replay loop but does not establish commit causality or upgrade the causal-proof ladder by itself.'
  };
}
