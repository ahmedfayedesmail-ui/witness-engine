import { normalizeProcessAnalysis, PROCESS_ANALYSIS_SCHEMA } from './process-variant-drift.js';

export const PROCESS_VARIANT_SIMILARITY_SCHEMA = 'witness-process-variant-similarity.v1';
export const DEFAULT_SIMILARITY_THRESHOLD = 0.5;
export const MAX_VARIANTS_PER_SIDE = 500;
export const MAX_SIMILARITY_CELLS = 30_000_000;
export const MAX_SIMILARITY_RESULTS = 5_000;

export class ProcessVariantSimilarityError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessVariantSimilarityError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
function fail(code, message, details) { throw new ProcessVariantSimilarityError(code, message, details); }
function validateOptions({ threshold = DEFAULT_SIMILARITY_THRESHOLD, maxResults = 500, maxVariantsPerSide = MAX_VARIANTS_PER_SIDE, maxCells = MAX_SIMILARITY_CELLS } = {}) {
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) fail('SIMILARITY_THRESHOLD_INVALID', 'threshold must be between 0 and 1.');
  if (!Number.isSafeInteger(maxResults) || maxResults < 1 || maxResults > MAX_SIMILARITY_RESULTS) fail('SIMILARITY_RESULT_LIMIT_INVALID', `maxResults must be from 1 through ${MAX_SIMILARITY_RESULTS}.`);
  if (!Number.isSafeInteger(maxVariantsPerSide) || maxVariantsPerSide < 1 || maxVariantsPerSide > MAX_VARIANTS_PER_SIDE) fail('SIMILARITY_VARIANT_LIMIT_INVALID', `maxVariantsPerSide must be from 1 through ${MAX_VARIANTS_PER_SIDE}.`);
  if (!Number.isSafeInteger(maxCells) || maxCells < 1 || maxCells > MAX_SIMILARITY_CELLS) fail('SIMILARITY_CELL_LIMIT_INVALID', `maxCells must be from 1 through ${MAX_SIMILARITY_CELLS}.`);
  return { threshold, maxResults, maxVariantsPerSide, maxCells };
}

function levenshteinDistance(left, right) {
  if (left.length > right.length) return levenshteinDistance(right, left);
  let previous = Array.from({ length: left.length + 1 }, (_, index) => index);
  let current = new Array(left.length + 1);
  for (let row = 1; row <= right.length; row += 1) {
    current[0] = row;
    for (let column = 1; column <= left.length; column += 1) {
      const substitution = previous[column - 1] + (left[column - 1] === right[row - 1] ? 0 : 1);
      const insertion = current[column - 1] + 1;
      const deletion = previous[column] + 1;
      current[column] = Math.min(substitution, insertion, deletion);
    }
    [previous, current] = [current, previous];
  }
  return previous[left.length];
}
function proportion(frequency, total) { return total > 0 ? frequency / total : null; }
function stableSort(a, b) {
  return (b.similarity - a.similarity)
    || (b.frequencyWeight - a.frequencyWeight)
    || (a.leftVariantId < b.leftVariantId ? -1 : a.leftVariantId > b.leftVariantId ? 1 : 0)
    || (a.rightVariantId < b.rightVariantId ? -1 : a.rightVariantId > b.rightVariantId ? 1 : 0);
}

/**
 * Compare variants from two complete WITNESS process analyses using exact
 * activity-label sequence edit similarity. This is lexical path similarity,
 * not semantic similarity, process-model equivalence, or business risk.
 */
