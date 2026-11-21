import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseProcessXes, serializeProcessXes, ProcessXesAdapterError } from '../src/process-xes-adapter.js';
import { importOcel2Json } from '../src/process-ocel2-adapter.js';
import { buildObjectCentricProcessInsights } from '../src/process-ocel-insights.js';
import { buildProcessEventLogFromRun } from '../src/process-log-from-run.js';
import { analyzeProcessEventLog } from '../src/process-mining.js';
import { compareProcessVariantDrift } from '../src/process-variant-drift.js';

// Phase G: gaps found while auditing the XES and OCEL adapters, plus the
// XES export path and its round trip back through import-xes.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');

const xes = (body, logExtra = '') => `<?xml version="1.0"?><log xes.version="2.0">${logExtra}${body}</log>`;
const xesEvent = (activity, time, extra = '') => `<event><string key="concept:name" value="${activity}"/><date key="time:timestamp" value="${time}"/>${extra}</event>`;

test('XES content outside the imported subset is counted, not silently dropped', () => {
  const log = parseProcessXes(xes(
    `<trace><string key="concept:name" value="c1"/>${xesEvent('A', '2026-10-28T10:00:00Z',
      '<list key="items"><values><string key="i" value="1"/></values></list><container key="meta"><string key="k" value="v"/></container><string key="parent" value="p"><string key="child" value="c"/></string>')}</trace>`,
    '<extension name="Concept" prefix="concept" uri="x"/><global scope="event"><string key="org:resource" value="UNKNOWN"/></global><classifier name="A" keys="concept:name"/>'
  ));
  // Attributes are null-prototype objects; spread to compare values only.
  assert.deepEqual({ ...log.events[0].attributes }, { parent: 'p' });
  const ignored = Object.fromEntries(log.extraction.ignoredElements.map((item) => [item.element, item.count]));
  assert.equal(ignored['event/list'], 1);
  assert.equal(ignored['event/container'], 1);
  assert.equal(ignored['string/string'], 1, 'nested meta-attribute');
  assert.equal(ignored['log/global'], 1);
  assert.equal(ignored['log/extension'], 1);
  assert.equal(ignored['log/classifier'], 1);
  assert.ok(log.extraction.ignoredElementCount >= 6);
  assert.match(log.extraction.unsupportedContentPolicy, /globals/);
});

test('XES identifiers keep their exact source text even when typed as int', () => {
  const log = parseProcessXes(xes(`<trace><int key="concept:name" value="042"/>${xesEvent('A', '2026-10-28T10:00:00Z', '<int key="identity:id" value="7"/>')}</trace>`));
  assert.equal(log.events[0].caseId, '042');
  assert.equal(log.events[0].eventId, '7');
  assert.equal(analyzeProcessEventLog(log).comparable, true, 'a numeric case id no longer blocks analysis');
});

test('XES log-level attributes are captured and duplicates are counted', () => {
  const log = parseProcessXes(xes(`<trace><string key="concept:name" value="c1"/>${xesEvent('A', '2026-10-28T10:00:00Z')}</trace>`,
    '<string key="source" value="erp"/><int key="year" value="2026"/><string key="source" value="crm"/>'));
  assert.deepEqual({ ...log.source.logAttributes }, { source: null, year: 2026 });
  assert.equal(log.extraction.duplicateAttributeCount, 1);
});

