import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Phase E acceptance through the real `witness` binary: exit codes, the
// immutable run-one anchor across several appends, and rejected inputs that
// must leave the saved baseline byte-for-byte unchanged.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');
const EVENT_LOG_SCHEMA = 'witness-process-event-log.v1';

async function tempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-baseline-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function readJson(file) { return JSON.parse(await readFile(file, 'utf8')); }
async function writeJson(file, value) { await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8'); return file; }
function cli(args) {
  const result = spawnSync(process.execPath, [BIN, 'process', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env } });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function eventLog(runId, cases, start = '2026-01-01T10:00:00Z') {
  const base = Date.parse(start);
  let offset = 0;
  return {
    schema: EVENT_LOG_SCHEMA,
    runId,
    events: cases.flatMap(([caseId, activities]) => activities.map((activity, index) => ({
      caseId,
      activity,
      timestamp: new Date(base + ((offset++) * 60_000)).toISOString(),
      eventId: `${runId}-${caseId}-${index}`,
      sequence: index
    })))
  };
}

async function analysisFile(dir, runId, cases) {
  const input = await writeJson(path.join(dir, `${runId}-events.json`), eventLog(runId, cases));
  const output = path.join(dir, `${runId}-analysis.json`);
  const result = cli(['analyze', '--input', input, '--output', output]);
  assert.equal(result.code, 0, result.stderr);
  return output;
}

test('run 3 and run 4 are compared to run 1 through the real CLI, never to the latest append', async (t) => {
  const dir = await tempDir(t);
  const run1 = await analysisFile(dir, 'run-1', [['c1', ['Created', 'Approved']], ['c2', ['Created', 'Approved']]]);
  const run2 = await analysisFile(dir, 'run-2', [['c1', ['Created', 'Reviewed', 'Approved']], ['c2', ['Created', 'Approved']]]);
  const run3 = await analysisFile(dir, 'run-3', [['c1', ['Created', 'Reviewed', 'Approved']], ['c2', ['Created', 'Reviewed', 'Approved']]]);
  const run4 = await analysisFile(dir, 'run-4', [['c1', ['Created', 'Cancelled']], ['c2', ['Created', 'Reviewed', 'Approved']]]);
  const baselinePath = path.join(dir, 'baseline.json');

  assert.equal(cli(['baseline', 'init', '--analysis', run1, '--output', baselinePath]).code, 0);
  const anchorBefore = (await readJson(baselinePath)).baselineRun;
  for (const run of [run2, run3, run4]) {
    const appended = cli(['baseline', 'append', '--baseline', baselinePath, '--analysis', run, '--output', baselinePath]);
    assert.equal(appended.code, 0, appended.stderr);
  }

  const saved = await readJson(baselinePath);
  assert.equal(saved.baselineRunId, 'run-1');
  assert.deepEqual(saved.baselineRun, anchorBefore, 'appending never changes the original anchor');
  assert.deepEqual(saved.runs.map((run) => run.runId), ['run-1', 'run-2', 'run-3', 'run-4']);
  for (const run of saved.runs.slice(1)) assert.equal(run.comparison.baselineRunId, 'run-1');

  // Run 3 equals run 2's dominant shape for c1 but adds a change for c2; if the
  // anchor drifted to run 2, only the c2 change would remain. Against run 1
  // the original Created->Approved variant must be reported as absent.
  const comparisonPath = path.join(dir, 'compare-run-3.json');
  const compared = cli(['baseline', 'compare', '--baseline', baselinePath, '--analysis', run3, '--output', comparisonPath]);
  assert.equal(compared.code, 0, compared.stderr);
  const comparison = await readJson(comparisonPath);
  assert.equal(comparison.baselineRunId, 'run-1');
  assert.equal(comparison.currentRunId, 'run-3');
  assert.equal(comparison.summary.absentVariants, 1);
  assert.equal(comparison.summary.newVariants, 1);

  const timelinePath = path.join(dir, 'timeline.json');
  assert.equal(cli(['baseline', 'timeline', '--baseline', baselinePath, '--output', timelinePath]).code, 0);
  const timeline = await readJson(timelinePath);
  assert.equal(timeline.baselineRunId, 'run-1');
  assert.deepEqual(timeline.runs.map((run) => run.runId), ['run-1', 'run-2', 'run-3', 'run-4']);
  assert.deepEqual(timeline.runs.map((run) => run.status), ['BASELINE', 'COMPARABLE', 'COMPARABLE', 'COMPARABLE']);
});

test('compare against a non-comparable analysis exits 10 and writes a diagnostic, not a success', async (t) => {
  const dir = await tempDir(t);
  const run1 = await analysisFile(dir, 'run-1', [['c1', ['Created', 'Approved']]]);
  const baselinePath = path.join(dir, 'baseline.json');
  assert.equal(cli(['baseline', 'init', '--analysis', run1, '--output', baselinePath]).code, 0);
  const before = await readFile(baselinePath, 'utf8');

  const badEvents = await writeJson(path.join(dir, 'bad-events.json'), { schema: EVENT_LOG_SCHEMA, runId: 'run-2', events: [{ caseId: 'c1', activity: 'Created', timestamp: null }] });
  const badAnalysis = path.join(dir, 'bad-analysis.json');
  assert.equal(cli(['analyze', '--input', badEvents, '--output', badAnalysis]).code, 10);

  const comparisonPath = path.join(dir, 'comparison.json');
  const compared = cli(['baseline', 'compare', '--baseline', baselinePath, '--analysis', badAnalysis, '--output', comparisonPath]);
  assert.equal(compared.code, 10);
  const comparison = await readJson(comparisonPath);
  assert.equal(comparison.comparable, false);
  assert.equal(comparison.status, 'NON_COMPARABLE');
  assert.equal(comparison.summary.entryCount, 0);
  assert.equal(await readFile(baselinePath, 'utf8'), before, 'compare never mutates the saved baseline');
});

test('malformed, tampered and missing baselines fail with exit 2 and leave files untouched', async (t) => {
  const dir = await tempDir(t);
  const run1 = await analysisFile(dir, 'run-1', [['c1', ['Created', 'Approved']]]);
  const run2 = await analysisFile(dir, 'run-2', [['c1', ['Created', 'Reviewed', 'Approved']]]);

  const malformedPath = path.join(dir, 'malformed.json');
  await writeFile(malformedPath, '{"schema": "witness-process-baseline.v1",', 'utf8');
  const malformed = cli(['baseline', 'append', '--baseline', malformedPath, '--analysis', run2, '--output', malformedPath]);
  assert.equal(malformed.code, 2);
  assert.match(malformed.stderr, /malformed/i);
  assert.equal(await readFile(malformedPath, 'utf8'), '{"schema": "witness-process-baseline.v1",');

  const baselinePath = path.join(dir, 'baseline.json');
  assert.equal(cli(['baseline', 'init', '--analysis', run1, '--output', baselinePath]).code, 0);
  const tampered = await readJson(baselinePath);
  // Keep the analysis internally consistent so only the anchor fingerprint can catch the edit.
  tampered.baselineRun.analysis.variants[0].frequency += 1;
  tampered.baselineRun.analysis.summary.totalCases += 1;
  const tamperedPath = await writeJson(path.join(dir, 'tampered.json'), tampered);
  const tamperedText = await readFile(tamperedPath, 'utf8');
  const tamperedResult = cli(['baseline', 'append', '--baseline', tamperedPath, '--analysis', run2, '--output', tamperedPath]);
  assert.equal(tamperedResult.code, 2);
  assert.match(tamperedResult.stderr, /fingerprint/i);
  assert.equal(await readFile(tamperedPath, 'utf8'), tamperedText);

  const missing = cli(['baseline', 'timeline', '--baseline', path.join(dir, 'does-not-exist.json'), '--output', path.join(dir, 'timeline.json')]);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /not found/i);
});

test('baseline commands reject missing required options with exit 2', async (t) => {
  const dir = await tempDir(t);
  const result = cli(['baseline', 'compare', '--baseline', path.join(dir, 'baseline.json')]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--analysis/);
});
