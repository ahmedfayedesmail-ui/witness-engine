import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { behaviorDigest, normalizeBehaviorTimeline } from '../src/deep-behavioral.js';
import { planHistoricalReplay } from '../src/historical-replay-planner.js';
import {
  HISTORICAL_REPLAY_WINDOW_SCHEMA,
  planHistoricalReplayWindow,
  runHistoricalReplayWindow
} from '../src/historical-replay-window.js';

const execFileAsync = promisify(execFile);

function makeArchaeology({ goodSha, midSha, badSha, goodDigest, badDigest }) {
  return {
    schema: 'witness-behavior-archaeology.v1',
    firstKnownBadRevision: badSha,
    introductionWindow: {
      lastKnownGood: goodSha,
      firstKnownBad: badSha
    },
    history: [
      {
        sha: badSha,
        revision: badSha,
        message: 'known bad',
        behaviorObserved: true,
        badObserved: true,
        behaviorDigests: [badDigest],
        observedRuns: ['run-bad']
      },
      {
        sha: midSha,
        revision: midSha,
        message: 'suspected transition revision',
        behaviorObserved: true,
        badObserved: false,
        behaviorDigests: [],
        observedRuns: ['run-mid']
      },
      {
        sha: goodSha,
        revision: goodSha,
        message: 'known good',
        behaviorObserved: true,
        badObserved: false,
        behaviorDigests: [goodDigest],
        observedRuns: ['run-good']
      }
    ]
  };
}

test('historical replay window plan preserves both anchors, orders older to newer, and reports bounds', () => {
  const archaeology = {
    schema: 'witness-behavior-archaeology.v1',
    firstKnownBadRevision: 'bad',
    introductionWindow: {
      lastKnownGood: 'good',
      firstKnownBad: 'bad'
    },
    history: [
      { sha: 'bad', revision: 'bad', behaviorObserved: true, badObserved: true, behaviorDigests: ['bad-digest'] },
      { sha: 'mid', revision: 'mid', behaviorObserved: false },
      { sha: 'older-mid', revision: 'older-mid', behaviorObserved: false },
      { sha: 'good', revision: 'good', behaviorObserved: true, behaviorDigests: ['good-digest'] }
    ]
  };

  const plan = planHistoricalReplay({
    archaeology,
    maxReplays: 4,
    maxHistoryDistance: 3
  });

  const windowPlan = planHistoricalReplayWindow({
    archaeology,
    plan,
    maxWindowReplays: 3
  });

  assert.equal(windowPlan.schema, HISTORICAL_REPLAY_WINDOW_SCHEMA);
  assert.equal(windowPlan.status, 'planned');
  assert.equal(windowPlan.execution, 'not-run');
  assert.equal(windowPlan.safety, 'fail-closed');
  assert.equal(windowPlan.causal, false);
  assert.deepEqual(
    windowPlan.candidates.map(candidate => candidate.revision),
    ['good', 'mid', 'bad']
  );
  assert.deepEqual(windowPlan.candidates.map(candidate => candidate.role), [
    'last-known-good',
    'between-known-window',
    'first-known-bad'
  ]);
  assert.equal(windowPlan.summary.interiorEligible, 2);
  assert.equal(windowPlan.summary.planned, 3);
  assert.equal(windowPlan.summary.budgetExhausted, true);
  assert.equal(windowPlan.summary.exhaustiveWithinBounds, false);
  assert.ok(windowPlan.planId.startsWith('hist-window:'));
  assert.match(windowPlan.limitation, /does not establish that a commit caused/i);
});

