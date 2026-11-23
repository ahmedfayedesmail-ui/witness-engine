import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { importOcel2Json } from '../src/process-ocel2-adapter.js';

function highCardinalityOcel(count) {
  const time = '2026-01-01T10:00:00Z';
  const objects = Array.from({ length: count }, (_, index) => ({
    id: `object-${index}`,
    type: 'entity',
    attributes: [],
    relationships: index === 0 ? [] : [{ objectId: `object-${index - 1}`, qualifier: 'predecessor' }]
  }));
  const events = Array.from({ length: count }, (_, index) => ({
    id: `event-${index}`,
    type: 'observed',
    time,
    relationships: [{ objectId: `object-${index}`, qualifier: 'observed-object' }]
  }));
  return {
    eventTypes: [{ name: 'observed', attributes: [] }],
    objectTypes: [{ name: 'entity', attributes: [] }],
    events,
    objects
  };
}

test('OCEL relationship output assembly scales on high-cardinality objects and preserves exact adjacency', () => {
  const count = 15_000;
  const input = highCardinalityOcel(count);
  const started = performance.now();
  const result = importOcel2Json(input);
  const elapsedMs = performance.now() - started;

  assert.equal(result.comparable, true);
  assert.equal(result.objectCentricLog.objects.length, count);
  assert.equal(result.summary.objectObjectRelationshipCount, count - 1);
  assert.equal(result.objectCentricLog.objects[0].relationships.length, 0);
  assert.equal(result.objectCentricLog.objects[1].relationships.length, 1);
  assert.equal(result.objectCentricLog.objects[1].relationships[0].targetObjectId, 'object-0');
  assert.equal(result.objectCentricLog.objects.at(-1).relationships[0].targetObjectId, `object-${count - 2}`);
  assert.ok(elapsedMs < 8_000, `15,000-object import took ${elapsedMs.toFixed(0)}ms; expected indexed relationship assembly below 8,000ms`);
});
