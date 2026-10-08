import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

import {
  behaviorDigest,
  buildBehavioralArchaeologyFromMemory,
  findReachableInvalidStates,
  minimizePath,
  normalizeBehaviorTimeline
} from '../src/deep-behavioral.js';
import {buildDeepBehaviorCase} from '../src/deep-behavior-case.js';
import {verifyDeepBehaviorProof} from '../src/deep-behavior-proof.js';
import {planHistoricalReplay} from '../src/historical-replay-planner.js';
import {planHistoricalReplayWindow, runHistoricalReplayWindow} from '../src/historical-replay-window.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stateForEvent(event) {
  if (event.id === 'e4-cf') return {order: {status: 'pending', payment: 'paid'}};
  if (event.id === 'e2-cf') return {order: {status: 'confirmed', payment: 'paid'}};
  if (event.id === 'e3-cf') return {order: {status: 'draft', payment: 'authorized'}};
  return {order: {status: 'draft', payment: 'unpaid'}};
}

function makeExecution(baseline, counterfactual, intervention) {
  return {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    branchId: 'cf:closure-fixture',
    intervention,
    baselineDigest: behaviorDigest(baseline),
    counterfactualDigest: behaviorDigest(counterfactual),
    baselineEvents: baseline,
    counterfactualEvents: counterfactual,
    stateSnapshots: counterfactual.map(event => ({
      eventId: String(event.id),
      state: stateForEvent(event),
      evidenceRefs: [...event.evidenceRefs]
    })),
    executorEvidenceRefs: ['fixture:counterfactual-execution']
  };
}

async function startFixture() {
  const maxAttempts = 3;
  const startupTimeoutMs = 10000;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const port = 10000 + Math.floor(Math.random() * 800);
    const child = execFile(process.execPath, [path.join(ROOT, 'fixtures/deep-behavior-race/server.mjs')], {
      cwd: ROOT,
      env: {...process.env, PORT: String(port)},
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    child.stderr.on('data', data => {
      stderr += String(data);
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });

    const terminate = async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      if (process.platform === 'win32') {
        await execFileAsync('taskkill', ['/pid', String(child.pid), '/t', '/f']).catch(() => {});
        return;
      }
      child.kill('SIGTERM');
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    };

    try {
      const deadline = Date.now() + startupTimeoutMs;
      let lastError = null;
      while (Date.now() < deadline) {
        if (child.exitCode !== null) {
          throw new Error('fixture-exited:' + child.exitCode + (stderr ? ':' + stderr.trim().slice(0, 600) : ''));
        }
        try {
          const response = await fetch('http://127.0.0.1:' + port + '/scenario', {cache: 'no-store'});
          if (response.ok) {
            return {
              url: 'http://127.0.0.1:' + port + '/scenario',
              async close() {
                await terminate();
              }
            };
          }
          lastError = new Error('fixture-http-status:' + response.status);
        } catch (error) {
          lastError = error;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }

      throw new Error('fixture-start-timeout' + (lastError ? ':' + String(lastError.message || lastError).slice(0, 300) : ''));
    } catch (error) {
      await terminate();
      if (attempt === maxAttempts) throw error;
    }
  }

  throw new Error('fixture-start-failed');
}

async function git(cwd, ...args) {
  const {stdout} = await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
      GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z'
    }
  });
  return stdout.trim();
}

async function makeHistoricalRepository(dir) {
  await git(dir, 'init', '-q');
  await git(dir, 'config', 'user.email', 'witness-fixture@example.invalid');
  await git(dir, 'config', 'user.name', 'WITNESS Fixture');

  await fs.writeFile(path.join(dir, 'behavior.txt'), 'known-good\n');
  await git(dir, 'add', 'behavior.txt');
  await git(dir, 'commit', '-q', '-m', 'known good behavior');
  const goodSha = await git(dir, 'rev-parse', 'HEAD');

  await fs.writeFile(path.join(dir, 'behavior.txt'), 'known-bad-intermediate\n');
  await git(dir, 'add', 'behavior.txt');
  await git(dir, 'commit', '-q', '-m', 'reproduced bad behavior');
  const badIntermediateSha = await git(dir, 'rev-parse', 'HEAD');

  await fs.writeFile(path.join(dir, 'behavior.txt'), 'known-bad\n');
  await git(dir, 'add', 'behavior.txt');
  await git(dir, 'commit', '-q', '-m', 'first known bad behavior');
  const badSha = await git(dir, 'rev-parse', 'HEAD');

  return {
    goodSha,
    badIntermediateSha,
    badSha,
    history: [
      {sha: badSha, timestamp: '2026-01-03T00:00:00Z', message: 'first known bad behavior'},
      {sha: badIntermediateSha, timestamp: '2026-01-02T00:00:00Z', message: 'reproduced bad behavior'},
      {sha: goodSha, timestamp: '2026-01-01T00:00:00Z', message: 'known good behavior'}
    ]
  };
}

