import { createHash } from 'node:crypto';
import { inspectProcessCsvText } from './process-csv-adapter.js';

export const PROCESS_CSV_MAPPING_SCHEMA = 'witness-process-csv-mapping-suggestion.v1';

const ROLE_ALIASES = {
  caseId: [
    ['case id', 55], ['caseid', 55], ['case identifier', 55], ['case key', 52],
    ['process instance id', 55], ['process instance', 45], ['instance id', 48],
    ['order id', 52], ['order number', 50], ['order reference', 52], ['purchase order', 45],
    ['ticket id', 52], ['claim id', 52], ['document id', 45], ['request id', 48],
    ['id de pedido', 55], ['numero de pedido', 52], ['número de pedido', 52], ['pedido id', 52],
    ['id de caso', 52], ['id del caso', 52], ['identificador de caso', 52], ['id proceso', 48], ['id de proceso', 50],
    ['رقم الطلب', 54], ['معرف الطلب', 54], ['معرّف الطلب', 54], ['رقم الحالة', 54], ['معرف الحالة', 54], ['معرّف الحالة', 54],
    ['رقم العملية', 48], ['معرف العملية', 48], ['معرّف العملية', 48], ['رقم التذكرة', 50], ['رقم المعاملة', 48],
    ['case', 36], ['caso', 36], ['pedido', 34], ['expediente', 34], ['ticket', 30]
  ],
  activity: [
    ['activity name', 55], ['activity', 52], ['event name', 52], ['event type', 50], ['activity label', 55],
    ['task name', 50], ['task', 42], ['process step', 50], ['step name', 48], ['step', 35], ['action name', 47], ['action', 34],
    ['actividad', 52], ['nombre de actividad', 55], ['actividad del proceso', 55], ['evento', 45], ['nombre del evento', 52],
    ['tarea', 45], ['paso del proceso', 52], ['paso', 35], ['acción', 44], ['accion', 44],
    ['النشاط', 52], ['اسم النشاط', 55], ['الحدث', 46], ['اسم الحدث', 52], ['الخطوة', 43], ['خطوة العملية', 52], ['الإجراء', 43], ['الاجراء', 43],
    ['status', 20], ['estado', 20], ['الحالة', 18]
  ],
  timestamp: [
    ['event timestamp', 55], ['timestamp', 52], ['event time', 52], ['event date time', 55], ['date time', 45], ['datetime', 48],
    ['event date', 45], ['occurred at', 50], ['created at', 38], ['time stamp', 50], ['fecha y hora', 52], ['fecha del evento', 52],
    ['fecha de evento', 52], ['fecha hora', 50], ['fecha', 25], ['hora del evento', 48], ['hora', 18],
    ['وقت الحدث', 55], ['تاريخ الحدث', 52], ['التاريخ والوقت', 52], ['وقت وتاريخ', 52], ['الطابع الزمني', 55], ['وقت الإنشاء', 44], ['تاريخ الإنشاء', 44],
    ['time', 18], ['date', 22], ['created', 12]
  ],
  eventId: [
    ['event id', 55], ['eventid', 55], ['event identifier', 52], ['id del evento', 55], ['id de evento', 55], ['identificador del evento', 55], ['identificador de evento', 55],
    ['معرف الحدث', 55], ['معرّف الحدث', 55], ['رقم الحدث', 52]
  ],
  sequence: [
    ['source sequence', 55], ['event sequence', 55], ['sequence number', 50], ['sequence', 46], ['event order', 50],
    ['orden del evento', 52], ['secuencia', 48], ['تسلسل الحدث', 52], ['ترتيب الحدث', 52], ['رقم التسلسل', 50]
  ]
};

