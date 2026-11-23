/**
 * Small, deterministic helpers for recording WITNESS observation provenance.
 *
 * observedAt means: the wall-clock instant when WITNESS materializes a settled
 * transition observation (after the post-action snapshot is available). It is
 * not the time a business event occurred inside the target application.
 */
export function observationTimestampNow(clock = () => new Date()) {
  if (typeof clock !== 'function') {
    const error = new TypeError('clock must be a function returning a Date.');
    error.code = 'OBSERVATION_CLOCK_INVALID';
    throw error;
  }
  const value = clock();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    const error = new TypeError('clock must return a valid Date.');
    error.code = 'OBSERVATION_CLOCK_INVALID';
    throw error;
  }
  return value.toISOString();
}

/**
 * Allocate a zero-based, strictly increasing sequence for each persona across
 * the complete scan run. Call this for every event written into a persona's
 * process trace, including re-entry probes. Equal timestamps therefore do not
 * force the analyzer to guess ordering.
 */
export function createObservationSequenceAllocator() {
  const nextByPersona = new Map();
  return function nextObservationSequence(personaId) {
    if (typeof personaId !== 'string' || personaId.trim().length === 0 || personaId.length > 128) {
      const error = new TypeError('personaId must be a non-empty string of at most 128 characters.');
      error.code = 'OBSERVATION_PERSONA_INVALID';
      throw error;
    }
    const next = nextByPersona.get(personaId) ?? 0;
    if (!Number.isSafeInteger(next) || next < 0 || next >= Number.MAX_SAFE_INTEGER) {
      const error = new RangeError(`Observation sequence exhausted for persona ${personaId}.`);
      error.code = 'OBSERVATION_SEQUENCE_EXHAUSTED';
      throw error;
    }
    nextByPersona.set(personaId, next + 1);
    return next;
  };
}


/**
 * Restore source observation order after WITNESS collects normal transitions
 * through the onStep callback and re-entry probes from the returned journey
 * list. Validates the whole batch before mutating it, and refuses missing or
 * duplicate sequence values rather than inventing an ordering.
 */
export function sortObservedTransitionsBySequence(transitions) {
  if (!Array.isArray(transitions)) {
    const error = new TypeError('transitions must be an array.');
    error.code = 'OBSERVED_TRANSITIONS_INVALID';
    throw error;
  }
  const seen = new Set();
  for (let index = 0; index < transitions.length; index += 1) {
    const transition = transitions[index];
    if (transition === null || typeof transition !== 'object' || Array.isArray(transition)
        || !Number.isSafeInteger(transition.observedSequence) || transition.observedSequence < 0) {
      const error = new TypeError(`transition at index ${index} must have a non-negative safe observedSequence.`);
      error.code = 'OBSERVED_SEQUENCE_INVALID';
      throw error;
    }
    if (seen.has(transition.observedSequence)) {
      const error = new TypeError(`observedSequence ${transition.observedSequence} is duplicated.`);
      error.code = 'OBSERVED_SEQUENCE_DUPLICATE';
      throw error;
    }
    seen.add(transition.observedSequence);
  }
  transitions.sort((left, right) => left.observedSequence - right.observedSequence);
  return transitions;
}
