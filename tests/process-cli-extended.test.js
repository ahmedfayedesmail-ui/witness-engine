import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runProcessCommand } from '../src/process-cli.js';

async function fixtureDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-process-extended-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function writeJson(file, data) { await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8'); return file; }
async function run(argv) {
  const stdout = [];
  const code = await runProcessCommand(argv, { stdout: (line) => stdout.push(line) });
  return { code, stdout: stdout.join('\n') };
}
const XES = '<log><trace><string key="concept:name" value="c1"/><event><string key="concept:name" value="Create"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/></event><event><string key="concept:name" value="Approve"/><date key="time:timestamp" value="2026-01-01T10:01:00Z"/></event></trace></log>';
function ocel() {
  return {
    eventTypes: [{ name: 'Create', attributes: [] }, { name: 'Approve', attributes: [] }],
    objectTypes: [{ name: 'order', attributes: [] }],
    events: [
      { id: 'e1', type: 'Create', time: '2026-01-01T10:00:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }] },
      { id: 'e2', type: 'Approve', time: '2026-01-01T10:01:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }] }
    ],
    objects: [{ id: 'o1', type: 'order', attributes: [], relationships: [] }]
  };
}
function model() {
  return { schema: 'witness-process-reference-model.v1', modelId: 'basic-order', activities: ['Create', 'Approve'], transitions: [{ from: 'Create', to: 'Approve' }], startActivities: ['Create'], endActivities: ['Approve'] };
}
function eventLog(runId, sequences) {
  const events = [];
  let id = 0;
  for (const [caseIndex, activities] of sequences.entries()) {
    activities.forEach((activity, index) => events.push({ caseId: `case-${caseIndex}`, activity, timestamp: new Date(Date.parse('2026-01-01T00:00:00Z') + index * 60_000 + caseIndex * 10_000_000).toISOString(), eventId: `${runId}-${id}`, sequence: id++ }));
  }
  return { schema: 'witness-process-event-log.v1', runId, events };
}

test('CLI imports XES and reports source mapping/provenance', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'input.xes');
  const output = path.join(dir, 'event-log.json');
  await writeFile(input, XES, 'utf8');
  const result = await run(['import-xes', '--input', input, '--output', output, '--run-id', 'xes-cli']);
  const log = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(log.runId, 'xes-cli');
  assert.equal(log.events.length, 2);
  assert.match(result.stdout, /witness-process-xes-adapter\.v1/);
});

test('CLI analyzes .xes inputs directly and writes a canonical analysis', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'input.xes');
  const output = path.join(dir, 'analysis.json');
  await writeFile(input, XES, 'utf8');
  const result = await run(['analyze', '--input', input, '--output', output]);
  const analysis = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(analysis.comparable, true);
  assert.equal(analysis.sourceInput.format, 'xes');
});

test('CLI imports OCEL while preserving an object-centric view and explicit case projection', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'ocel.json'), ocel());
  const output = path.join(dir, 'ocel-import.json');
  const result = await run(['import-ocel', '--input', input, '--output', output, '--case-object-type', 'order']);
  const artifact = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(artifact.summary.eventCount, 2);
  assert.equal(artifact.caseProjection.objectType, 'order');
  assert.equal(artifact.caseProjection.eventLog.events.length, 2);
});

test('CLI analyze-ocel emits object-centric and case-centric analysis without guessing case identity', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'ocel.json'), ocel());
  const objectOutput = path.join(dir, 'object-analysis.json');
  const withoutProjection = await run(['analyze-ocel', '--input', input, '--output', objectOutput]);
  const objectReport = JSON.parse(await readFile(objectOutput, 'utf8'));
  assert.equal(withoutProjection.code, 0);
  assert.equal(Object.hasOwn(objectReport, 'processAnalysis'), false);
  assert.equal(objectReport.comparable, true);
  const caseOutput = path.join(dir, 'case-analysis.json');
  const withProjection = await run(['analyze-ocel', '--input', input, '--output', caseOutput, '--case-object-type', 'order']);
  const caseReport = JSON.parse(await readFile(caseOutput, 'utf8'));
  assert.equal(withProjection.code, 0);
  assert.equal(caseReport.processAnalysis.comparable, true);
  assert.equal(caseReport.processAnalysis.summary.totalCases, 1);
});

