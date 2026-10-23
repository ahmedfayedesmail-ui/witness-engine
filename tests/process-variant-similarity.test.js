import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeProcessEventLog, PROCESS_EVENT_LOG_SCHEMA } from '../src/process-mining.js';
import { compareProcessVariantSimilarity } from '../src/process-variant-similarity.js';

function analysis(runId, sequences) {
  const events = [];
  let id = 0;
  let offset = Date.parse('2026-01-01T00:00:00Z');
  for (const [caseIndex, activities] of sequences.entries()) {
    activities.forEach((activity, index) => events.push({
      caseId: `${runId}-case-${caseIndex}`,
      activity,
      timestamp: new Date(offset + index * 60_000).toISOString(),
      eventId: `${runId}-event-${id}`,
      sequence: id++
    }));
    offset += 10_000_000;
  }
  return analyzeProcessEventLog({ schema: PROCESS_EVENT_LOG_SCHEMA, runId, events });
}

test('matches exact paths and ranks near-identical sequence variants', () => {
  const left = analysis('left', [['Create', 'Approve', 'Ship'], ['Create', 'Approve', 'Ship'], ['Create', 'Cancel']]);
  const right = analysis('right', [['Create', 'Approve', 'Ship'], ['Create', 'Review', 'Ship'], ['Create', 'Cancel']]);
  const report = compareProcessVariantSimilarity(left, right, { threshold: 0.6 });
  assert.equal(report.comparable, true);
  assert.equal(report.summary.exactSequencePairs, 2);
  assert.ok(report.pairs.some((pair) => pair.classification === 'SIMILAR_SEQUENCE_NOT_IDENTICAL'));
  assert.equal(report.pairs[0].similarity, 1);
});

test('reports edit distance and relative path shares deterministically', () => {
  const left = analysis('left', [['A', 'B', 'C']]);
  const right = analysis('right', [['A', 'X', 'C']]);
  const a = compareProcessVariantSimilarity(left, right, { threshold: 0 });
  const b = compareProcessVariantSimilarity(left, right, { threshold: 0 });
  assert.deepEqual(a, b);
  assert.equal(a.pairs[0].editDistance, 1);
  assert.ok(a.pairs[0].similarity > 0 && a.pairs[0].similarity < 1);
  assert.equal(a.pairs[0].shareDelta, 0);
});

test('threshold filters candidates without treating similar as identical', () => {
  const report = compareProcessVariantSimilarity(analysis('a', [['A', 'B', 'C']]), analysis('b', [['A', 'X', 'C']]), { threshold: 0.99 });
  assert.equal(report.pairs.length, 0);
  assert.ok(report.limitations.some((item) => item.includes('not proof')));
});

test('rejects incomplete analyses', () => {
  const bad = { schema: 'witness-process-analysis.v1', status: 'incomplete', comparable: false, variants: [] };
  assert.throws(() => compareProcessVariantSimilarity(bad, analysis('right', [['A']])), { code: 'PROCESS_ANALYSIS_INCOMPLETE' });
});

test('caps pair computation and variant sizes rather than becoming an unbounded quadratic job', () => {
  const left = analysis('left', Array.from({ length: 20 }, (_, i) => [`A${i}`]));
  const right = analysis('right', Array.from({ length: 20 }, (_, i) => [`B${i}`]));
  assert.throws(() => compareProcessVariantSimilarity(left, right, { threshold: 0, maxCells: 10 }), { code: 'SIMILARITY_CELL_BUDGET_EXCEEDED' });
  assert.throws(() => compareProcessVariantSimilarity(left, right, { maxVariantsPerSide: 10 }), { code: 'PROCESS_VARIANT_LIMIT_EXCEEDED' });
});

test('rejects invalid thresholds and resource arguments', () => {
  const left = analysis('left', [['A']]);
  const right = analysis('right', [['A']]);
  assert.throws(() => compareProcessVariantSimilarity(left, right, { threshold: 1.1 }), { code: 'SIMILARITY_THRESHOLD_INVALID' });
  assert.throws(() => compareProcessVariantSimilarity(left, right, { maxResults: 0 }), { code: 'SIMILARITY_RESULT_LIMIT_INVALID' });
});
