import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProcessCommand } from '../src/process-cli.js';

const EVENT_LOG_SCHEMA = 'witness-process-event-log.v1';

async function fixtureDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-process-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return filePath;
}

function eventLog(runId, activities, { caseId = 'case-1', start = '2026-01-01T10:00:00Z' } = {}) {
  const base = Date.parse(start);
  return {
    schema: EVENT_LOG_SCHEMA,
    runId,
    events: activities.map((activity, index) => ({
      caseId,
      activity,
      timestamp: new Date(base + (index * 60_000)).toISOString(),
      eventId: `${runId}-event-${index}`,
      sequence: index
    }))
  };
}

function witnessRun({ runId = 'run-1', includeTimestamps = true } = {}) {
  const transitions = [
    { persona: 'customer', type: 'journey-step', action: { kind: 'link-navigation', text: 'Open orders' }, status: 'observed', ...(includeTimestamps ? { observedAt: '2026-01-01T10:00:00Z', observedSequence: 0 } : {}) },
    { persona: 'customer', type: 'journey-step', action: { kind: 'button', text: 'View order' }, status: 'observed', ...(includeTimestamps ? { observedAt: '2026-01-01T10:01:00Z', observedSequence: 1 } : {}) }
  ];
  return { schema: 'witness-scan.v5', runId, pages: [{ url: 'https://app.example.test/orders', persona: 'customer', transitions }] };
}

async function run(args) {
  const output = [];
  const code = await runProcessCommand(args, { stdout: (line) => output.push(String(line)) });
  return { code, output: output.join('\n') };
}

test('process help documents supported commands and non-comparable exit code', async () => {
  const result = await run(['--help']);
  assert.equal(result.code, 0);
  assert.match(result.output, /witness process analyze-run/);
  assert.match(result.output, /Exit code 10/);
});

test('import-csv maps arbitrary source column names and produces a reusable event log', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'orders.csv');
  await writeFile(input, 'Número de pedido;Paso;Fecha;Secuencia\nA-1;Created;2026-01-01T10:00:00Z;0\nA-1;Approved;2026-01-01T10:01:00Z;1\n', 'utf8');
  const eventOutput = path.join(dir, 'events.json');
  const result = await run(['import-csv', '--input', input, '--output', eventOutput, '--case-id-column', 'Número de pedido', '--activity-column', 'Paso', '--timestamp-column', 'Fecha', '--sequence-column', 'Secuencia', '--delimiter', 'semicolon', '--run-id', 'csv-run-1']);
  const log = JSON.parse(await readFile(eventOutput, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(log.schema, 'witness-process-event-log.v1');
  assert.equal(log.source.adapterSchema, 'witness-process-csv-adapter.v1');
  assert.equal(log.source.mappedColumns.caseId, 'Número de pedido');
  assert.equal(log.events[1].sequence, 1);
  const analysisOutput = path.join(dir, 'analysis.json');
  const analysisResult = await run(['analyze', '--input', eventOutput, '--output', analysisOutput]);
  const analysis = JSON.parse(await readFile(analysisOutput, 'utf8'));
  assert.equal(analysisResult.code, 0);
  assert.equal(analysis.comparable, true);
  assert.equal(analysis.sourceInput.schema, 'witness-process-csv-adapter.v1');
});

test('import-csv refuses to replace its input or an existing output without --force', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'events.csv');
  await writeFile(input, 'Case ID,Activity,Event Time\nC-1,Created,2026-01-01T10:00:00Z\n', 'utf8');
  const base = ['import-csv', '--input', input, '--case-id-column', 'Case ID', '--activity-column', 'Activity', '--timestamp-column', 'Event Time'];
  await assert.rejects(runProcessCommand([...base, '--output', input], { stdout: () => {} }), /Refusing to overwrite the CSV source/);
  const output = path.join(dir, 'events.json');
  await writeFile(output, 'preserve-me', 'utf8');
  await assert.rejects(runProcessCommand([...base, '--output', output], { stdout: () => {} }), /Output already exists/);
  assert.equal(await readFile(output, 'utf8'), 'preserve-me');
});

test('analyze writes a canonical process analysis', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog('r1', ['Created', 'Approved']));
  const output = path.join(dir, 'analysis.json');
  const result = await run(['analyze', '--input', input, '--output', output]);
  const analysis = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(analysis.schema, 'witness-process-analysis.v1');
  assert.equal(analysis.comparable, true);
  assert.equal(analysis.summary.totalCases, 1);
  assert.equal(analysis.variants[0].frequency, 1);
});

test('analyze refuses to overwrite an input file even with --force', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog('r1', ['Created']));
  await assert.rejects(runProcessCommand(['analyze', '--input', input, '--output', input, '--force'], { stdout: () => {} }), /Refusing to overwrite an input file/);
});

