import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importOcel2Json, readOcel2JsonFile, ProcessOcel2Error, MAX_OCEL2_JSON_BYTES } from '../src/process-ocel2-adapter.js';
import { analyzeProcessEventLog } from '../src/process-mining.js';

function sample() {
  return {
    eventTypes: [
      { name: 'create-order', attributes: [{ name: 'source', type: 'string' }] },
      { name: 'reserve-stock', attributes: [] },
      { name: 'ship-order', attributes: [] }
    ],
    objectTypes: [{ name: 'order', attributes: [{ name: 'region', type: 'string' }] }, { name: 'item', attributes: [] }],
    events: [
      { id: 'e1', type: 'create-order', time: '2026-01-01T10:00:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }, { objectId: 'i1', qualifier: 'item' }], attributes: [{ name: 'source', value: 'web' }] },
      { id: 'e2', type: 'reserve-stock', time: '2026-01-01T10:01:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }, { objectId: 'i1', qualifier: 'item' }] },
      { id: 'e3', type: 'ship-order', time: '2026-01-01T10:05:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }] }
    ],
    objects: [
      { id: 'o1', type: 'order', attributes: [{ name: 'region', value: 'EU' }], relationships: [] },
      { id: 'i1', type: 'item', attributes: [], relationships: [{ objectId: 'o1', qualifier: 'belongs-to' }] }
    ]
  };
}

test('imports the official OCEL 2.0 JSON shape without destroying event-object relationships', () => {
  const imported = importOcel2Json(sample());
  assert.equal(imported.schema, 'witness-process-ocel2-analysis.v1');
  assert.equal(imported.comparable, true);
  assert.equal(imported.summary.eventCount, 3);
  assert.equal(imported.summary.objectCount, 2);
  assert.equal(imported.summary.eventObjectRelationshipCount, 5);
  assert.equal(imported.summary.objectObjectRelationshipCount, 1);
  assert.equal(imported.summary.multiObjectEventCount, 2);
  assert.equal(imported.objectCentricLog.events[0].relationships.length, 2);
});

test('case-centric projection requires an explicit object type and is not guessed', () => {
  const imported = importOcel2Json(sample());
  assert.equal(Object.hasOwn(imported, 'caseProjection'), false);
  assert.throws(() => importOcel2Json(sample(), { caseObjectType: 'invoice' }), { code: 'OCEL2_CASE_OBJECT_TYPE_UNKNOWN' });
  const projected = importOcel2Json(sample(), { caseObjectType: 'order', runId: 'ocel-1' });
  assert.equal(projected.caseProjection.objectType, 'order');
  assert.equal(projected.caseProjection.eventLog.runId, 'ocel-1');
  assert.equal(projected.caseProjection.eventLog.events.length, 3);
  assert.deepEqual(projected.caseProjection.eventLog.events.map((event) => event.caseId), ['o1', 'o1', 'o1']);
  assert.equal(analyzeProcessEventLog(projected.caseProjection.eventLog).comparable, true);
});

test('projection can select a non-primary object type and records its semantic scope', () => {
  const projected = importOcel2Json(sample(), { caseObjectType: 'item' });
  assert.equal(projected.caseProjection.eventLog.events.length, 2);
  assert.ok(projected.caseProjection.eventLog.events.every((event) => event.caseId === 'i1'));
  assert.match(projected.caseProjection.eventLog.source.semanticScope, /explicitly selected object type/);
});

test('missing object relationships and invalid timestamps make an OCEL artifact non-comparable', () => {
  const input = sample();
  input.events[0].time = '2026-01-01T10:00:00';
  input.events[1].relationships = [];
  const result = importOcel2Json(input, { caseObjectType: 'order' });
  assert.equal(result.comparable, false);
  assert.ok(result.quality.issueCodes.includes('EVENT_TIMESTAMP_INVALID'));
  assert.ok(result.quality.issueCodes.includes('EVENT_WITHOUT_OBJECT_RELATIONSHIP'));
  assert.equal(analyzeProcessEventLog(result.caseProjection.eventLog).comparable, false);
});

test('preserves diagnostics for malformed relationship arrays rather than dropping their events', () => {
  const input = sample();
  input.events[0].relationships = 'not-an-array';
  const result = importOcel2Json(input);
  assert.equal(result.summary.eventCount, 3);
  assert.equal(result.comparable, false);
  assert.ok(result.quality.issueCodes.includes('EVENT_RELATIONSHIPS_NOT_ARRAY'));
});

test('unknown event-to-object references are reported and do not become comparable evidence', () => {
  const input = sample();
  input.events[0].relationships[0].objectId = 'missing-object';
  const result = importOcel2Json(input);
  assert.equal(result.comparable, false);
  assert.ok(result.quality.issueCodes.includes('EVENT_OBJECT_REFERENCE_UNKNOWN'));
});

test('rejects duplicate IDs and malformed required collections', () => {
  const duplicated = sample();
  duplicated.events[1].id = duplicated.events[0].id;
  assert.throws(() => importOcel2Json(duplicated), { code: 'OCEL2_EVENT_ID_DUPLICATE' });
  assert.throws(() => importOcel2Json({ events: [] }), { code: 'OCEL2_ARRAY_INVALID' });
  const duplicatedObject = sample();
  duplicatedObject.objects[1].id = duplicatedObject.objects[0].id;
  assert.throws(() => importOcel2Json(duplicatedObject), { code: 'OCEL2_OBJECT_ID_DUPLICATE' });
});

test('enforces resource limits without silently truncating the source', () => {
  assert.throws(() => importOcel2Json(sample(), { maxEvents: 2 }), { code: 'OCEL2_ARRAY_INVALID' });
  assert.throws(() => importOcel2Json(sample(), { maxObjects: 1 }), { code: 'OCEL2_ARRAY_INVALID' });
  assert.throws(() => importOcel2Json(sample(), { maxRelationships: 1 }), { code: 'OCEL2_RELATIONSHIP_LIMIT_EXCEEDED' });
});

test('invalid run IDs fail before producing an artifact', () => {
  assert.throws(() => importOcel2Json(sample(), { runId: '  ' }), (error) => error instanceof ProcessOcel2Error && error.code === 'OCEL2_RUN_ID_INVALID');
});


test('validates declared attribute types and reports undeclared/type-mismatched values', () => {
  const input = sample();
  input.events[0].attributes = [{ name: 'source', value: 7 }, { name: 'unexpected', value: 'x' }];
  const result = importOcel2Json(input);
  assert.equal(result.comparable, false);
  assert.ok(result.quality.issueCodes.includes('ATTRIBUTE_VALUE_TYPE_MISMATCH'));
  assert.ok(result.quality.issueCodes.includes('ATTRIBUTE_NOT_DECLARED'));
});

test('semantic fingerprint is stable when JSON object key insertion order changes', () => {
  const original = sample();
  const reordered = JSON.parse(JSON.stringify(original));
  reordered.events = reordered.events.map((event) => Object.fromEntries(Object.entries(event).reverse()));
  const first = importOcel2Json(original);
  const second = importOcel2Json(reordered);
  assert.equal(first.provenance.contentFingerprint, second.provenance.contentFingerprint);
});

test('empty OCEL event collections carry an explicit quality issue', () => {
  const input = sample();
  input.events = [];
  const result = importOcel2Json(input);
  assert.equal(result.comparable, false);
  assert.ok(result.quality.issueCodes.includes('NO_EVENTS'));
});

test('enforces the hard relationship cap even when a caller requests a larger custom limit', () => {
  assert.throws(() => importOcel2Json(sample(), { maxRelationships: 1_000_001 }), { code: 'OCEL2_LIMIT_INVALID' });
});


test('preserves valid time-varying object attributes as distinct historical states', () => {
  const input = sample();
  input.objects[0].attributes = [
    { name: 'region', time: '2026-01-01T00:00:00Z', value: 'EU' },
    { name: 'region', time: '2026-02-01T00:00:00Z', value: 'US' }
  ];
  const result = importOcel2Json(input);
  assert.equal(result.comparable, true);
  assert.equal(result.objectCentricLog.objects[0].attributes.length, 2);
});

test('rejects duplicated object attribute state at the same timestamp and impossible dates', () => {
  const input = sample();
  input.objects[0].attributes = [
    { name: 'region', time: '2026-01-01T00:00:00Z', value: 'EU' },
    { name: 'region', time: '2026-01-01T00:00:00Z', value: 'US' }
  ];
  assert.equal(importOcel2Json(input).comparable, false);
  const invalidDate = sample();
  invalidDate.events[0].time = '2026-02-30T10:00:00Z';
  assert.equal(importOcel2Json(invalidDate).comparable, false);
});


test('bounds total OCEL attribute definitions and values across the artifact', () => {
  assert.throws(() => importOcel2Json(sample(), { maxAttributes: 1 }), (error) => error instanceof ProcessOcel2Error && error.code === 'OCEL2_ATTRIBUTE_LIMIT_EXCEEDED');
  assert.throws(() => importOcel2Json(sample(), { maxAttributes: MAX_OCEL2_JSON_BYTES + 1 }), { code: 'OCEL2_LIMIT_INVALID' });
});

test('reads bounded OCEL JSON only from regular files and rejects oversized and symlink inputs', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-ocel-safe-input-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const regular = path.join(dir, 'source.ocel.json');
  const link = path.join(dir, 'linked.ocel.json');
  const oversized = path.join(dir, 'oversized.ocel.json');
  await writeFile(regular, JSON.stringify(sample()), 'utf8');
  const imported = await readOcel2JsonFile(regular);
  assert.equal(imported.summary.eventCount, 3);
  await symlink(regular, link);
  await assert.rejects(readOcel2JsonFile(link), (error) => error instanceof ProcessOcel2Error && error.code === 'OCEL2_INPUT_NOT_REGULAR_FILE');
  await writeFile(oversized, '');
  await truncate(oversized, MAX_OCEL2_JSON_BYTES + 1);
  await assert.rejects(readOcel2JsonFile(oversized), (error) => error instanceof ProcessOcel2Error && error.code === 'OCEL2_SIZE_LIMIT_EXCEEDED');
});
