import test from 'node:test';
import assert from 'node:assert/strict';
import {
  observationTimestampNow,
  createObservationSequenceAllocator,
  sortObservedTransitionsBySequence
} from '../src/observation-metadata.js';

test('observation timestamp uses the supplied observation clock and emits UTC ISO format', () => {
  const observedAt = observationTimestampNow(() => new Date('2026-10-22T05:10:11.123Z'));
  assert.equal(observedAt, '2026-10-22T05:10:11.123Z');
  assert.ok(Number.isFinite(Date.parse(observedAt)));
});

test('observation timestamp rejects non-functions and invalid clock values', () => {
  assert.throws(() => observationTimestampNow(null), { code: 'OBSERVATION_CLOCK_INVALID' });
  assert.throws(() => observationTimestampNow(() => '2026-10-22T05:10:11Z'), { code: 'OBSERVATION_CLOCK_INVALID' });
  assert.throws(() => observationTimestampNow(() => new Date(Number.NaN)), { code: 'OBSERVATION_CLOCK_INVALID' });
});

test('sequence allocation is monotonic per persona and independent across personas', () => {
  const next = createObservationSequenceAllocator();
  assert.equal(next('guest'), 0);
  assert.equal(next('customer'), 0);
  assert.equal(next('guest'), 1);
  assert.equal(next('guest'), 2);
  assert.equal(next('customer'), 1);
});

test('sequence allocator rejects invalid persona identifiers', () => {
  const next = createObservationSequenceAllocator();
  for (const invalid of ['', '  ', null, undefined, 1, 'x'.repeat(129)]) {
    assert.throws(() => next(invalid), { code: 'OBSERVATION_PERSONA_INVALID' });
  }
});


test('transition ordering helper restores observation order for normal and re-entry records', () => {
  const transitions = [
    { type: 'journey-action', observedSequence: 0 },
    { type: 'journey-action', observedSequence: 2 },
    { type: 'reentry-probe', observedSequence: 1 }
  ];
  const returned = sortObservedTransitionsBySequence(transitions);
  assert.equal(returned, transitions);
  assert.deepEqual(transitions.map((item) => item.observedSequence), [0, 1, 2]);
  assert.deepEqual(transitions.map((item) => item.type), ['journey-action', 'reentry-probe', 'journey-action']);
});

test('transition ordering helper fails before mutation on missing or invalid sequence', () => {
  const transitions = [{ observedSequence: 2 }, { observedSequence: null }, { observedSequence: 0 }];
  const original = [...transitions];
  assert.throws(() => sortObservedTransitionsBySequence(transitions), (error) => error.code === 'OBSERVED_SEQUENCE_INVALID');
  assert.deepEqual(transitions, original);
});

test('transition ordering helper rejects duplicate sequences before mutation', () => {
  const transitions = [{ observedSequence: 2 }, { observedSequence: 2 }, { observedSequence: 1 }];
  const original = [...transitions];
  assert.throws(() => sortObservedTransitionsBySequence(transitions), (error) => error.code === 'OBSERVED_SEQUENCE_DUPLICATE');
  assert.deepEqual(transitions, original);
});