test('analyze refuses existing output unless --force is explicit', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog('r1', ['Created']));
  const output = await writeFile(path.join(dir, 'analysis.json'), 'preserve-me', 'utf8').then(() => path.join(dir, 'analysis.json'));
  await assert.rejects(runProcessCommand(['analyze', '--input', input, '--output', output], { stdout: () => {} }), /Output already exists/);
  assert.equal(await readFile(output, 'utf8'), 'preserve-me');
  const forced = await run(['analyze', '--input', input, '--output', output, '--force']);
  assert.equal(forced.code, 0);
  assert.equal(JSON.parse(await readFile(output, 'utf8')).schema, 'witness-process-analysis.v1');
});

test('analyze returns code 10 and writes diagnostic analysis for invalid events', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), { schema: EVENT_LOG_SCHEMA, runId: 'r1', events: [{ caseId: 'case-1', activity: 'Created', timestamp: 'not-a-time' }] });
  const output = path.join(dir, 'analysis.json');
  const result = await run(['analyze', '--input', input, '--output', output]);
  const analysis = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 10);
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('analyze-run adapts WITNESS scan output and can export the event log', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'result.json'), witnessRun());
  const output = path.join(dir, 'analysis.json');
  const eventOutput = path.join(dir, 'event-log.json');
  const result = await run(['analyze-run', '--input', input, '--output', output, '--event-log-output', eventOutput]);
  const analysis = JSON.parse(await readFile(output, 'utf8'));
  const log = JSON.parse(await readFile(eventOutput, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(analysis.comparable, true);
  assert.equal(analysis.sourceAdapter.schema, 'witness-process-run-adapter.v1');
  assert.equal(log.events.length, 2);
  assert.equal(log.events[1].sequence, 1);
});

test('analyze-run never fabricates missing observation timestamps', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'result.json'), witnessRun({ includeTimestamps: false }));
  const output = path.join(dir, 'analysis.json');
  const result = await run(['analyze-run', '--input', input, '--output', output]);
  const analysis = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 10);
  assert.equal(analysis.comparable, false);
  assert.equal(analysis.sourceAdapter.extraction.status, 'incomplete');
  assert.equal(analysis.sourceAdapter.extraction.missingObservationTimestampCount, 2);
  assert.ok(analysis.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('analyze-run rejects unsupported WITNESS schema without producing output', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'result.json'), { schema: 'witness-scan.v4', runId: 'r1', pages: [] });
  const output = path.join(dir, 'analysis.json');
  await assert.rejects(runProcessCommand(['analyze-run', '--input', input, '--output', output], { stdout: () => {} }), /Expected witness-scan.v5/);
  await assert.rejects(readFile(output, 'utf8'), { code: 'ENOENT' });
});

test('baseline init/append/compare/timeline form one integrated CLI path', async (t) => {
  const dir = await fixtureDir(t);
  const firstInput = await writeJson(path.join(dir, 'events-1.json'), eventLog('run-1', ['Created', 'Approved']));
  const secondInput = await writeJson(path.join(dir, 'events-2.json'), eventLog('run-2', ['Created', 'Reviewed', 'Approved']));
  const firstAnalysis = path.join(dir, 'analysis-1.json');
  const secondAnalysis = path.join(dir, 'analysis-2.json');
  assert.equal((await run(['analyze', '--input', firstInput, '--output', firstAnalysis])).code, 0);
  assert.equal((await run(['analyze', '--input', secondInput, '--output', secondAnalysis])).code, 0);

  const baselinePath = path.join(dir, 'baseline.json');
  assert.equal((await run(['baseline', 'init', '--analysis', firstAnalysis, '--output', baselinePath])).code, 0);
  assert.equal((await run(['baseline', 'append', '--baseline', baselinePath, '--analysis', secondAnalysis, '--output', baselinePath])).code, 0);

  const comparisonPath = path.join(dir, 'comparison.json');
  assert.equal((await run(['baseline', 'compare', '--baseline', baselinePath, '--analysis', secondAnalysis, '--output', comparisonPath])).code, 0);
  const comparison = JSON.parse(await readFile(comparisonPath, 'utf8'));
  assert.equal(comparison.baselineRunId, 'run-1');
  assert.equal(comparison.currentRunId, 'run-2');
  assert.ok(comparison.summary.entryCount > 0);

  const timelinePath = path.join(dir, 'timeline.json');
  assert.equal((await run(['baseline', 'timeline', '--baseline', baselinePath, '--output', timelinePath])).code, 0);
  const timeline = JSON.parse(await readFile(timelinePath, 'utf8'));
  assert.equal(timeline.runCount, 2);
  assert.equal(timeline.runs[0].baseline, true);
  assert.equal(timeline.runs[1].status, 'COMPARABLE');

  const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
  assert.equal(baseline.baselineRunId, 'run-1', 'original baseline anchor remains immutable');
  assert.equal(baseline.runs[0].runId, 'run-1');
  assert.equal(baseline.runs[1].runId, 'run-2');
});