async function buildClosureRun() {
  const fixture = await startFixture();
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-deep-closure-'));
  try {
    const payload = await (await fetch(fixture.url)).json();
    const baseline = normalizeBehaviorTimeline(payload.scenarios.baseline);
    const counterfactual = normalizeBehaviorTimeline(payload.scenarios.counterfactual);
    const invariant = payload.invariant;
    const intervention = {
      type: 'reorder-events',
      firstEventId: 'e2',
      secondEventId: 'e4',
      bounded: true,
      safe: true,
      safeFixtureOnly: true
    };

    const comparison = {
      baselineDigest: behaviorDigest(baseline),
      counterfactualDigest: behaviorDigest(counterfactual),
      changed: behaviorDigest(baseline) !== behaviorDigest(counterfactual)
    };
    assert.equal(comparison.changed, true);

    const reachability = findReachableInvalidStates({
      initialState: {
        order: {status: 'draft', payment: 'unpaid'}
      },
      transitions: counterfactual.map(event => ({
        id: event.id,
        afterState: stateForEvent(event),
        evidenceRefs: event.evidenceRefs
      })),
      invariants: [invariant]
    });
    assert.equal(reachability.summary.reachableInvalidStates, 1);

    const minimized = minimizePath(
      counterfactual,
      candidate => candidate.some(event => event.id === 'e4-cf')
    );
    assert.ok(minimized.events.length < counterfactual.length);
    assert.equal(minimized.minimality, 'bounded-greedy');

    const execution = makeExecution(baseline, counterfactual, intervention);
    const replayEvidence = {
      status: 'reproduced',
      independent: true,
      baselineEvents: baseline,
      counterfactualEvents: counterfactual,
      minimizedEvents: minimized.events,
      minimizedInvalid: true,
      invariantId: invariant.id,
      minimality: minimized.minimality,
      evidenceRefs: [
        'fixture:independent-replay',
        'fixture:minimized-replay'
      ]
    };
    const invalidStateEvidence = {
      status: 'reached',
      invariantId: invariant.id,
      stateDigest: behaviorDigest(reachability.reachableInvalidStates[0].state),
      evidenceRefs: ['fixture:reachable-invalid-state']
    };

    const historicalRepo = path.join(temp, 'history');
    await fs.mkdir(historicalRepo);
    const historyRepo = await makeHistoricalRepository(historicalRepo);

    const goodRun = {
      runId: 'fixture:good',
      repositoryHead: historyRepo.goodSha,
      behaviorDigest: behaviorDigest(baseline),
      findingCount: 0,
      riskBand: 'low',
      gateStatus: 'PASS',
      createdAt: '2026-01-01T00:00:00Z'
    };
    const badRun = {
      runId: 'fixture:bad-intermediate',
      repositoryHead: historyRepo.badIntermediateSha,
      behaviorDigest: behaviorDigest(counterfactual),
      findingCount: 0,
      riskBand: 'low',
      gateStatus: 'PASS',
      createdAt: '2026-01-02T00:00:00Z'
    };
    const firstBadRun = {
      runId: 'fixture:first-known-bad',
      repositoryHead: historyRepo.badSha,
      behaviorDigest: behaviorDigest(counterfactual),
      findingCount: 1,
      riskBand: 'medium',
      gateStatus: 'FAIL',
      createdAt: '2026-01-03T00:00:00Z'
    };

    const archaeology = buildBehavioralArchaeologyFromMemory({
      memory: {runs: [goodRun, badRun, firstBadRun]},
      gitHistory: historyRepo.history
    });
    const historicalPlan = planHistoricalReplay({
      archaeology,
      maxReplays: 3,
      maxHistoryDistance: 2
    });
    assert.equal(historicalPlan.status, 'planned');

    const historicalWindow = await runHistoricalReplayWindow({
      archaeology,
      plan: historicalPlan,
      replayIds: historicalPlan.candidates.map(candidate => candidate.replayId),
      repo: historicalRepo,
      maxWindowReplays: 3,
      execute: async ({candidate}) => ({
        behaviorEvents: candidate.role === 'last-known-good' ? baseline : counterfactual,
        behaviorDigest: candidate.role === 'last-known-good'
          ? behaviorDigest(baseline)
          : behaviorDigest(counterfactual),
        evidenceRefs: ['fixture:historical:' + candidate.role]
      })
    });
    assert.equal(historicalWindow.status, 'historical-transition-localized');
    assert.equal(historicalWindow.causal, false);
    assert.equal(historicalWindow.causalClaim, 'historical-correlation-only');

    const deepCase = buildDeepBehaviorCase({
      historicalWindow,
      counterfactualExecution: execution,
      replayEvidence,
      invalidStateEvidence,
      invariant,
      initialState: {
        order: {status: 'draft'},
        payment: {status: 'unpaid'}
      }
    });

    assert.equal(deepCase.status, 'full-causal-proof-verified');
    assert.equal(deepCase.causal, true);
    assert.equal(deepCase.causalClaim, 'full-causal-proof');
    assert.equal(deepCase.execution, 'analysis-only');
    assert.equal(deepCase.safety, 'fail-closed');
    assert.equal(deepCase.proof.claim.level, 'full-causal-proof');
    assert.equal(deepCase.verification.valid, true);
    assert.equal(verifyDeepBehaviorProof(deepCase.proof).valid, true);
    assert.equal(
      deepCase.proof.invalidState.invariantId,
      invariant.id
    );
    assert.deepEqual(
      deepCase.proof.minimizedPath.eventIds,
      minimized.events.map(event => event.id)
    );

    return {
      fingerprint: deepCase.fingerprint,
      proofHash: deepCase.proof.proofHash,
      historicalFingerprint: historicalWindow.fingerprint,
      historicalStatus: historicalWindow.status,
      claim: deepCase.causalClaim,
      evidenceRefs: deepCase.evidenceRefs.sort()
    };
  } finally {
    await fs.rm(temp, {recursive: true, force: true});
    await fixture.close();
  }
}

test('single fixture-backed deep behavioral closure composes observation, counterfactual, reachability, replay, causality, and archaeology', async () => {
  const first = await buildClosureRun();
  const second = await buildClosureRun();

  assert.deepEqual(second, first);
  assert.equal(first.claim, 'full-causal-proof');
  assert.match(first.fingerprint, /^[a-f0-9]{64}$/);
  assert.match(first.proofHash, /^[a-f0-9]{64}$/);
  assert.match(first.historicalFingerprint, /^[a-f0-9]{64}$/);
  assert.ok(first.evidenceRefs.length >= 5);
});