test('historical replay window closes good -> transition -> bad with isolated replays and no causal overclaim', async () => {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-historical-window-'));
  try {
    const git = async (...args) =>
      execFileAsync('git', args, {
        cwd: repoDir,
        maxBuffer: 1024 * 1024
      });

    await git('init', '-b', 'main');
    await git('config', 'user.email', 'witness-test@example.invalid');
    await git('config', 'user.name', 'WITNESS Test');

    const goodEvents = normalizeBehaviorTimeline([
      {
        id: 'good-1',
        sequence: 1,
        kind: 'order-created',
        name: 'create-order',
        afterState: 'confirmed'
      }
    ]);
    const badEvents = normalizeBehaviorTimeline([
      {
        id: 'bad-1',
        sequence: 1,
        kind: 'order-created',
        name: 'create-order',
        afterState: 'pending'
      },
      {
        id: 'bad-2',
        sequence: 2,
        kind: 'payment-paid',
        name: 'payment-webhook',
        afterState: 'paid-pending'
      }
    ]);
    const goodDigest = behaviorDigest(goodEvents);
    const badDigest = behaviorDigest(badEvents);

    await fs.writeFile(path.join(repoDir, 'behavior.txt'), 'good\n', 'utf8');
    await git('add', 'behavior.txt');
    await git('commit', '-m', 'known good');
    const { stdout: goodRaw } = await git('rev-parse', 'HEAD');
    const goodSha = goodRaw.trim();

    await fs.writeFile(path.join(repoDir, 'behavior.txt'), 'bad\n', 'utf8');
    await git('add', 'behavior.txt');
    await git('commit', '-m', 'suspected transition');
    const { stdout: midRaw } = await git('rev-parse', 'HEAD');
    const midSha = midRaw.trim();

    await fs.writeFile(path.join(repoDir, 'behavior.txt'), 'bad-final\n', 'utf8');
    await git('add', 'behavior.txt');
    await git('commit', '-m', 'known bad');
    const { stdout: badRaw } = await git('rev-parse', 'HEAD');
    const badSha = badRaw.trim();

    const archaeology = makeArchaeology({
      goodSha,
      midSha,
      badSha,
      goodDigest,
      badDigest
    });
    const replayPlan = planHistoricalReplay({
      archaeology,
      maxReplays: 3,
      maxHistoryDistance: 2
    });

    const windowResult = await runHistoricalReplayWindow({
      archaeology,
      plan: replayPlan,
      repo: repoDir,
      maxWindowReplays: 3,
      execute: async ({ worktreePath, revision }) => {
        const source = (await fs.readFile(path.join(worktreePath, 'behavior.txt'), 'utf8')).trim();
        const behaviorEvents = source === 'good' ? goodEvents : badEvents;
        return {
          revision,
          behaviorEvents,
          stateDigest: source === 'good' ? 'state-good' : 'state-bad',
          evidenceRefs: ['historical-window:' + revision]
        };
      }
    });

    assert.equal(windowResult.schema, HISTORICAL_REPLAY_WINDOW_SCHEMA);
    assert.equal(windowResult.status, 'historical-transition-localized');
    assert.equal(windowResult.execution, 'completed');
    assert.equal(windowResult.safety, 'fail-closed');
    assert.equal(windowResult.causal, false);
    assert.equal(windowResult.causalClaim, 'historical-correlation-only');

    assert.deepEqual(
      windowResult.records.map(record => record.revision),
      [goodSha, midSha, badSha]
    );
    assert.deepEqual(
      windowResult.records.map(record => record.comparisonStatus),
      [
        'reproduced-known-behavior',
        'reproduced-known-bad-behavior',
        'reproduced-known-bad-behavior'
      ]
    );

    assert.equal(windowResult.transition.changed, true);
    assert.equal(windowResult.transition.behaviorChanged, true);
    assert.equal(windowResult.transition.stateChanged, true);
    assert.equal(windowResult.transition.evidenceSufficient, true);
    assert.equal(windowResult.transition.localization.status, 'localized-known-bad-reproduction');
    assert.equal(windowResult.transition.localization.revision, midSha);
    assert.equal(windowResult.transition.localization.historyIndex, 1);

    assert.equal(windowResult.summary.planned, 3);
    assert.equal(windowResult.summary.executed, 3);
    assert.equal(windowResult.summary.completed, 3);
    assert.equal(windowResult.summary.evidenceBacked, 3);
    assert.equal(windowResult.summary.budgetExhausted, false);
    assert.equal(windowResult.summary.exhaustiveWithinBounds, true);
    assert.equal(windowResult.evidenceRefs.length, 3);
    assert.ok(windowResult.fingerprint.match(/^[a-f0-9]{64}$/));
    assert.match(windowResult.limitation, /does not establish commit causality/i);

    const sourceContent = await fs.readFile(path.join(repoDir, 'behavior.txt'), 'utf8');
    assert.equal(sourceContent.trim(), 'bad-final');
    const { stdout: sourceStatus } = await git('status', '--porcelain');
    assert.equal(sourceStatus.trim(), '');
    const { stdout: worktrees } = await git('worktree', 'list', '--porcelain');
    assert.equal((worktrees.match(/worktree /g) || []).length, 1);
  } finally {
    await fs.rm(repoDir, { recursive: true, force: true });
  }
});

test('historical replay window fails closed when an explicit replay selection omits an anchor', () => {
  const archaeology = {
    schema: 'witness-behavior-archaeology.v1',
    firstKnownBadRevision: 'bad',
    introductionWindow: { lastKnownGood: 'good', firstKnownBad: 'bad' },
    history: [
      { sha: 'bad', behaviorObserved: true, badObserved: true, behaviorDigests: ['bad'] },
      { sha: 'good', behaviorObserved: true, behaviorDigests: ['good'] }
    ]
  };
  const plan = planHistoricalReplay({
    archaeology,
    maxReplays: 2,
    maxHistoryDistance: 1
  });
  const good = plan.candidates.find(candidate => candidate.role === 'last-known-good');

  const resultPromise = runHistoricalReplayWindow({
    archaeology,
    plan,
    replayIds: [good.replayId],
    maxWindowReplays: 2
  });

  return resultPromise.then(result => {
    assert.equal(result.schema, HISTORICAL_REPLAY_WINDOW_SCHEMA);
    assert.equal(result.status, 'blocked');
    assert.equal(result.reason, 'WINDOW_REQUIRES_BOTH_ANCHORS');
    assert.equal(result.execution, 'not-run');
    assert.equal(result.causal, false);
  });
});