test('CLI conformance uses a reference model and returns nonzero for real deviations', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog('r1', [['Create', 'Approve'], ['Approve', 'Create']]));
  const modelFile = await writeJson(path.join(dir, 'model.json'), model());
  const output = path.join(dir, 'conformance.json');
  const result = await run(['conformance', '--input', input, '--model', modelFile, '--output', output]);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 9);
  assert.equal(report.status, 'DEVIATIONS_FOUND');
  assert.equal(report.summary.conformingCaseCount, 1);
});

test('CLI variant similarity writes ranked comparison artifacts', async (t) => {
  const dir = await fixtureDir(t);
  const left = await writeJson(path.join(dir, 'left.json'), (await import('../src/process-mining.js')).analyzeProcessEventLog(eventLog('left', [['Create', 'Approve']])));
  const right = await writeJson(path.join(dir, 'right.json'), (await import('../src/process-mining.js')).analyzeProcessEventLog(eventLog('right', [['Create', 'Review']])));
  const output = path.join(dir, 'similarity.json');
  const result = await run(['variant-similarity', '--left-analysis', left, '--right-analysis', right, '--output', output, '--threshold', '0']);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(report.schema, 'witness-process-variant-similarity.v1');
  assert.equal(report.pairs[0].editDistance, 1);
});

test('all new commands refuse to overwrite source data', async (t) => {
  const dir = await fixtureDir(t);
  const xesPath = path.join(dir, 'same.xes');
  await writeFile(xesPath, XES, 'utf8');
  await assert.rejects(runProcessCommand(['import-xes', '--input', xesPath, '--output', xesPath], { stdout: () => {} }), /Refusing to overwrite the XES source/);
  const ocelPath = await writeJson(path.join(dir, 'same.json'), ocel());
  await assert.rejects(runProcessCommand(['import-ocel', '--input', ocelPath, '--output', ocelPath], { stdout: () => {} }), /Refusing to overwrite the OCEL source/);
  const logPath = await writeJson(path.join(dir, 'events.json'), eventLog('r', [['Create', 'Approve']]));
  const modelPath = await writeJson(path.join(dir, 'model.json'), model());
  await assert.rejects(runProcessCommand(['conformance', '--input', logPath, '--model', modelPath, '--output', logPath], { stdout: () => {} }), /different from the event log/);
});


test('standalone CLI executable dispatches real commands, emits JSON summaries and rejects invalid commands', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'events.xes');
  const output = path.join(dir, 'events.json');
  await writeFile(input, XES, 'utf8');
  const runner = fileURLToPath(new URL('../bin/witness.js', import.meta.url));
  const imported = spawnSync(process.execPath, [runner, 'process', 'import-xes', '--input', input, '--output', output], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(JSON.parse(await readFile(output, 'utf8')).events.length, 2);
  assert.match(imported.stdout, /witness-process-xes-adapter\.v1/);
  const invalid = spawnSync(process.execPath, [runner, 'process', 'made-up-command'], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Unknown process command/);
});


test('JSON CLI inputs reject symlinks and files larger than the input budget before parsing', async (t) => {
  const dir = await fixtureDir(t);
  const source = await writeJson(path.join(dir, 'source.json'), eventLog('safe', [['Create']]));
  const link = path.join(dir, 'source-link.json');
  await symlink(source, link);
  const linkOutput = path.join(dir, 'link-analysis.json');
  await assert.rejects(
    runProcessCommand(['analyze', '--input', link, '--output', linkOutput], { stdout: () => {} }),
    /Could not safely read event log.*regular, non-symlink file/
  );
  await assert.rejects(readFile(linkOutput, 'utf8'), { code: 'ENOENT' });

  const huge = path.join(dir, 'oversized.json');
  await writeFile(huge, '');
  await truncate(huge, 100 * 1024 * 1024 + 1);
  const hugeOutput = path.join(dir, 'huge-analysis.json');
  await assert.rejects(
    runProcessCommand(['analyze', '--input', huge, '--output', hugeOutput], { stdout: () => {} }),
    /Could not safely read event log.*exceeds 104857600 bytes/
  );
  await assert.rejects(readFile(hugeOutput, 'utf8'), { code: 'ENOENT' });
});