test('OCEL accepts one object linked under several qualifiers and keeps every qualifier', () => {
  const ocel = {
    eventTypes: [{ name: 'pay' }], objectTypes: [{ name: 'order' }, { name: 'item' }],
    objects: [{ id: 'o1', type: 'order' }, { id: 'i1', type: 'item' }],
    events: [{ id: 'e1', type: 'pay', time: '2026-10-28T10:00:00Z', relationships: [
      { objectId: 'o1', qualifier: 'paid-order' }, { objectId: 'o1', qualifier: 'billing-order' }, { objectId: 'i1', qualifier: 'line' }
    ] }]
  };
  const artifact = importOcel2Json(ocel, { caseObjectType: 'order' });
  assert.equal(artifact.comparable, true);
  assert.equal(artifact.summary.eventObjectRelationshipCount, 3, 'every (event, object, qualifier) triple is preserved');
  const [orderLink, itemLink] = artifact.objectCentricLog.events[0].relationships;
  assert.deepEqual(orderLink.qualifiers, ['billing-order', 'paid-order']);
  assert.equal(orderLink.qualifier, null, 'single-qualifier field is null when there are several');
  assert.equal(itemLink.qualifier, 'line');
  assert.equal(artifact.caseProjection.eventLog.events.length, 1, 'the order is projected once, not once per qualifier');
  assert.deepEqual(artifact.caseProjection.eventLog.events[0].attributes.sourceRelationshipQualifiers, ['billing-order', 'paid-order']);
  assert.doesNotThrow(() => buildObjectCentricProcessInsights(artifact));
});

test('OCEL still flags exact duplicate relationship triples, including object-to-object', () => {
  const base = { eventTypes: [{ name: 'pay' }], objectTypes: [{ name: 'order' }] };
  const duplicateEventLink = importOcel2Json({ ...base, objects: [{ id: 'o1', type: 'order' }], events: [
    { id: 'e1', type: 'pay', time: '2026-10-28T10:00:00Z', relationships: [{ objectId: 'o1', qualifier: 'q' }, { objectId: 'o1', qualifier: 'q' }] }
  ] });
  assert.equal(duplicateEventLink.comparable, false);
  assert.ok(duplicateEventLink.quality.issueCodes.includes('EVENT_OBJECT_RELATIONSHIP_DUPLICATE'));

  const duplicateObjectLink = importOcel2Json({ ...base,
    objects: [{ id: 'o1', type: 'order', relationships: [{ objectId: 'o2', qualifier: 'q' }, { objectId: 'o2', qualifier: 'q' }] }, { id: 'o2', type: 'order' }],
    events: [{ id: 'e1', type: 'pay', time: '2026-10-28T10:00:00Z', relationships: [{ objectId: 'o1' }] }] });
  assert.equal(duplicateObjectLink.comparable, false);
  assert.ok(duplicateObjectLink.quality.issueCodes.includes('OBJECT_RELATIONSHIP_DUPLICATE'));
  assert.equal(duplicateObjectLink.summary.objectObjectRelationshipCount, 1);
});

function plainLog() {
  return {
    schema: 'witness-process-event-log.v1',
    runId: 'orders-2026-10',
    events: [
      { caseId: 'A-1', activity: 'Create & "review"', timestamp: '2026-10-28T10:00:00Z', eventId: 'e1', sequence: 0, attributes: { amount: 12.5, rush: true, region: 'EG<north>' } },
      { caseId: 'A-1', activity: 'Approve', timestamp: '2026-10-28T10:05:00Z', eventId: 'e2', sequence: 1, attributes: { count: 3 } },
      { caseId: 'B-2', activity: 'Create & "review"', timestamp: '2026-10-28T11:00:00+02:00', eventId: 'e3', sequence: 0 }
    ]
  };
}

test('export-xes round trip preserves case, activity, timestamp, id, sequence and flat attributes', () => {
  const original = plainLog();
  const { xml, report } = serializeProcessXes(original);
  assert.equal(report.exportedEventCount, 3);
  assert.equal(report.traceCount, 2);
  assert.equal(report.skippedAttributeCount, 0);
  const back = parseProcessXes(xml);
  assert.equal(back.runId, 'orders-2026-10');
  assert.equal(back.extraction.status, 'extracted');
  for (const [index, event] of original.events.entries()) {
    const copy = back.events[index];
    assert.equal(copy.caseId, event.caseId);
    assert.equal(copy.activity, event.activity);
    assert.equal(copy.timestamp, event.timestamp);
    assert.equal(copy.eventId, event.eventId);
    assert.equal(copy.sequence, event.sequence);
    assert.deepEqual({ ...(copy.attributes ?? {}) }, event.attributes ?? {});
  }
  const before = analyzeProcessEventLog(original);
  const after = analyzeProcessEventLog(back);
  assert.deepEqual(after.variants, before.variants);
  assert.deepEqual(after.summary, before.summary);
  assert.deepEqual(serializeProcessXes(back).xml, xml, 'second export is byte-identical');
});

