import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  appendProcessBaseline,
  buildProcessBaselineTimeline,
  compareToProcessBaseline,
  createInitialProcessBaseline,
  loadProcessBaseline,
  parseProcessBaseline,
  saveProcessBaseline,
  serializeProcessBaseline,
  validateProcessBaseline,
  MAX_BASELINE_RUNS,
  ProcessBaselineError,
  PROCESS_BASELINE_SCHEMA
} from '../src/process-baseline.js';
import { PROCESS_ANALYSIS_SCHEMA } from '../src/process-variant-drift.js';

function analysis(runId, pairs, extra = {}) {
  return {
    schema: PROCESS_ANALYSIS_SCHEMA,
    runId,
    status: 'complete',
    comparable: true,
    variants: pairs.map(([variantId, activities, frequency]) => ({ variantId, activities, frequency })),
    summary: { totalCases: pairs.reduce((sum, pair) => sum + pair[2], 0) },
    ...extra
  };
}

function initialAnalysis(runId = 'run-1') {
  return analysis(runId, [['A', ['start', 'pay'], 10], ['B', ['start', 'cancel'], 5]], {
    observedAt: '2026-10-01T10:00:00.000Z'
  });
}

test('initializes a baseline while preserving a detached original analysis', () => {
  const originalInput = initialAnalysis();
  const baseline = createInitialProcessBaseline(originalInput);
  originalInput.variants[0].frequency = 999;

  assert.equal(baseline.schema, PROCESS_BASELINE_SCHEMA);
  assert.equal(baseline.baselineRunId, 'run-1');
  assert.equal(baseline.runs.length, 1);
  assert.equal(baseline.baselineRun.analysis.variants.find((variant) => variant.variantId === 'A').frequency, 10);
  assert.equal(validateProcessBaseline(baseline), true);
});

test('run 3 compares to original run 1, not the latest appended run', () => {
  const baseline = createInitialProcessBaseline(initialAnalysis());
  const after2 = appendProcessBaseline(baseline, analysis('run-2', [['A', ['start', 'pay'], 5], ['B', ['start', 'cancel'], 10]]));
  const after3 = appendProcessBaseline(after2, analysis('run-3', [['A', ['start', 'pay'], 9], ['B', ['start', 'cancel'], 6]]));

  const run3 = after3.runs[2];
  const a = run3.comparison.entries.find((entry) => entry.variantId === 'A');
  assert.equal(run3.comparison.baselineRunId, 'run-1');
  assert.equal(run3.comparison.previousRunId, 'run-1');
  assert.equal(run3.comparison.currentRunId, 'run-3');
  assert.equal(a.previousFrequency, 10);
  assert.equal(a.currentFrequency, 9);
  assert.equal(a.frequencyDelta, -1);
  assert.equal(after3.baselineRun.analysis.variants.find((variant) => variant.variantId === 'A').frequency, 10);
  assert.equal(baseline.runs.length, 1, 'append must not mutate the prior baseline value');
  assert.equal(after2.runs.length, 2, 'later append must not mutate an earlier returned baseline');
});

test('comparison does not append or mutate the baseline', () => {
  const baseline = createInitialProcessBaseline(initialAnalysis());
  const before = serializeProcessBaseline(baseline);
  const result = compareToProcessBaseline(baseline, analysis('candidate', [['A', ['start', 'pay'], 9]]));
  assert.equal(result.comparable, true);
  assert.equal(result.baselineRunId, 'run-1');
  assert.equal(baseline.runs.length, 1);
  assert.equal(serializeProcessBaseline(baseline), before);
});

test('incomplete or non-comparable analyses cannot be appended', () => {
  const baseline = createInitialProcessBaseline(initialAnalysis());
  const incomplete = analysis('incomplete', [['A', ['start', 'pay'], 1]], { status: 'incomplete', comparable: false });
  const before = serializeProcessBaseline(baseline);

  assert.throws(() => appendProcessBaseline(baseline, incomplete), (error) => error.code === 'PROCESS_ANALYSIS_INCOMPLETE');
  assert.equal(serializeProcessBaseline(baseline), before);
  assert.equal(compareToProcessBaseline(baseline, incomplete).status, 'NON_COMPARABLE');
});

