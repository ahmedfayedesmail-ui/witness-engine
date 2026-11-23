import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareProcessVariantDrift,
  DEFAULT_STABLE_SHARE_THRESHOLD,
  PROCESS_ANALYSIS_SCHEMA,
  ProcessVariantDriftError
} from '../src/process-variant-drift.js';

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

test('variant drift reports new and absent variants deterministically', () => {
  const previous = analysis('before', [['A', ['open', 'pay'], 2], ['B', ['open', 'cancel'], 1]]);
  const current = analysis('after', [['A', ['open', 'pay'], 2], ['C', ['open', 'refund'], 3]]);
  const result = compareProcessVariantDrift(previous, current);

  assert.equal(result.comparable, true);
  assert.deepEqual(result.entries.map((entry) => [entry.variantId, entry.driftTypes[0]]), [
    ['A', 'SHARE_CHANGED'],
    ['B', 'OBSERVED_VARIANT_ABSENT'],
    ['C', 'NEW_VARIANT']
  ]);
  assert.equal(result.summary.newVariants, 1);
  assert.equal(result.summary.absentVariants, 1);
  assert.deepEqual(result, compareProcessVariantDrift(previous, current));
});

test('variant drift separates absolute frequency from share changes', () => {
  const previous = analysis('before', [['A', ['open', 'pay'], 4], ['B', ['open', 'cancel'], 6]]);
  const current = analysis('after', [['A', ['open', 'pay'], 4], ['B', ['open', 'cancel'], 16]]);
  const result = compareProcessVariantDrift(previous, current);
  const a = result.entries.find((entry) => entry.variantId === 'A');
  const b = result.entries.find((entry) => entry.variantId === 'B');

  assert.equal(DEFAULT_STABLE_SHARE_THRESHOLD, 0.05);
  assert.deepEqual(a.driftTypes, ['SHARE_CHANGED']);
  assert.equal(a.frequencyDelta, 0);
  assert.equal(a.previousProportion, 0.4);
  assert.equal(a.currentProportion, 0.2);
  assert.deepEqual(b.driftTypes, ['FREQUENCY_CHANGED', 'SHARE_CHANGED']);
  assert.equal(b.frequencyDelta, 10);
});

test('zero-case analyses do not produce NaN or infinity', () => {
  const empty = analysis('empty', []);
  const populated = analysis('populated', [['A', ['start', 'finish'], 1]]);
  const result = compareProcessVariantDrift(empty, populated);

  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].previousProportion, 0);
  assert.equal(result.entries[0].currentProportion, 1);
  assert.doesNotMatch(JSON.stringify(result), /NaN|Infinity/);
});

test('incomplete input is explicitly non-comparable, not a successful comparison', () => {
  const complete = analysis('before', [['A', ['start'], 1]]);
  const incomplete = analysis('after', [['A', ['start'], 1]], { status: 'incomplete', comparable: false });
  const result = compareProcessVariantDrift(complete, incomplete);

  assert.equal(result.status, 'NON_COMPARABLE');
  assert.equal(result.comparable, false);
  assert.equal(result.entries.length, 0);
  assert.ok(result.reasons.includes('current:analysis_incomplete'));
});

test('invalid schemas, duplicate IDs, and inconsistent case totals are rejected', () => {
  assert.throws(() => compareProcessVariantDrift({}, analysis('ok', [])), (error) => error.code === 'PROCESS_ANALYSIS_SCHEMA_INVALID');
  assert.throws(() => compareProcessVariantDrift(
    analysis('bad', [['A', ['start'], 1], ['A', ['finish'], 1]]), analysis('ok', [])
  ), (error) => error.code === 'PROCESS_VARIANT_DUPLICATE');
  assert.throws(() => compareProcessVariantDrift(
    analysis('bad', [['A', ['start'], 2]], { summary: { totalCases: 99 } }), analysis('ok', [])
  ), (error) => error.code === 'PROCESS_ANALYSIS_CASE_COUNT_MISMATCH');
});

test('drift entry limit fails rather than silently truncating', () => {
  const previousPairs = Array.from({ length: 2_501 }, (_, i) => [`old-${i}`, [`old-${i}`], 1]);
  const currentPairs = Array.from({ length: 2_501 }, (_, i) => [`new-${i}`, [`new-${i}`], 1]);
  assert.throws(
    () => compareProcessVariantDrift(analysis('before', previousPairs), analysis('after', currentPairs)),
    (error) => error instanceof ProcessVariantDriftError && error.code === 'DRIFT_LIMIT_EXCEEDED'
  );
});
