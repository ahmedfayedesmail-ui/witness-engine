import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildProcessEventLogFromRun,
  ACTIVITY_LABEL_POLICY_KIND_STATUS,
  ACTIVITY_LABEL_POLICY_WITH_ACTION_TEXT
} from '../src/process-log-from-run.js';
import { analyzeProcessEventLog } from '../src/process-mining.js';
import { compareProcessVariantDrift, PROCESS_ANALYSIS_SCHEMA } from '../src/process-variant-drift.js';

// PM-01: the same WITNESS run derived with and without --include-action-text
// yields differently named activities. Comparing those analyses must be
// refused, not reported as new/absent variants.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');

function witnessRun(runId = 'scan-1') {
  const transition = (text, observedAt, observedSequence) => ({
    persona: 'guest', type: 'journey-action', action: { kind: 'link-navigation', text }, status: 'observed', observedAt, observedSequence
  });
  return {
    schema: 'witness-scan.v5',
    runId,
    pages: [{ persona: 'guest', url: 'http://127.0.0.1/', transitions: [
      transition('Proceed to Review', '2026-10-28T10:00:00.000Z', 0),
      transition('Back', '2026-10-28T10:00:01.000Z', 1)
    ] }]
  };
}

function analysis(runId, extra = {}) {
  return {
    schema: PROCESS_ANALYSIS_SCHEMA, runId, status: 'complete', comparable: true,
    variants: [{ variantId: 'A', activities: ['open', 'pay'], frequency: 2 }],
    summary: { totalCases: 2 },
    ...extra
  };
}

test('run-derived event logs and analyses declare their activity label policy', () => {
  const plain = buildProcessEventLogFromRun(witnessRun());
  const labeled = buildProcessEventLogFromRun(witnessRun(), { includeActionText: true });
  assert.equal(plain.source.activityLabelPolicy, ACTIVITY_LABEL_POLICY_KIND_STATUS);
  assert.equal(labeled.source.activityLabelPolicy, ACTIVITY_LABEL_POLICY_WITH_ACTION_TEXT);
  assert.equal(analyzeProcessEventLog(plain).activityLabelPolicy, ACTIVITY_LABEL_POLICY_KIND_STATUS);
  assert.equal(analyzeProcessEventLog(labeled).activityLabelPolicy, ACTIVITY_LABEL_POLICY_WITH_ACTION_TEXT);
});

test('event logs without a declared policy keep their previous analysis shape', () => {
  const log = { schema: 'witness-process-event-log.v1', runId: 'csv-1', events: [
    { caseId: 'c1', activity: 'Created', timestamp: '2026-10-28T10:00:00Z' }
  ] };
  assert.equal(Object.hasOwn(analyzeProcessEventLog(log), 'activityLabelPolicy'), false);
});

test('drift refuses analyses built with different label policies', () => {
  const result = compareProcessVariantDrift(
    analysis('before', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_KIND_STATUS }),
    analysis('after', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_WITH_ACTION_TEXT })
  );
  assert.equal(result.comparable, false);
  assert.equal(result.status, 'NON_COMPARABLE');
  assert.deepEqual(result.reasons, ['activity_label_policy_mismatch']);
  assert.equal(result.summary.entryCount, 0);
});

test('drift refuses one declared and one undeclared policy', () => {
  const result = compareProcessVariantDrift(
    analysis('before'),
    analysis('after', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_KIND_STATUS })
  );
  assert.equal(result.comparable, false);
  assert.deepEqual(result.reasons, ['activity_label_policy_undeclared']);
});

test('drift still compares analyses with the same declared policy', () => {
  const policy = { activityLabelPolicy: ACTIVITY_LABEL_POLICY_KIND_STATUS };
  const result = compareProcessVariantDrift(analysis('before', policy), analysis('after', policy));
  assert.equal(result.comparable, true);
  assert.equal(result.summary.entryCount, 0);
});

test('drift rejects a malformed declared policy', () => {
  assert.throws(() => compareProcessVariantDrift(analysis('before', { activityLabelPolicy: '' }), analysis('after')),
    (error) => error.code === 'PROCESS_ANALYSIS_LABEL_POLICY_INVALID');
});