test('duplicate run IDs are rejected without changing saved history', () => {
  const baseline = createInitialProcessBaseline(initialAnalysis());
  const before = serializeProcessBaseline(baseline);
  assert.throws(() => appendProcessBaseline(baseline, analysis('run-1', [['A', ['start', 'pay'], 1]])),
    (error) => error.code === 'BASELINE_RUNS_INVALID');
  assert.equal(serializeProcessBaseline(baseline), before);
});

test('baseline run limit is enforced at 50 and rejection is non-mutating', () => {
  let baseline = createInitialProcessBaseline(initialAnalysis());
  for (let i = 2; i <= MAX_BASELINE_RUNS; i += 1) {
    baseline = appendProcessBaseline(baseline, analysis(`run-${i}`, [['A', ['start', 'pay'], 10], ['B', ['start', 'cancel'], 5]]));
  }
  assert.equal(baseline.runs.length, 50);
  const before = serializeProcessBaseline(baseline);
  assert.throws(() => appendProcessBaseline(baseline, analysis('run-51', [['A', ['start', 'pay'], 10]])),
    (error) => error.code === 'BASELINE_RUN_LIMIT_EXCEEDED');
  assert.equal(serializeProcessBaseline(baseline), before);
});

test('drift limit rejection never drops history or partially appends a run', () => {
  const baseline = createInitialProcessBaseline(initialAnalysis());
  const before = serializeProcessBaseline(baseline);
  assert.throws(() => appendProcessBaseline(baseline, analysis('run-2', [['NEW', ['unexpected'], 1]]), { maxDriftEntries: 0 }),
    (error) => error.code === 'DRIFT_LIMIT_EXCEEDED');
  assert.equal(serializeProcessBaseline(baseline), before);
});

test('timeline preserves run order and reports original baseline identity', () => {
  let baseline = createInitialProcessBaseline(initialAnalysis());
  baseline = appendProcessBaseline(baseline, analysis('run-2', [['A', ['start', 'pay'], 10], ['B', ['start', 'cancel'], 5]], {
    observedAt: '2026-10-02T10:00:00.000Z'
  }));
  const timeline = buildProcessBaselineTimeline(baseline);
  assert.equal(timeline.baselineRunId, 'run-1');
  assert.deepEqual(timeline.runs.map((run) => run.runId), ['run-1', 'run-2']);
  assert.deepEqual(timeline.runs.map((run) => run.status), ['BASELINE', 'COMPARABLE']);
});

test('baseline JSON round trip is deterministic and validated', async () => {
  const baseline = appendProcessBaseline(createInitialProcessBaseline(initialAnalysis()), analysis('run-2', [['A', ['start', 'pay'], 9]]));
  const serialized = serializeProcessBaseline(baseline);
  const parsed = parseProcessBaseline(serialized);
  assert.deepEqual(parsed, baseline);
  assert.equal(serializeProcessBaseline(parsed), serialized);

  let dir;
  try {
    dir = await mkdtemp(path.join(os.tmpdir(), 'witness-baseline-'));
    const file = path.join(dir, 'baseline.json');
    await saveProcessBaseline(file, baseline);
    const fromDisk = await loadProcessBaseline(file);
    assert.deepEqual(fromDisk, baseline);
    assert.equal(await readFile(file, 'utf8'), serialized);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

test('malformed JSON, missing files, and structurally invalid baselines are rejected clearly', async () => {
  assert.throws(() => parseProcessBaseline('{not json'), (error) => error.code === 'BASELINE_JSON_INVALID');
  assert.throws(() => parseProcessBaseline('{}'), (error) => error.code === 'BASELINE_SCHEMA_INVALID');
  const corrupted = createInitialProcessBaseline(initialAnalysis());
  corrupted.baselineRun.analysis.variants[0].frequency = 999;
  assert.throws(() => validateProcessBaseline(corrupted), (error) => error.code === 'BASELINE_SCHEMA_INVALID');

  let dir;
  try {
    dir = await mkdtemp(path.join(os.tmpdir(), 'witness-baseline-missing-'));
    await assert.rejects(() => loadProcessBaseline(path.join(dir, 'missing.json')),
      (error) => error instanceof ProcessBaselineError && error.code === 'BASELINE_FILE_NOT_FOUND');
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});