function normalizeLabel(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('und')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function ratio(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : 0;
}

function isDateLike(value) {
  const text = String(value ?? '').trim();
  if (!text) return false;
  const isoOrCommonDate = /^(?:\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;
  const slashDate = /^\d{1,2}[/-]\d{1,2}[/-]\d{4}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;
  if (!isoOrCommonDate.test(text) && !slashDate.test(text)) return false;
  return Number.isFinite(Date.parse(text));
}

function hasExplicitTimezone(value) {
  const text = String(value ?? '').trim();
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) && isDateLike(text);
}

function profileColumn(header, values, totalRowCount) {
  const nonEmpty = values.filter((value) => String(value ?? '').trim().length > 0);
  const unique = new Set(nonEmpty.map((value) => String(value).trim()));
  const numericCount = nonEmpty.filter((value) => /^[-+]?\d+(?:\.\d+)?$/.test(String(value).trim())).length;
  const integerCount = nonEmpty.filter((value) => /^[-+]?\d+$/.test(String(value).trim())).length;
  const dateLikeCount = nonEmpty.filter(isDateLike).length;
  const timezoneExplicitCount = nonEmpty.filter(hasExplicitTimezone).length;
  const avgLength = nonEmpty.length ? nonEmpty.reduce((sum, value) => sum + String(value).trim().length, 0) / nonEmpty.length : 0;
  return {
    column: header,
    sampledNonEmptyCount: nonEmpty.length,
    sampledEmptyCount: values.length - nonEmpty.length,
    nonEmptyRatio: ratio(nonEmpty.length, values.length),
    uniqueCount: unique.size,
    uniqueRatio: ratio(unique.size, nonEmpty.length),
    repeatedValueRatio: nonEmpty.length ? 1 - ratio(unique.size, nonEmpty.length) : 0,
    numericRatio: ratio(numericCount, nonEmpty.length),
    integerRatio: ratio(integerCount, nonEmpty.length),
    dateLikeRatio: ratio(dateLikeCount, nonEmpty.length),
    explicitTimezoneRatio: ratio(timezoneExplicitCount, nonEmpty.length),
    averageNonEmptyLength: Number(avgLength.toFixed(2)),
    totalRowCount,
    sampleSize: values.length
  };
}

function aliasSignal(header, aliases) {
  const normalized = normalizeLabel(header);
  let best = { score: 0, alias: null, match: 'none' };
  for (const [aliasRaw, weight] of aliases) {
    const alias = normalizeLabel(aliasRaw);
    if (!alias) continue;
    let score = 0;
    let match = 'none';
    if (normalized === alias) {
      score = weight;
      match = 'exact-header-alias';
    } else if (normalized.startsWith(`${alias} `) || normalized.endsWith(` ${alias}`) || normalized.includes(` ${alias} `)) {
      score = Math.max(8, weight - 15);
      match = 'header-contains-alias';
    }
    if (score > best.score) best = { score, alias: aliasRaw, match };
  }
  return best;
}

function clampScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

// A timestamp-shaped column is not necessarily the time at which a business
// activity occurred. These labels commonly describe row creation, ingestion,
// synchronization, update or ETL processing instead. We still suggest the
// column when useful, but never let the label alone authorize automatic import.
const AMBIGUOUS_TEMPORAL_HEADER_PHRASES = [
  'created at', 'created on', 'created date', 'created time', 'created timestamp',
  'creation date', 'creation time', 'creation timestamp',
  'updated at', 'updated on', 'updated date', 'updated time', 'updated timestamp',
  'update date', 'update time', 'update timestamp', 'last updated', 'last modified',
  'modified at', 'modified on', 'modified date', 'modified time', 'modified timestamp',
  'modification date', 'modification time', 'modification timestamp',
  'ingestion date', 'ingestion time', 'ingestion timestamp', 'ingested at',
  'import date', 'import time', 'import timestamp', 'imported at', 'imported on',
  'load date', 'load time', 'load timestamp', 'loaded at', 'loaded on', 'etl timestamp',
  'database timestamp', 'db timestamp', 'system timestamp', 'record timestamp', 'row timestamp',
  'processing time', 'processing timestamp', 'processed at', 'processed on',
  'sync time', 'sync timestamp', 'synchronization timestamp', 'synchronisation timestamp',
  'received at', 'received on', 'received timestamp'
];

function hasAmbiguousTemporalHeader(header) {
  const normalized = ` ${normalizeLabel(header)} `;
  return AMBIGUOUS_TEMPORAL_HEADER_PHRASES.some((phrase) => normalized.includes(` ${phrase} `));
}

function scoreRole(role, columnProfile) {
  const alias = aliasSignal(columnProfile.column, ROLE_ALIASES[role]);
  const signals = [];
  let score = alias.score;
  if (alias.score > 0) signals.push({ code: alias.match, points: alias.score, detail: `Header matched alias: ${alias.alias}` });

  const nonEmpty = columnProfile.nonEmptyRatio;
  const uniqueRatio = columnProfile.uniqueRatio;
  const repeatedRatio = columnProfile.repeatedValueRatio;
  const categories = columnProfile.uniqueCount;

  if (role === 'caseId') {
    const repeatPoints = Math.min(28, repeatedRatio * 42);
    score += repeatPoints;
    if (repeatPoints >= 4) signals.push({ code: 'repeated-identifiers', points: Math.round(repeatPoints), detail: 'Repeated values are consistent with multiple events belonging to one case.' });
    const cardinalityPoints = categories >= 2 && uniqueRatio > 0.005 && uniqueRatio < 0.95 ? 10 : 0;
    score += cardinalityPoints;
    if (cardinalityPoints) signals.push({ code: 'case-like-cardinality', points: cardinalityPoints, detail: 'Observed identifier cardinality is compatible with grouped cases.' });
    const completenessPoints = nonEmpty * 7;
    score += completenessPoints;
    if (completenessPoints >= 3) signals.push({ code: 'nonempty-cells', points: Math.round(completenessPoints), detail: 'Most sampled rows have values.' });
    if (uniqueRatio >= 0.98 && columnProfile.sampledNonEmptyCount >= 5) {
      score -= 24;
      signals.push({ code: 'nearly-unique-values', points: -24, detail: 'Nearly every row has a distinct value; this is more consistent with an event identifier than a case identifier.' });
    }
    if (categories < 2) {
      score -= 22;
      signals.push({ code: 'insufficient-cardinality', points: -22, detail: 'Fewer than two distinct case candidates were observed.' });
    }
  } else if (role === 'activity') {
    let categoryPoints = 0;
    if (categories >= 2 && categories <= 50) categoryPoints = categories <= 12 ? 18 : Math.max(8, 18 - (categories - 12) * 0.25);
    else if (categories > 50) categoryPoints = 4;
    score += categoryPoints;
    if (categoryPoints) signals.push({ code: 'categorical-activity-values', points: Math.round(categoryPoints), detail: `${categories} distinct values in the sample are compatible with an activity or event-type field.` });
    const repetitionPoints = Math.min(12, repeatedRatio * 16);
    score += repetitionPoints;
    if (repetitionPoints >= 2) signals.push({ code: 'repeated-activity-labels', points: Math.round(repetitionPoints), detail: 'Activity labels repeat across observed events.' });
    const textualPoints = (1 - columnProfile.numericRatio) * 8;
    score += textualPoints;
    if (textualPoints >= 4) signals.push({ code: 'mostly-non-numeric', points: Math.round(textualPoints), detail: 'Values are mostly labels rather than numeric measurements.' });
    if (columnProfile.dateLikeRatio >= 0.6) {
      score -= 30;
      signals.push({ code: 'date-like-values', points: -30, detail: 'Values look like dates/times, so this is unlikely to be an activity label.' });
    }
    if (categories < 2) {
      score -= 18;
      signals.push({ code: 'insufficient-activity-variety', points: -18, detail: 'Fewer than two distinct activities were observed.' });
    }
  } else if (role === 'timestamp') {
    const datePoints = columnProfile.dateLikeRatio * 30;
    const zonePoints = columnProfile.explicitTimezoneRatio * 20;
    const completePoints = nonEmpty * 5;
    score += datePoints + zonePoints + completePoints;
    if (datePoints >= 10) signals.push({ code: 'date-time-shaped-values', points: Math.round(datePoints), detail: 'Sample values match supported date/time shapes and can be parsed.' });
    if (zonePoints >= 5) signals.push({ code: 'explicit-timezone', points: Math.round(zonePoints), detail: 'Sample timestamps include explicit timezone markers/offsets.' });
    if (completePoints >= 2) signals.push({ code: 'nonempty-cells', points: Math.round(completePoints), detail: 'Most sampled rows have values.' });
    if (columnProfile.dateLikeRatio < 0.6 && alias.score < 35) {
      score -= 8;
      signals.push({ code: 'weak-temporal-evidence', points: -8, detail: 'The header and values do not strongly establish a timestamp field.' });
    }
  } else if (role === 'eventId') {
    const uniquePoints = uniqueRatio >= 0.98 ? 25 : uniqueRatio >= 0.8 ? 14 : 0;
    score += uniquePoints + nonEmpty * 6;
    if (uniquePoints) signals.push({ code: 'event-identifier-cardinality', points: uniquePoints, detail: 'Values are mostly unique, which is compatible with event identifiers.' });
  } else if (role === 'sequence') {
    const numericPoints = columnProfile.integerRatio * 20;
    const uniquenessPoints = uniqueRatio >= 0.8 ? 15 : 0;
    score += numericPoints + uniquenessPoints;
    if (numericPoints >= 10) signals.push({ code: 'integer-sequence-values', points: Math.round(numericPoints), detail: 'Values are mostly integers, compatible with a source sequence.' });
    if (uniquenessPoints) signals.push({ code: 'sequence-cardinality', points: uniquenessPoints, detail: 'Most sampled sequence values are distinct.' });
  }

  const finalScore = clampScore(score);
  return {
    column: columnProfile.column,
    score: finalScore,
    confidence: finalScore >= 85 ? 'high' : finalScore >= 70 ? 'medium' : finalScore >= 45 ? 'low' : 'weak',
    signals,
    profile: {
      sampledNonEmptyCount: columnProfile.sampledNonEmptyCount,
      sampledEmptyCount: columnProfile.sampledEmptyCount,
      nonEmptyRatio: Number(columnProfile.nonEmptyRatio.toFixed(3)),
      uniqueCount: columnProfile.uniqueCount,
      uniqueRatio: Number(columnProfile.uniqueRatio.toFixed(3)),
      repeatedValueRatio: Number(columnProfile.repeatedValueRatio.toFixed(3)),
      dateLikeRatio: Number(columnProfile.dateLikeRatio.toFixed(3)),
      explicitTimezoneRatio: Number(columnProfile.explicitTimezoneRatio.toFixed(3)),
      integerRatio: Number(columnProfile.integerRatio.toFixed(3))
    }
  };
}

function selectDistinctRequiredRoles(rankings) {
  const roles = ['caseId', 'activity', 'timestamp'];
  const top = Object.fromEntries(roles.map((role) => [role, rankings[role][0] ?? null]));
  if (roles.every((role) => top[role]) && new Set(roles.map((role) => top[role].column)).size === roles.length) {
    return { selected: top, topChoicesDistinct: true };
  }
  const lists = Object.fromEntries(roles.map((role) => [role, rankings[role].slice(0, 8)]));
  let best = null;
  for (const caseId of lists.caseId) {
    for (const activity of lists.activity) {
      if (activity.column === caseId.column) continue;
      for (const timestamp of lists.timestamp) {
        if (timestamp.column === caseId.column || timestamp.column === activity.column) continue;
        const candidate = { caseId, activity, timestamp, totalScore: caseId.score + activity.score + timestamp.score };
        if (!best || candidate.totalScore > best.totalScore) best = candidate;
      }
    }
  }
  return { selected: best ? { caseId: best.caseId, activity: best.activity, timestamp: best.timestamp } : top, topChoicesDistinct: false };
}

function candidateMargin(list, chosen) {
  if (!chosen || !list.length) return -100;
  const bestAlternative = list.find((candidate) => candidate.column !== chosen.column);
  return bestAlternative ? chosen.score - bestAlternative.score : chosen.score;
}

/**
 * Suggest a mapping without training the user in process mining. This is a heuristic
 * assistant only: it must leave ambiguous files in REVIEW_REQUIRED and never turns a
 * plausible header match into a claim about business semantics.
 */
export function suggestProcessCsvMapping(csvText, options = {}) {
  const inspected = inspectProcessCsvText(csvText, {
    delimiter: options.delimiter,
    sampleLimit: options.sampleSize ?? 5000
  });
  const profiles = inspected.headers.map((header, index) => profileColumn(
    header,
    inspected.sampledRows.map((row) => row[index] ?? ''),
    inspected.dataRowCount
  ));
  const roles = ['caseId', 'activity', 'timestamp', 'eventId', 'sequence'];
  const rankings = Object.fromEntries(roles.map((role) => [role,
    profiles.map((profile) => scoreRole(role, profile))
      .sort((left, right) => right.score - left.score || left.column.localeCompare(right.column, 'und'))
  ]));
  const selectedResult = selectDistinctRequiredRoles(rankings);
  const selected = selectedResult.selected;
  const requiredRolesPresent = selected?.caseId && selected?.activity && selected?.timestamp;
  const margins = requiredRolesPresent ? {
    caseId: candidateMargin(rankings.caseId, selected.caseId),
    activity: candidateMargin(rankings.activity, selected.activity),
    timestamp: candidateMargin(rankings.timestamp, selected.timestamp)
  } : { caseId: -100, activity: -100, timestamp: -100 };
  const temporalHeaderAmbiguous = Boolean(requiredRolesPresent && hasAmbiguousTemporalHeader(selected.timestamp.column));
  const incompleteRequiredRoles = requiredRolesPresent ? [
    ['caseId', selected.caseId],
    ['activity', selected.activity],
    ['timestamp', selected.timestamp]
  ].filter(([, candidate]) => candidate.profile.sampledEmptyCount > 0).map(([role, candidate]) => ({
    role,
    column: candidate.column,
    emptyCount: candidate.profile.sampledEmptyCount,
    sampledCount: inspected.sampledRowCount
  })) : [];
  const thresholdFailure = !requiredRolesPresent
    || selected.caseId.score < 85
    || selected.activity.score < 85
    || selected.timestamp.score < 90
    || Object.values(margins).some((margin) => margin < 12)
    || !selectedResult.topChoicesDistinct
    || inspected.sampledRowCount < 10
    || selected.timestamp.profile.explicitTimezoneRatio < 0.95
    || temporalHeaderAmbiguous
    || incompleteRequiredRoles.length > 0;

  const blockers = [];
  if (!requiredRolesPresent) blockers.push({ code: 'REQUIRED_ROLE_NOT_IDENTIFIED', detail: 'WITNESS could not form a distinct case/activity/timestamp mapping.' });
  if (requiredRolesPresent && selected.caseId.score < 85) blockers.push({ code: 'CASE_MAPPING_LOW_CONFIDENCE', detail: 'Case/instance identification needs review.' });
  if (requiredRolesPresent && selected.activity.score < 85) blockers.push({ code: 'ACTIVITY_MAPPING_LOW_CONFIDENCE', detail: 'Activity/event-type identification needs review.' });
  if (requiredRolesPresent && selected.timestamp.score < 90) blockers.push({ code: 'TIMESTAMP_MAPPING_LOW_CONFIDENCE', detail: 'Timestamp identification needs review.' });
  if (Object.values(margins).some((margin) => margin < 12)) blockers.push({ code: 'AMBIGUOUS_FIELD_CANDIDATES', detail: 'One or more roles have a close competing column candidate.' });
  if (!selectedResult.topChoicesDistinct) blockers.push({ code: 'COLUMN_ROLE_COLLISION', detail: 'The top individual guesses overlap; the joint mapping is for review only.' });
  if (inspected.sampledRowCount < 10) blockers.push({ code: 'SMALL_SAMPLE', detail: `At least 10 sampled rows are required for automatic import; found ${inspected.sampledRowCount}.` });
  if (requiredRolesPresent && selected.timestamp.profile.explicitTimezoneRatio < 0.95) blockers.push({ code: 'TIMEZONE_EVIDENCE_INSUFFICIENT', detail: 'At least 95% of sampled timestamp values must carry explicit timezone information for automatic import eligibility.' });
  if (temporalHeaderAmbiguous) blockers.push({
    code: 'TEMPORAL_SEMANTICS_AMBIGUOUS',
    detail: 'The selected column label can describe record creation, update, ingestion, synchronization or processing time rather than when the business activity occurred. Confirm event-time meaning before import.'
  });
  for (const issue of incompleteRequiredRoles) {
    const roleLabel = issue.role === 'caseId' ? 'case identifier' : issue.role === 'activity' ? 'activity' : 'event timestamp';
    blockers.push({
      code: `${issue.role.toUpperCase()}_MISSING_VALUES`,
      detail: `The sampled ${roleLabel} column has ${issue.emptyCount} empty value(s) across ${issue.sampledCount} sampled rows. Automatic import requires complete case, activity, and event-time fields; validate the full file before retrying.`,
      column: issue.column,
      emptyCount: issue.emptyCount,
      sampledCount: issue.sampledCount
    });
  }

  const optionalMapping = {};
  for (const role of ['eventId', 'sequence']) {
    const candidate = rankings[role][0];
    if (candidate && candidate.score >= 80 && candidate.score - (rankings[role].find((item) => item.column !== candidate.column)?.score ?? 0) >= 10
      && ![selected?.caseId?.column, selected?.activity?.column, selected?.timestamp?.column].includes(candidate.column)) {
      optionalMapping[role === 'eventId' ? 'eventIdColumn' : 'sequenceColumn'] = candidate.column;
    }
  }
  const mapping = requiredRolesPresent ? {
    caseIdColumn: selected.caseId.column,
    activityColumn: selected.activity.column,
    timestampColumn: selected.timestamp.column,
    ...optionalMapping
  } : null;
  const sha256 = options.sourceSha256 ?? createHash('sha256').update(csvText, 'utf8').digest('hex');
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256)) throw new TypeError('sourceSha256 must be a 64-character hexadecimal SHA-256 digest.');

  const roleReports = {};
  for (const role of roles) {
    const mappingKey = role === 'caseId' ? 'caseIdColumn'
      : role === 'activity' ? 'activityColumn'
        : role === 'timestamp' ? 'timestampColumn'
          : role === 'eventId' ? 'eventIdColumn' : 'sequenceColumn';
    const chosenColumn = mapping?.[mappingKey];
    const chosen = chosenColumn ? rankings[role].find((candidate) => candidate.column === chosenColumn) : selected?.[role];
    roleReports[role] = {
      selected: chosen ? { column: chosen.column, score: chosen.score, confidence: chosen.confidence, signals: chosen.signals } : null,
      candidates: rankings[role].slice(0, 5).map(({ column, score, confidence, signals }) => ({ column, score, confidence, signals }))
    };
  }
  const source = {
    format: 'csv',
    sha256,
    byteLength: Number.isSafeInteger(options.sourceByteLength) && options.sourceByteLength >= 0 ? options.sourceByteLength : inspected.byteLength,
    rowCount: inspected.dataRowCount,
    sampledRowCount: inspected.sampledRowCount,
    sampleLimit: inspected.sampleLimit,
    delimiter: inspected.delimiter,
    headers: inspected.headers
  };
  const autoMapEligible = !thresholdFailure;
  return {
    schema: PROCESS_CSV_MAPPING_SCHEMA,
    status: autoMapEligible ? 'AUTO_MAP_HIGH_CONFIDENCE' : requiredRolesPresent ? 'REVIEW_REQUIRED' : 'INSUFFICIENT_EVIDENCE',
    autoMapEligible,
    source,
    mapping,
    roleReports,
    confidence: requiredRolesPresent ? {
      minimumRequiredRoleScore: Math.min(selected.caseId.score, selected.activity.score, selected.timestamp.score),
      margins,
      timezoneExplicitRatio: selected.timestamp.profile.explicitTimezoneRatio
    } : null,
    blockers,
    privacy: {
      rawCellValuesIncluded: false,
      rawRowsPersisted: false,
      note: 'Only column headers, aggregate sample profiles, confidence scores and diagnostics are included. Raw cell values are not written into this report.'
    },
    semantics: {
      sourceOfTruth: 'CSV cells and column headers only',
      claimsBusinessMeaning: false,
      note: 'Even a high-confidence mapping is a structural recommendation, not proof that the source columns represent the intended business process. The caller must retain the source provenance and audit actual results.'
    },
    limits: {
      maxInputBytes: 100 * 1024 * 1024,
      maxEventRows: 250_000,
      profilingMethod: 'deterministic bounded sample with header aliases and value-shape statistics',
      timezoneRequirementForAutoMap: 'at least 95% of sampled timestamp values must include an explicit timezone',
      ambiguousTemporalHeaderGate: 'headers indicating row creation/update/ingestion/import/load/processing/synchronization time require review',
      requiredRoleCompletenessGate: 'sampled case/activity/event-time columns must contain no empty values; the full import parser must still validate every row',
      noSemanticModelInference: true
    }
  };
}