async function tempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-label-policy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
function cli(args) {
  const result = spawnSync(process.execPath, [BIN, 'process', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 15_000, env: { ...process.env } });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('real CLI: same scan under two label policies is non-comparable for drift and baselines', async (t) => {
  const dir = await tempDir(t);
  const runFile = path.join(dir, 'result.json');
  await writeFile(runFile, JSON.stringify(witnessRun()), 'utf8');
  const plain = path.join(dir, 'plain-analysis.json');
  const labeled = path.join(dir, 'labeled-analysis.json');
  assert.equal(cli(['analyze-run', '--input', runFile, '--output', plain]).code, 0);
  assert.equal(cli(['analyze-run', '--input', runFile, '--output', labeled, '--include-action-text']).code, 0);

  const driftPath = path.join(dir, 'drift.json');
  const drift = cli(['drift', '--previous-analysis', plain, '--current-analysis', labeled, '--output', driftPath]);
  assert.equal(drift.code, 10);
  const driftReport = JSON.parse(await readFile(driftPath, 'utf8'));
  assert.deepEqual(driftReport.reasons, ['activity_label_policy_mismatch']);
  assert.equal(driftReport.summary.entryCount, 0);

  const baselinePath = path.join(dir, 'baseline.json');
  assert.equal(cli(['baseline', 'init', '--analysis', plain, '--output', baselinePath]).code, 0);
  const before = await readFile(baselinePath, 'utf8');
  const comparePath = path.join(dir, 'compare.json');
  assert.equal(cli(['baseline', 'compare', '--baseline', baselinePath, '--analysis', labeled, '--output', comparePath]).code, 10);
  // Both analyses come from the same scan run; give the second its own run id
  // so the append reaches the comparability check rather than the duplicate-id check.
  const appended = cli(['baseline', 'append', '--baseline', baselinePath, '--analysis', labeled, '--output', baselinePath, '--run-id', 'scan-1-labeled']);
  assert.equal(appended.code, 2);
  assert.match(appended.stderr, /not comparable/i);
  assert.equal(await readFile(baselinePath, 'utf8'), before, 'rejected append leaves the baseline untouched');
});

test('variant similarity refuses analyses built with different label policies', async () => {
  const { compareProcessVariantSimilarity } = await import('../src/process-variant-similarity.js');
  const mismatch = compareProcessVariantSimilarity(
    analysis('before', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_KIND_STATUS }),
    analysis('after', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_WITH_ACTION_TEXT })
  );
  assert.equal(mismatch.comparable, false);
  assert.deepEqual(mismatch.reasons, ['activity_label_policy_mismatch']);
  assert.deepEqual(mismatch.pairs, []);
  const undeclared = compareProcessVariantSimilarity(analysis('before'), analysis('after', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_KIND_STATUS }));
  assert.deepEqual(undeclared.reasons, ['activity_label_policy_undeclared']);
  const same = compareProcessVariantSimilarity(
    analysis('before', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_KIND_STATUS }),
    analysis('after', { activityLabelPolicy: ACTIVITY_LABEL_POLICY_KIND_STATUS })
  );
  assert.equal(same.comparable, true);
  assert.equal(same.summary.exactSequencePairs, 1);
});

test('real CLI: variant-similarity across label policies exits 10', async (t) => {
  const dir = await tempDir(t);
  const runFile = path.join(dir, 'result.json');
  await writeFile(runFile, JSON.stringify(witnessRun()), 'utf8');
  const plain = path.join(dir, 'plain-analysis.json');
  const labeled = path.join(dir, 'labeled-analysis.json');
  assert.equal(cli(['analyze-run', '--input', runFile, '--output', plain]).code, 0);
  assert.equal(cli(['analyze-run', '--input', runFile, '--output', labeled, '--include-action-text']).code, 0);
  const output = path.join(dir, 'similarity.json');
  assert.equal(cli(['variant-similarity', '--left-analysis', plain, '--right-analysis', labeled, '--output', output]).code, 10);
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')).reasons, ['activity_label_policy_mismatch']);
});