test('export-xes reports what XES cannot hold and refuses incomplete events', () => {
  const log = plainLog();
  log.events[0].attributes.nested = { a: 1 };
  log.events[1].attributes.missing = null;
  log.events[2].sourceRef = { runId: 'x' };
  const { report } = serializeProcessXes(log);
  assert.equal(report.skippedAttributeCount, 2);
  assert.deepEqual(report.skippedAttributeKeys, ['missing', 'nested']);
  assert.deepEqual(report.droppedEventFields, ['sourceRef']);

  const incomplete = plainLog();
  incomplete.events[1].timestamp = null;
  assert.throws(() => serializeProcessXes(incomplete), (error) => error instanceof ProcessXesAdapterError && error.code === 'XES_EXPORT_EVENT_INVALID');
  assert.throws(() => serializeProcessXes({ schema: 'other', events: [] }), (error) => error.code === 'XES_EXPORT_SCHEMA_INVALID');
  const control = plainLog();
  control.events[0].activity = 'bad\u0001label';
  assert.throws(() => serializeProcessXes(control), (error) => error.code === 'XES_EXPORT_CHARACTER_INVALID');
});

test('a WITNESS run exported to XES and re-imported stays comparable with the original analysis', () => {
  const run = { schema: 'witness-scan.v5', runId: 'scan-7', pages: [{ persona: 'guest', transitions: [
    { persona: 'guest', type: 'journey-action', action: { kind: 'link-navigation', text: 'Next' }, status: 'observed', observedAt: '2026-10-28T10:00:00.000Z', observedSequence: 0 },
    { persona: 'guest', type: 'journey-action', action: { kind: 'button', text: 'Open' }, status: 'observed', observedAt: '2026-10-28T10:00:01.000Z', observedSequence: 1 }
  ] }] };
  const log = buildProcessEventLogFromRun(run);
  const { xml, report } = serializeProcessXes(log);
  assert.deepEqual(report.droppedEventFields, ['sourceRef'], 'WITNESS source pointers are named as not exported');
  const back = parseProcessXes(xml);
  assert.equal(back.runId, 'scan-7');
  assert.equal(back.source.activityLabelPolicy, log.source.activityLabelPolicy);
  const drift = compareProcessVariantDrift(analyzeProcessEventLog(log), analyzeProcessEventLog(back));
  assert.equal(drift.comparable, true);
  assert.equal(drift.summary.entryCount, 0);
});

async function tempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-interchange-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
function cli(args) {
  const result = spawnSync(process.execPath, [BIN, 'process', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 15_000, env: { ...process.env } });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('real CLI: export-xes then import-xes round-trips and refuses to overwrite', async (t) => {
  const dir = await tempDir(t);
  const input = path.join(dir, 'events.json');
  await writeFile(input, JSON.stringify(plainLog()), 'utf8');
  const xesFile = path.join(dir, 'events.xes');
  const exported = cli(['export-xes', '--input', input, '--output', xesFile]);
  assert.equal(exported.code, 0, exported.stderr);
  assert.equal(JSON.parse(exported.stdout).traceCount, 2);
  const reimported = path.join(dir, 'reimported.json');
  assert.equal(cli(['import-xes', '--input', xesFile, '--output', reimported]).code, 0);
  const back = JSON.parse(await readFile(reimported, 'utf8'));
  assert.deepEqual(back.events.map((event) => event.caseId), ['A-1', 'A-1', 'B-2']);

  const before = await readFile(xesFile, 'utf8');
  assert.equal(cli(['export-xes', '--input', input, '--output', xesFile]).code, 2);
  assert.equal(await readFile(xesFile, 'utf8'), before);
  assert.equal(cli(['export-xes', '--input', input, '--output', input]).code, 2);
});