export function compareProcessVariantSimilarity(leftAnalysis, rightAnalysis, rawOptions = {}) {
  const options = validateOptions(rawOptions);
  const left = normalizeProcessAnalysis(leftAnalysis, { maxVariants: options.maxVariantsPerSide });
  const right = normalizeProcessAnalysis(rightAnalysis, { maxVariants: options.maxVariantsPerSide });
  if (left.schema !== PROCESS_ANALYSIS_SCHEMA || right.schema !== PROCESS_ANALYSIS_SCHEMA) fail('SIMILARITY_ANALYSIS_SCHEMA_INVALID', 'Both inputs must be valid witness-process-analysis.v1 analyses.');
  // Same rule as variant drift: labels from different policies name the same
  // behavior differently, so an edit distance between them measures relabeling.
  if (left.activityLabelPolicy !== right.activityLabelPolicy) {
    const declared = left.activityLabelPolicy !== undefined && right.activityLabelPolicy !== undefined;
    return {
      schema: PROCESS_VARIANT_SIMILARITY_SCHEMA,
      status: 'NON_COMPARABLE',
      comparable: false,
      reasons: [declared ? 'activity_label_policy_mismatch' : 'activity_label_policy_undeclared'],
      activityLabelPolicies: { left: left.activityLabelPolicy ?? null, right: right.activityLabelPolicy ?? null },
      method: 'normalized-levenshtein-activity-label-sequence-v1',
      leftRunId: left.runId,
      rightRunId: right.runId,
      summary: null,
      pairs: [],
      limitations: ['Analyses built with different activity label policies cannot be compared by label sequence.']
    };
  }
  if (left.variants.length > options.maxVariantsPerSide || right.variants.length > options.maxVariantsPerSide) {
    fail('SIMILARITY_VARIANT_LIMIT_EXCEEDED', `Each analysis may contain at most ${options.maxVariantsPerSide} variants.`, { left: left.variants.length, right: right.variants.length, limit: options.maxVariantsPerSide });
  }
  const leftTotal = left.summary.totalCases;
  const rightTotal = right.summary.totalCases;
  if (leftTotal === 0 || rightTotal === 0) fail('SIMILARITY_EMPTY_CASES', 'Both analyses must contain at least one case.');
  const maxLength = 2_000;
  for (const [side, variants] of [['left', left.variants], ['right', right.variants]]) {
    const longVariant = variants.find((variant) => variant.activities.length > maxLength);
    if (longVariant) fail('SIMILARITY_SEQUENCE_TOO_LONG', `${side} variant ${longVariant.variantId} exceeds the ${maxLength}-activity sequence limit.`, { side, variantId: longVariant.variantId, actual: longVariant.activities.length, limit: maxLength });
  }

  let cells = 0;
  for (const a of left.variants) for (const b of right.variants) {
    cells += (a.activities.length + 1) * (b.activities.length + 1);
    if (cells > options.maxCells) fail('SIMILARITY_CELL_BUDGET_EXCEEDED', `Variant comparison needs more than ${options.maxCells} dynamic-programming cells. Narrow the input or increase resource limits only after review.`, { actual: cells, limit: options.maxCells });
  }

  const candidates = [];
  for (const a of left.variants) {
    for (const b of right.variants) {
      const longest = Math.max(a.activities.length, b.activities.length);
      const distance = levenshteinDistance(a.activities, b.activities);
      const similarity = longest === 0 ? 1 : 1 - (distance / longest);
      if (similarity < options.threshold) continue;
      const leftShare = proportion(a.frequency, leftTotal);
      const rightShare = proportion(b.frequency, rightTotal);
      const weighted = Math.sqrt((leftShare ?? 0) * (rightShare ?? 0));
      candidates.push({
        leftVariantId: a.variantId,
        rightVariantId: b.variantId,
        leftActivities: [...a.activities],
        rightActivities: [...b.activities],
        leftFrequency: a.frequency,
        rightFrequency: b.frequency,
        leftShare,
        rightShare,
        frequencyDelta: b.frequency - a.frequency,
        shareDelta: leftShare === null || rightShare === null ? null : rightShare - leftShare,
        editDistance: distance,
        similarity,
        classification: distance === 0 ? 'EXACT_SEQUENCE' : 'SIMILAR_SEQUENCE_NOT_IDENTICAL',
        frequencyWeight: weighted
      });
    }
  }
  candidates.sort(stableSort);
  const results = candidates.slice(0, options.maxResults).map(({ frequencyWeight, ...item }) => item);
  return {
    schema: PROCESS_VARIANT_SIMILARITY_SCHEMA,
    status: 'COMPARABLE',
    comparable: true,
    method: 'normalized-levenshtein-activity-label-sequence-v1',
    threshold: options.threshold,
    leftRunId: left.runId,
    rightRunId: right.runId,
    resourceBudget: { candidatePairs: left.variants.length * right.variants.length, dynamicProgrammingCells: cells, maxCells: options.maxCells },
    summary: {
      leftCaseCount: leftTotal,
      rightCaseCount: rightTotal,
      leftVariantCount: left.variants.length,
      rightVariantCount: right.variants.length,
      pairsAtOrAboveThreshold: candidates.length,
      exactSequencePairs: candidates.filter((item) => item.editDistance === 0).length,
      similarNonIdenticalPairs: candidates.filter((item) => item.editDistance > 0).length,
      resultCount: results.length,
      resultsTruncated: candidates.length > results.length
    },
    pairs: results,
    limitations: ['Similarity is based only on ordered activity labels; it does not compare business semantics, attributes, timestamps, causal relations, or model equivalence.', 'A high score is not proof that two variants are equivalent.', 'Only complete, comparable analyses can be compared.']
  };
}
