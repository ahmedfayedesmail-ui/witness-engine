import { createHash } from 'node:crypto';

export const PROCESS_ANALYSIS_SCHEMA = 'witness-process-analysis.v1';
export const PROCESS_VARIANT_DRIFT_SCHEMA = 'witness-process-variant-drift.v1';
export const DEFAULT_STABLE_SHARE_THRESHOLD = 0.05;
export const MAX_PROCESS_VARIANTS = 5_000;

export class ProcessVariantDriftError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessVariantDriftError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessVariantDriftError(code, message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function fingerprintProcessAnalysis(analysis) {
  return createHash('sha256').update(stableJson(analysis)).digest('hex');
}

function analysisIsIncomplete(analysis) {
  const status = String(analysis.status ?? '').toLowerCase().replaceAll('-', '_');
  return status === 'incomplete'
    || status === 'invalid'
    || status === 'non_comparable'
    || analysis.comparable === false
    || analysis.dataQuality?.complete === false
    || analysis.dataQuality?.status === 'incomplete'
    || analysis.dataQuality?.status === 'invalid';
}

/**
 * Validate and reduce a Process Mining analysis to the stable representation
 * needed for variant comparisons. No timestamps or observations are invented.
 */
export function normalizeProcessAnalysis(analysis, { maxVariants = MAX_PROCESS_VARIANTS } = {}) {
  if (!isRecord(analysis)) fail('PROCESS_ANALYSIS_INVALID', 'Process analysis must be a JSON object.');
  if (analysis.schema !== PROCESS_ANALYSIS_SCHEMA) {
    fail('PROCESS_ANALYSIS_SCHEMA_INVALID', `Expected schema ${PROCESS_ANALYSIS_SCHEMA}.`);
  }
  if (analysisIsIncomplete(analysis)) {
    fail('PROCESS_ANALYSIS_INCOMPLETE', 'Incomplete or explicitly non-comparable process analysis cannot be used as verified evidence.');
  }
  if (!Array.isArray(analysis.variants)) {
    fail('PROCESS_ANALYSIS_VARIANTS_INVALID', 'Process analysis must contain a variants array.');
  }
  if (!Number.isSafeInteger(maxVariants) || maxVariants < 0) {
    fail('PROCESS_VARIANT_LIMIT_INVALID', 'maxVariants must be a non-negative safe integer.');
  }
  if (analysis.variants.length > maxVariants) {
    fail('PROCESS_VARIANT_LIMIT_EXCEEDED', `Process analysis contains more than ${maxVariants} variants.`);
  }

  const seen = new Set();
  const variants = analysis.variants.map((variant, index) => {
    if (!isRecord(variant)) fail('PROCESS_VARIANT_INVALID', `Variant at index ${index} must be an object.`);
    const sequence = variant.activities ?? variant.activitySequence ?? variant.sequence;
    if (!Array.isArray(sequence) || !sequence.every((activity) => typeof activity === 'string' && activity.length > 0)) {
      fail('PROCESS_VARIANT_SEQUENCE_INVALID', `Variant at index ${index} must contain a string activity sequence.`);
    }
    const expectedId = createHash('sha256').update(stableJson(sequence)).digest('hex').slice(0, 24);
    const variantId = variant.variantId ?? variant.id ?? expectedId;
    if (typeof variantId !== 'string' || variantId.trim().length === 0 || variantId.length > 256) {
      fail('PROCESS_VARIANT_ID_INVALID', `Variant at index ${index} has an invalid variantId.`);
    }
    if (seen.has(variantId)) fail('PROCESS_VARIANT_DUPLICATE', `Duplicate variantId: ${variantId}.`);
    seen.add(variantId);

    const frequency = variant.frequency ?? variant.count ?? variant.caseCount;
    if (!Number.isSafeInteger(frequency) || frequency < 0) {
      fail('PROCESS_VARIANT_FREQUENCY_INVALID', `Variant ${variantId} must have a non-negative integer frequency.`);
    }
    return { variantId, activities: [...sequence], frequency };
  }).sort((a, b) => (a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0));

  const totalCases = variants.reduce((sum, variant) => sum + variant.frequency, 0);
  if (!Number.isSafeInteger(totalCases)) fail('PROCESS_ANALYSIS_CASE_COUNT_INVALID', 'The sum of variant frequencies exceeds the safe integer range.');
  if (analysis.summary?.totalCases !== undefined && analysis.summary.totalCases !== totalCases) {
    fail('PROCESS_ANALYSIS_CASE_COUNT_MISMATCH', 'summary.totalCases does not match the sum of variant frequencies.', {
      expected: totalCases,
      actual: analysis.summary.totalCases
    });
  }

  const runId = analysis.runId;
  if (runId !== undefined && (typeof runId !== 'string' || runId.trim().length === 0 || runId.length > 256)) {
    fail('PROCESS_ANALYSIS_RUN_ID_INVALID', 'runId must be a non-empty string when provided.');
  }
  const observedAt = analysis.observedAt ?? null;
  if (observedAt !== null && (typeof observedAt !== 'string' || !Number.isFinite(Date.parse(observedAt)))) {
    fail('PROCESS_ANALYSIS_OBSERVED_AT_INVALID', 'observedAt must be a valid ISO-compatible timestamp string when provided.');
  }
  const activityLabelPolicy = analysis.activityLabelPolicy;
  if (activityLabelPolicy !== undefined && (typeof activityLabelPolicy !== 'string' || activityLabelPolicy.trim().length === 0 || activityLabelPolicy.length > 256)) {
    fail('PROCESS_ANALYSIS_LABEL_POLICY_INVALID', 'activityLabelPolicy must be a non-empty string when provided.');
  }

  return {
    schema: PROCESS_ANALYSIS_SCHEMA,
    runId: runId ?? null,
    observedAt,
    ...(activityLabelPolicy !== undefined ? { activityLabelPolicy } : {}),
    status: 'complete',
    comparable: true,
    variants,
    summary: {
      totalCases,
      variantCount: variants.length
    }
  };
}

function getNonComparableReasons(analysis) {
  const reasons = [];
  const status = String(analysis.status ?? '').toLowerCase().replaceAll('-', '_');
  if (status === 'incomplete' || analysis.dataQuality?.status === 'incomplete' || analysis.dataQuality?.complete === false) {
    reasons.push('analysis_incomplete');
  }
  if (status === 'invalid' || analysis.dataQuality?.status === 'invalid') reasons.push('analysis_invalid');
  if (status === 'non_comparable') reasons.push('analysis_marked_non_comparable');
  if (analysis.comparable === false) reasons.push('analysis_marked_non_comparable');
  return [...new Set(reasons)];
}

function validatedThreshold(threshold) {
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    fail('PROCESS_SHARE_THRESHOLD_INVALID', 'stableShareThreshold must be a finite number between 0 and 1.');
  }
  return threshold;
}

