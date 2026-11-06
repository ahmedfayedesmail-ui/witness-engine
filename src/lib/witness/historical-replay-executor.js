import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const HISTORICAL_REPLAY_EXECUTION_SCHEMA = 'witness-historical-replay-execution.v1';

const execFileAsync = promisify(execFile);

async function runGit(repo, args, options = {}) {
  return execFileAsync('git', args, {
    cwd: repo,
    maxBuffer: 4 * 1024 * 1024,
    ...options
  });
}

function blocked(reason, extra = {}) {
  return {
    schema: HISTORICAL_REPLAY_EXECUTION_SCHEMA,
    execution: 'blocked',
    valid: false,
    safety: 'fail-closed',
    causal: false,
    causalClaim: 'historical-correlation-only',
    reason,
    ...extra
  };
}

export async function executeHistoricalReplayPlan({
  plan = null,
  replayId = null,
  repo = null,
  execute = null
} = {}) {
  if (!plan || plan.schema !== 'witness-historical-replay-plan.v1') {
    return blocked('INVALID_REPLAY_PLAN');
  }
  if (plan.execution !== 'not-run' || plan.safety !== 'fail-closed') {
    return blocked('PLAN_NOT_EXECUTABLE');
  }
  if (typeof execute !== 'function') {
    return blocked('EXECUTOR_REQUIRED');
  }
  if (!repo || typeof repo !== 'string') {
    return blocked('REPOSITORY_REQUIRED');
  }

  const candidate = (plan.candidates || []).find((item) => item.replayId === replayId);
  if (!candidate) {
    return blocked('REPLAY_CANDIDATE_NOT_FOUND');
  }
  if (candidate.execution !== 'not-run') {
    return blocked('REPLAY_ALREADY_EXECUTED');
  }

  const sourceRepo = path.resolve(repo);
  let sourceTop;
  try {
    const { stdout } = await runGit(sourceRepo, ['rev-parse', '--show-toplevel']);
    sourceTop = path.resolve(stdout.trim());
    const { stdout: revisionType } = await runGit(sourceRepo, ['cat-file', '-t', candidate.sha]);
    if (revisionType.trim() !== 'commit') {
      return blocked('REVISION_NOT_A_COMMIT', { revision: candidate.revision });
    }
  } catch (error) {
    return blocked('LOCAL_GIT_REPOSITORY_REQUIRED', {
      error: String(error?.message || error || 'git validation failed').slice(0, 1200)
    });
  }

  const worktreePath = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-historical-replay-'));
  let attached = false;
  let executionOutput = null;
  let executionError = null;
  let resolvedRevision = null;
  let cleanupError = null;
  let result = null;

  try {
    await runGit(sourceTop, ['worktree', 'add', '--detach', worktreePath, candidate.sha]);
    attached = true;

    const { stdout: head } = await runGit(worktreePath, ['rev-parse', 'HEAD']);
    resolvedRevision = head.trim();

    const { stdout: status } = await runGit(worktreePath, ['status', '--porcelain']);
    if (status.trim()) {
      result = blocked('HISTORICAL_WORKTREE_NOT_CLEAN', {
        revision: resolvedRevision
      });
    } else {
      try {
        executionOutput = await execute({
          worktreePath,
          revision: resolvedRevision,
          candidate: structuredClone(candidate),
          mode: 'historical-local'
        });
      } catch (error) {
        executionError = String(error?.message || error || 'historical replay executor failed').slice(0, 1200);
      }

      if (executionError) {
        result = {
          schema: HISTORICAL_REPLAY_EXECUTION_SCHEMA,
          execution: 'failed',
          valid: false,
          safety: 'fail-closed',
          causal: false,
          causalClaim: 'historical-correlation-only',
          replayId: candidate.replayId,
          requestedRevision: candidate.revision,
          resolvedRevision,
          observation: null,
          evidenceRefs: [],
          error: executionError
        };
      } else {
        result = {
          schema: HISTORICAL_REPLAY_EXECUTION_SCHEMA,
          execution: 'completed',
          valid: true,
          safety: 'fail-closed',
          causal: false,
          causalClaim: 'historical-correlation-only',
          replayId: candidate.replayId,
          requestedRevision: candidate.revision,
          resolvedRevision,
          observation: executionOutput == null ? {} : structuredClone(executionOutput),
          evidenceRefs: Array.isArray(executionOutput?.evidenceRefs)
            ? [...new Set(executionOutput.evidenceRefs.map(String))]
            : [],
          limitation: 'Historical replay executed in an isolated local worktree. Replay completion does not by itself establish commit causality.'
        };
      }
    }
    return result;
  } catch (error) {
    result = {
      schema: HISTORICAL_REPLAY_EXECUTION_SCHEMA,
      execution: 'failed',
      valid: false,
      safety: 'fail-closed',
      causal: false,
      causalClaim: 'historical-correlation-only',
      replayId: candidate.replayId,
      requestedRevision: candidate.revision,
      resolvedRevision,
      observation: executionOutput,
      evidenceRefs: [],
      error: String(error?.message || error || 'historical replay setup failed').slice(0, 1200)
    };
  } finally {
    if (attached) {
      try {
        await runGit(sourceTop, ['worktree', 'remove', '--force', worktreePath]);
      } catch (error) {
        cleanupError = String(error?.message || error || 'worktree cleanup failed').slice(0, 1200);
      }
    }
    try {
      await fs.rm(worktreePath, { recursive: true, force: true });
    } catch {}
    if (cleanupError && result) {
      result = {
        ...result,
        execution: 'failed',
        valid: false,
        reason: 'WORKTREE_CLEANUP_FAILED',
        cleanupError
      };
    }
  }

  return result;
}
