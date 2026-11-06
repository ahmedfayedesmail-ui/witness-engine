import { suggestProcessCsvMapping } from './process-csv-mapping.js';

export const PROCESS_CSV_MAPPING_BENCHMARK_SCHEMA = 'witness-process-csv-mapping-benchmark.v1';

/** Evaluate labelled fixtures without persisting raw CSV contents or cell values. */
export function evaluateProcessCsvMappingBenchmark(fixtures, { mapper = suggestProcessCsvMapping } = {}) {
  if (!Array.isArray(fixtures) || fixtures.length === 0) throw new TypeError('Benchmark fixtures must be a non-empty array.');
  const ids = new Set();
  const results = fixtures.map((fixture) => {
    if (!fixture || typeof fixture.id !== 'string' || !fixture.id.trim()) throw new TypeError('Every benchmark fixture requires an id.');
    if (ids.has(fixture.id)) throw new Error(`Duplicate benchmark fixture id: ${fixture.id}`);
    ids.add(fixture.id);
    if (typeof fixture.csvText !== 'string' || typeof fixture.expectedAutoMap !== 'boolean') {
      throw new TypeError(`Benchmark fixture ${fixture.id} requires csvText and expectedAutoMap.`);
    }
    const report = mapper(fixture.csvText);
    const actuallyAutoMapped = report.autoMapEligible === true && report.status === 'AUTO_MAP_HIGH_CONFIDENCE';
    const mappingExact = fixture.expectedMapping
      ? Object.entries(fixture.expectedMapping).every(([key, value]) => report.mapping?.[key] === value)
        && Object.keys(report.mapping ?? {}).length === Object.keys(fixture.expectedMapping).length
      : null;
    return {
      id: fixture.id,
      category: fixture.category ?? 'unspecified',
      expectedAutoMap: fixture.expectedAutoMap,
      actualAutoMap: actuallyAutoMapped,
      status: report.status,
      mappingExact,
      mapping: report.mapping ? { ...report.mapping } : null,
      blockerCodes: report.blockers.map((blocker) => blocker.code),
      expectedOutcomeMet: actuallyAutoMapped === fixture.expectedAutoMap,
      exactMappingMet: fixture.expectedMapping ? mappingExact === true : null,
      rationale: fixture.rationale ?? null
    };
  });

  const positives = results.filter((result) => result.expectedAutoMap);
  const negatives = results.filter((result) => !result.expectedAutoMap);
  const falseAutomaticAcceptances = negatives.filter((result) => result.actualAutoMap);
  const falseReviews = positives.filter((result) => !result.actualAutoMap);
  const incorrectMappings = positives.filter((result) => result.actualAutoMap && result.mappingExact === false);
  const safeTruePositives = positives.filter((result) => result.actualAutoMap && result.mappingExact !== false).length;
  const autoMapPrecision = results.filter((result) => result.actualAutoMap).length > 0
    ? safeTruePositives / results.filter((result) => result.actualAutoMap).length
    : null;
  const autoMapRecall = positives.length > 0 ? safeTruePositives / positives.length : null;
  const safetyGates = {
    zeroFalseAutomaticAcceptances: falseAutomaticAcceptances.length === 0,
    zeroIncorrectMappingsAmongAcceptedPositives: incorrectMappings.length === 0,
    allUnsafeFixturesRoutedToReview: falseAutomaticAcceptances.length === 0,
    benchmarkIsSyntheticOnly: true
  };

  return {
    schema: PROCESS_CSV_MAPPING_BENCHMARK_SCHEMA,
    generatedBy: 'WITNESS deterministic CSV mapping benchmark harness',
    scope: 'synthetic-labelled-fixtures-only; not a production or external-system validation corpus',
    fixtureCount: results.length,
    positiveFixtureCount: positives.length,
    negativeFixtureCount: negatives.length,
    metrics: {
      safePositiveAutoMapRate: Number((autoMapRecall ?? 0).toFixed(4)),
      autoMapPrecisionOnLabelledCorpus: autoMapPrecision === null ? null : Number(autoMapPrecision.toFixed(4)),
      falseAutomaticAcceptanceCount: falseAutomaticAcceptances.length,
      falseReviewCount: falseReviews.length,
      incorrectAcceptedMappingCount: incorrectMappings.length,
      rejectedUnsafeFixtureCount: negatives.length - falseAutomaticAcceptances.length,
      unsafeFixtureReviewRate: negatives.length ? Number(((negatives.length - falseAutomaticAcceptances.length) / negatives.length).toFixed(4)) : null
    },
    safetyGates,
    gatePassed: Object.entries(safetyGates).filter(([key]) => key !== 'benchmarkIsSyntheticOnly').every(([, value]) => value === true),
    results,
    limitations: [
      'Fixtures are synthetic and deliberately finite; they do not establish real-world false-positive probability.',
      'Header semantics are only a clue. An ambiguous timestamp label routes the file for review; it is not silently reinterpreted.',
      'Production promotion still requires an independently reviewed, held-out corpus from authorized representative source systems.'
    ]
  };
}
