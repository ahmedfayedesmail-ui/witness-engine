import test from 'node:test';
import assert from 'node:assert/strict';
import { importOcel2Json } from '../src/process-ocel2-adapter.js';
import { buildObjectCentricProcessInsights, PROCESS_OCEL_INSIGHTS_SCHEMA } from '../src/process-ocel-insights.js';

function sample() {
  return {
    eventTypes: [
      { name: 'Create order', attributes: [] },
      { name: 'Pick item', attributes: [] },
      { name: 'Pack order', attributes: [] },
      { name: 'Ship order', attributes: [] },
      { name: 'Cancel order', attributes: [] },
      { name: 'Create invoice', attributes: [] },
      { name: 'Approve invoice', attributes: [] }
    ],
    objectTypes: [
      { name: 'order', attributes: [] },
      { name: 'item', attributes: [] },
      { name: 'shipment', attributes: [] },
      { name: 'invoice', attributes: [] }
    ],
    events: [
      { id: 'e1', type: 'Create order', time: '2026-01-01T10:00:00Z', relationships: [{ objectId: 'o1', qualifier: 'created' }, { objectId: 'i1', qualifier: 'contains' }] },
      { id: 'e2', type: 'Pick item', time: '2026-01-01T10:05:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }, { objectId: 'i1', qualifier: 'picked' }] },
      { id: 'e3', type: 'Pack order', time: '2026-01-01T10:08:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }, { objectId: 's1', qualifier: 'packed-for' }] },
      { id: 'e4', type: 'Ship order', time: '2026-01-01T10:15:00Z', relationships: [{ objectId: 'o1', qualifier: 'order' }, { objectId: 's1', qualifier: 'shipment' }] },
      { id: 'e5', type: 'Create order', time: '2026-01-02T10:00:00Z', relationships: [{ objectId: 'o2', qualifier: 'created' }, { objectId: 'i2', qualifier: 'contains' }] },
      { id: 'e6', type: 'Cancel order', time: '2026-01-02T10:20:00Z', relationships: [{ objectId: 'o2', qualifier: 'cancelled' }, { objectId: 'i2', qualifier: 'item-in-cancelled-order' }] },
      { id: 'e7', type: 'Create order', time: '2026-01-03T09:00:00Z', relationships: [{ objectId: 'o3', qualifier: 'created' }] },
      { id: 'e8', type: 'Ship order', time: '2026-01-03T09:00:00Z', relationships: [{ objectId: 'o3', qualifier: 'shipped' }, { objectId: 's2', qualifier: 'shipment' }] },
      { id: 'e9', type: 'Create invoice', time: '2026-01-01T10:16:00Z', relationships: [{ objectId: 'o1', qualifier: 'billed' }, { objectId: 'inv1', qualifier: 'invoice' }] },
      { id: 'e10', type: 'Approve invoice', time: '2026-01-01T10:18:00Z', relationships: [{ objectId: 'inv1', qualifier: 'approved' }] }
    ],
    objects: [
      { id: 'o1', type: 'order', attributes: [], relationships: [] },
      { id: 'o2', type: 'order', attributes: [], relationships: [] },
      { id: 'o3', type: 'order', attributes: [], relationships: [] },
      { id: 'o4', type: 'order', attributes: [], relationships: [] },
      { id: 'i1', type: 'item', attributes: [], relationships: [] },
      { id: 'i2', type: 'item', attributes: [], relationships: [] },
      { id: 's1', type: 'shipment', attributes: [], relationships: [] },
      { id: 's2', type: 'shipment', attributes: [], relationships: [] },
      { id: 'inv1', type: 'invoice', attributes: [], relationships: [] }
    ]
  };
}

test('analyzes object lifecycles without a case-centric projection', () => {
  const artifact = importOcel2Json(sample());
  const report = buildObjectCentricProcessInsights(artifact, { minimumObjectsForPattern: 2 });
  assert.equal(report.schema, PROCESS_OCEL_INSIGHTS_SCHEMA);
  assert.equal(report.status, 'ANALYZED');
  assert.equal(report.evidencePolicy.caseCentricProjectionUsed, false);
  assert.equal(report.evidencePolicy.rawObjectIdsEmitted, false);
  assert.equal(report.summary.objectCount, 9);
  assert.equal(report.summary.eventCount, 10);
  assert.ok(report.objectTypeProfiles.some((profile) => profile.objectType === 'order' && profile.objectsWithoutEventsCount === 1));
  assert.ok(report.crossObjectInteractions.some((pair) => pair.typeA === 'item' && pair.typeB === 'order'));
  assert.ok(report.insights.some((insight) => insight.id.startsWith('OCEL_OBJECTS_WITHOUT_EVENTS:order')));
  assert.ok(report.insights.some((insight) => insight.id === 'OCEL_CROSS_OBJECT_INTERACTIONS'));
});

test('keeps co-occurrence descriptive and does not mislabel it causal', () => {
  const report = buildObjectCentricProcessInsights(importOcel2Json(sample()));
  assert.equal(report.evidencePolicy.claimsAreCausal, false);
  const insight = report.insights.find((item) => item.id === 'OCEL_CROSS_OBJECT_INTERACTIONS');
  assert.match(insight.explanation, /does not establish causal influence/i);
  assert.doesNotMatch(JSON.stringify(report), /"objectId"\s*:/);
  assert.doesNotMatch(JSON.stringify(report), /"sourceEventId"\s*:/);
});

test('counts every distinct object pair when one event links multiple objects of the same type', () => {
  const source = sample();
  source.objects.push({ id: 'i3', type: 'item', attributes: [], relationships: [] });
  source.events.push({ id: 'e11', type: 'Create invoice', time: '2026-01-04T10:00:00Z', relationships: [
    { objectId: 'o1', qualifier: 'order' },
    { objectId: 'o2', qualifier: 'related-order' },
    { objectId: 'i3', qualifier: 'item' }
  ] });
  const report = buildObjectCentricProcessInsights(importOcel2Json(source));
  const orderItem = report.crossObjectInteractions.find((pair) => pair.typeA === 'item' && pair.typeB === 'order');
  assert.equal(orderItem.eventCount, 5);
  assert.equal(orderItem.distinctObjectPairCount, 4);
  assert.equal(report.resourceBudget.objectPairComparisons, report.summary.objectPairComparisons);
});

test('objects with same-time linked events are excluded from lifecycle order and span metrics', () => {
  const report = buildObjectCentricProcessInsights(importOcel2Json(sample()));
  const orders = report.objectTypeProfiles.find((profile) => profile.objectType === 'order');
  assert.equal(orders.lifecycleOrderAmbiguousObjectCount, 1);
  assert.equal(orders.sequenceEligibleObjectCount, 2);
  assert.equal(orders.observedSpan.objectCountWithSpan, 2);
  assert.equal(report.summary.lifecycleOrderAmbiguousObjectCount, 1);
});

test('non-comparable OCEL emits a blocking report without operational insights', () => {
  const source = sample();
  source.events[0].time = '2026-01-01T10:00:00';
  const artifact = importOcel2Json(source);
  const report = buildObjectCentricProcessInsights(artifact);
  assert.equal(report.status, 'BLOCKED_NON_COMPARABLE');
  assert.equal(report.comparable, false);
  assert.deepEqual(report.insights.map((insight) => insight.id), ['OCEL_NOT_COMPARABLE']);
  assert.equal(report.objectTypeProfiles.length, 0);
});

test('rejects invalid schema, locale and unreasonable resource limits', () => {
  assert.throws(() => buildObjectCentricProcessInsights({}), /witness-process-ocel2-analysis/);
  assert.throws(() => buildObjectCentricProcessInsights(importOcel2Json(sample()), { locale: 'fr' }), /locale/);
  assert.throws(() => buildObjectCentricProcessInsights(importOcel2Json(sample()), { maxObjectTypes: 501 }), /maxObjectTypes/);
  assert.throws(() => buildObjectCentricProcessInsights(importOcel2Json(sample()), { maxInteractionPairs: 501 }), /maxInteractionPairs/);
  assert.throws(() => buildObjectCentricProcessInsights(importOcel2Json(sample()), { maxObjectPairComparisons: 5_000_001 }), /maxObjectPairComparisons/);
});

test('uses stable interaction summaries independent of source event array order', () => {
  const a = importOcel2Json(sample());
  const reorderedSource = sample();
  reorderedSource.events.reverse();
  const b = importOcel2Json(reorderedSource);
  const first = buildObjectCentricProcessInsights(a, { minimumObjectsForPattern: 2 });
  const second = buildObjectCentricProcessInsights(b, { minimumObjectsForPattern: 2 });
  assert.deepEqual(first.crossObjectInteractions, second.crossObjectInteractions);
  assert.deepEqual(first.objectTypeProfiles.map((profile) => ({ type: profile.objectType, variants: profile.topLifecycleVariants })), second.objectTypeProfiles.map((profile) => ({ type: profile.objectType, variants: profile.topLifecycleVariants })));
});

test('caps cross-object pair expansion before high-fanout inputs consume unbounded work', () => {
  const source = sample();
  source.objectTypes.push({ name: 'parcel', attributes: [] });
  for (let index = 0; index < 8; index += 1) source.objects.push({ id: `p${index}`, type: 'parcel', attributes: [], relationships: [] });
  source.events.push({ id: 'wide', type: 'Create invoice', time: '2026-01-04T10:00:00Z', relationships: [
    ...source.objects.filter((object) => object.type === 'order').map((object) => ({ objectId: object.id, qualifier: 'order' })),
    ...source.objects.filter((object) => object.type === 'parcel').map((object) => ({ objectId: object.id, qualifier: 'parcel' }))
  ] });
  const artifact = importOcel2Json(source);
  assert.throws(() => buildObjectCentricProcessInsights(artifact, { maxObjectPairComparisons: 10 }), /cross-object pair comparisons/);
});

test('localized insight generation supports Arabic and Spanish', () => {
  const artifact = importOcel2Json(sample());
  assert.match(buildObjectCentricProcessInsights(artifact, { locale: 'ar' }).insights[0].title, /كائنات|أحداث|ملخص|توجد/);
  assert.equal(buildObjectCentricProcessInsights(artifact, { locale: 'es' }).locale, 'es');
});