test('baseline init refuses to replace an existing file', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog('run-1', ['Created']));
  const analysis = path.join(dir, 'analysis.json');
  await run(['analyze', '--input', input, '--output', analysis]);
  const target = await writeFile(path.join(dir, 'baseline.json'), 'keep-original', 'utf8').then(() => path.join(dir, 'baseline.json'));
  await assert.rejects(runProcessCommand(['baseline', 'init', '--analysis', analysis, '--output', target], { stdout: () => {} }), /Refusing to replace an existing baseline/);
  assert.equal(await readFile(target, 'utf8'), 'keep-original');
});

test('baseline append never overwrites the analysis source file', async (t) => {
  const dir = await fixtureDir(t);
  const firstInput = await writeJson(path.join(dir, 'events-1.json'), eventLog('run-1', ['Created', 'Approved']));
  const secondInput = await writeJson(path.join(dir, 'events-2.json'), eventLog('run-2', ['Created', 'Reviewed', 'Approved']));
  const firstAnalysis = path.join(dir, 'first-analysis.json');
  const secondAnalysis = path.join(dir, 'second-analysis.json');
  await run(['analyze', '--input', firstInput, '--output', firstAnalysis]);
  await run(['analyze', '--input', secondInput, '--output', secondAnalysis]);
  const baselinePath = path.join(dir, 'baseline.json');
  await run(['baseline', 'init', '--analysis', firstAnalysis, '--output', baselinePath]);
  const before = await readFile(secondAnalysis, 'utf8');
  await assert.rejects(runProcessCommand(['baseline', 'append', '--baseline', baselinePath, '--analysis', secondAnalysis, '--output', secondAnalysis], { stdout: () => {} }), /Refusing to overwrite the process-analysis input/);
  assert.equal(await readFile(secondAnalysis, 'utf8'), before);
});

test('baseline append rejects non-comparable analysis and preserves source baseline', async (t) => {
  const dir = await fixtureDir(t);
  const validInput = await writeJson(path.join(dir, 'events-good.json'), eventLog('run-1', ['Created', 'Approved']));
  const invalidInput = await writeJson(path.join(dir, 'events-bad.json'), { schema: EVENT_LOG_SCHEMA, runId: 'run-2', events: [{ caseId: 'case-1', activity: 'Created', timestamp: null }] });
  const goodAnalysis = path.join(dir, 'good.json');
  const badAnalysis = path.join(dir, 'bad.json');
  await run(['analyze', '--input', validInput, '--output', goodAnalysis]);
  await run(['analyze', '--input', invalidInput, '--output', badAnalysis]);
  const baselinePath = path.join(dir, 'baseline.json');
  await run(['baseline', 'init', '--analysis', goodAnalysis, '--output', baselinePath]);
  const before = await readFile(baselinePath, 'utf8');
  await assert.rejects(runProcessCommand(['baseline', 'append', '--baseline', baselinePath, '--analysis', badAnalysis, '--output', baselinePath], { stdout: () => {} }), /Cannot append process analysis/);
  assert.equal(await readFile(baselinePath, 'utf8'), before);
});

test('drift command reports variants and validates threshold', async (t) => {
  const dir = await fixtureDir(t);
  const first = await writeJson(path.join(dir, 'first.json'), eventLog('run-1', ['Created', 'Approved']));
  const second = await writeJson(path.join(dir, 'second.json'), eventLog('run-2', ['Created', 'Reviewed', 'Approved']));
  const firstAnalysis = path.join(dir, 'first-analysis.json');
  const secondAnalysis = path.join(dir, 'second-analysis.json');
  await run(['analyze', '--input', first, '--output', firstAnalysis]);
  await run(['analyze', '--input', second, '--output', secondAnalysis]);
  const output = path.join(dir, 'drift.json');
  assert.equal((await run(['drift', '--previous-analysis', firstAnalysis, '--current-analysis', secondAnalysis, '--output', output, '--stable-share-threshold', '0.05'])).code, 0);
  const drift = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(drift.comparable, true);
  assert.ok(drift.summary.newVariants >= 1);
  await assert.rejects(runProcessCommand(['drift', '--previous-analysis', firstAnalysis, '--current-analysis', secondAnalysis, '--output', path.join(dir, 'drift2.json'), '--stable-share-threshold', '5'], { stdout: () => {} }), /between 0 and 1/);
});

test('CLI rejects unknown, duplicate and valueless options', async () => {
  await assert.rejects(runProcessCommand(['analyze', '--input', 'a', '--output', 'b', '--mystery'], { stdout: () => {} }), /Unknown option/);
  await assert.rejects(runProcessCommand(['analyze', '--input', 'a', '--input', 'b', '--output', 'c'], { stdout: () => {} }), /more than once/);
  await assert.rejects(runProcessCommand(['analyze', '--input', '--output', 'b'], { stdout: () => {} }), /requires a value/);
  await assert.rejects(runProcessCommand(['baseline', 'unknown', '--baseline', 'x', '--output', 'y'], { stdout: () => {} }), /Unknown process baseline subcommand/);
});

test('CLI refuses output paths that alias source inputs', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog('run-1', ['Created']));
  await assert.rejects(runProcessCommand(['analyze', '--input', input, '--output', input], { stdout: () => {} }), /Refusing to overwrite an input file/);
});
