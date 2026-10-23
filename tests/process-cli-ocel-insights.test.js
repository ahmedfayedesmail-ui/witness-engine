import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProcessCommand } from '../src/process-cli.js';

async function fixtureDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-process-ocel-insights-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function writeJson(file, value) { await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8'); return file; }
async function run(args) {
  const output = [];
  const code = await runProcessCommand(args, { stdout: (line) => output.push(String(line)) });
  return { code, stdout: output.join('\n') };
}
function ocel({ badTimestamp = false } = {}) {
  return {
    eventTypes: [{ name: 'Create order', attributes: [] }, { name: 'Ship order', attributes: [] }],
    objectTypes: [{ name: 'order', attributes: [] }, { name: 'shipment', attributes: [] }],
    events: [
      { id: 'e1', type: 'Create order', time: badTimestamp ? '2026-01-01T10:00:00' : '2026-01-01T10:00:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }] },
      { id: 'e2', type: 'Ship order', time: '2026-01-01T10:10:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }, { objectId: 's1', qualifier: 'shipment' }] }
    ],
    objects: [{ id: 'o1', type: 'order', attributes: [], relationships: [] }, { id: 'o2', type: 'order', attributes: [], relationships: [] }, { id: 's1', type: 'shipment', attributes: [], relationships: [] }]
  };
}

test('insights-ocel writes a multilingual object-centric report without choosing a case type', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'source.ocel.json'), ocel());
  const output = path.join(dir, 'insights.json');
  const result = await run(['insights-ocel', '--input', input, '--output', output, '--locale', 'ar']);
  const stdout = JSON.parse(result.stdout);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 0);
  assert.equal(stdout.schema, 'witness-process-ocel-insights.v1');
  assert.equal(stdout.caseCentricProjectionUsed, false);
  assert.equal(report.evidencePolicy.caseCentricProjectionUsed, false);
  assert.equal(report.locale, 'ar');
  assert.ok(report.crossObjectInteractions.length > 0);
  assert.equal(report.summary.objectsWithoutEventsCount, 1);
});

test('insights-ocel emits a blocking artifact and exit code 10 for non-comparable OCEL', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'source.ocel.json'), ocel({ badTimestamp: true }));
  const output = path.join(dir, 'insights.json');
  const result = await run(['insights-ocel', '--input', input, '--output', output]);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.code, 10);
  assert.equal(report.status, 'BLOCKED_NON_COMPARABLE');
  assert.deepEqual(report.insights.map((item) => item.id), ['OCEL_NOT_COMPARABLE']);
});

test('insights-ocel refuses to overwrite its source or an existing output', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'source.ocel.json'), ocel());
  await assert.rejects(runProcessCommand(['insights-ocel', '--input', input, '--output', input, '--force'], { stdout: () => {} }), /different from the source OCEL/);
  const output = path.join(dir, 'report.json');
  await writeFile(output, 'preserve-me', 'utf8');
  await assert.rejects(runProcessCommand(['insights-ocel', '--input', input, '--output', output], { stdout: () => {} }), /Output already exists/);
  assert.equal(await readFile(output, 'utf8'), 'preserve-me');
});

test('insights-ocel rejects unsupported options before writing output', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'source.ocel.json'), ocel());
  const output = path.join(dir, 'report.json');
  await assert.rejects(runProcessCommand(['insights-ocel', '--input', input, '--output', output, '--guess-case-type'], { stdout: () => {} }), /Unknown option/);
  await assert.rejects(readFile(output, 'utf8'));
});