function variantsById(normalized) {
  const total = normalized.summary.totalCases;
  const map = new Map();
  for (const variant of normalized.variants) {
    map.set(variant.variantId, {
      ...variant,
      proportion: total === 0 ? 0 : variant.frequency / total
    });
  }
  return map;
}

/** Compare variants using both absolute case frequency and share of cases. */
export function compareProcessVariantDrift(previousAnalysis, currentAnalysis, options = {}) {
  const stableShareThreshold = validatedThreshold(options.stableShareThreshold ?? DEFAULT_STABLE_SHARE_THRESHOLD);
  const maxDriftEntries = options.maxDriftEntries ?? MAX_PROCESS_VARIANTS;
  if (!Number.isSafeInteger(maxDriftEntries) || maxDriftEntries < 0) {
    fail('DRIFT_LIMIT_INVALID', 'maxDriftEntries must be a non-negative safe integer.');
  }

  for (const [name, value] of [['previous', previousAnalysis], ['current', currentAnalysis]]) {
    if (!isRecord(value)) fail('PROCESS_ANALYSIS_INVALID', `${name} process analysis must be a JSON object.`);
    const reasons = getNonComparableReasons(value);
    if (reasons.length) {
      return {
        schema: PROCESS_VARIANT_DRIFT_SCHEMA,
        status: 'NON_COMPARABLE',
        comparable: false,
        reasons: reasons.map((reason) => `${name}:${reason}`),
        entries: [],
        summary: { entryCount: 0, newVariants: 0, absentVariants: 0, frequencyChanged: 0, shareShifted: 0 }
      };
    }
  }

  const previous = normalizeProcessAnalysis(previousAnalysis);
  const current = normalizeProcessAnalysis(currentAnalysis);
  // Variant identity is the activity-label sequence, so analyses built with
  // different label policies (or one declared and one undeclared) would report
  // relabeling as drift. Refuse the comparison instead.
  if (previous.activityLabelPolicy !== current.activityLabelPolicy) {
    const declared = previous.activityLabelPolicy !== undefined && current.activityLabelPolicy !== undefined;
    return {
      schema: PROCESS_VARIANT_DRIFT_SCHEMA,
      status: 'NON_COMPARABLE',
      comparable: false,
      reasons: [declared ? 'activity_label_policy_mismatch' : 'activity_label_policy_undeclared'],
      activityLabelPolicies: { previous: previous.activityLabelPolicy ?? null, current: current.activityLabelPolicy ?? null },
      entries: [],
      summary: { entryCount: 0, newVariants: 0, absentVariants: 0, frequencyChanged: 0, shareShifted: 0 }
    };
  }
  const before = variantsById(previous);
  const after = variantsById(current);
  const allIds = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries = [];

  for (const variantId of allIds) {
    const oldVariant = before.get(variantId);
    const newVariant = after.get(variantId);
    const previousFrequency = oldVariant?.frequency ?? 0;
    const currentFrequency = newVariant?.frequency ?? 0;
    const previousProportion = oldVariant?.proportion ?? 0;
    const currentProportion = newVariant?.proportion ?? 0;
    const frequencyDelta = currentFrequency - previousFrequency;
    const proportionDelta = currentProportion - previousProportion;
    const driftTypes = [];

    if (previousFrequency === 0 && currentFrequency > 0) driftTypes.push('NEW_VARIANT');
    else if (previousFrequency > 0 && currentFrequency === 0) driftTypes.push('OBSERVED_VARIANT_ABSENT');
    else {
      if (frequencyDelta !== 0) driftTypes.push('FREQUENCY_CHANGED');
      if (Math.abs(proportionDelta) + 1e-12 >= stableShareThreshold && proportionDelta !== 0) driftTypes.push('SHARE_CHANGED');
    }

    if (!driftTypes.length) continue;
    entries.push({
      variantId,
      activities: [...(newVariant?.activities ?? oldVariant.activities)],
      driftTypes,
      previousFrequency,
      currentFrequency,
      frequencyDelta,
      previousProportion,
      currentProportion,
      proportionDelta
    });
  }

  if (entries.length > maxDriftEntries) {
    fail('DRIFT_LIMIT_EXCEEDED', `Comparison produced ${entries.length} drift entries; limit is ${maxDriftEntries}.`, {
      actual: entries.length,
      limit: maxDriftEntries
    });
  }

  return {
    schema: PROCESS_VARIANT_DRIFT_SCHEMA,
    status: 'COMPARABLE',
    comparable: true,
    previousRunId: previous.runId,
    currentRunId: current.runId,
    stableShareThreshold,
    entries,
    summary: {
      entryCount: entries.length,
      newVariants: entries.filter((entry) => entry.driftTypes.includes('NEW_VARIANT')).length,
      absentVariants: entries.filter((entry) => entry.driftTypes.includes('OBSERVED_VARIANT_ABSENT')).length,
      frequencyChanged: entries.filter((entry) => entry.driftTypes.includes('FREQUENCY_CHANGED')).length,
      shareShifted: entries.filter((entry) => entry.driftTypes.includes('SHARE_CHANGED')).length
    }
  };
}
