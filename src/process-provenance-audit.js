import { createHash } from 'node:crypto';
import { analyzeProcessEventLog } from './process-mining.js';
import { buildProcessEventLogFromRun, ProcessRunAdapterError } from './process-log-from-run.js';

export const PROCESS_PROVENANCE_AUDIT_SCHEMA = 'witness-process-provenance-audit.v1';
export const MAX_PROVENANCE_DIFFS = 100;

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

function fingerprint(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

function differences(expected, actual, path = '$', output = []) {
  if (output.length >= MAX_PROVENANCE_DIFFS) return output;
  if (Object.is(expected, actual)) return output;
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      output.push({ path, code: 'TYPE_MISMATCH' });
      return output;
    }
    if (expected.length !== actual.length) output.push({ path: `${path}.length`, code: 'LENGTH_MISMATCH' });
    const count = Math.min(expected.length, actual.length);
    for (let index = 0; index < count && output.length < MAX_PROVENANCE_DIFFS; index += 1) {
      differences(expected[index], actual[index], `${path}[${index}]`, output);
    }
    return output;
  }
  if (isRecord(expected) || isRecord(actual)) {
    if (!isRecord(expected) || !isRecord(actual)) {
      output.push({ path, code: 'TYPE_MISMATCH' });
      return output;
    }
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
    for (const key of keys) {
      if (output.length >= MAX_PROVENANCE_DIFFS) break;
      if (!Object.hasOwn(expected, key)) output.push({ path: `${path}.${key}`, code: 'UNEXPECTED_FIELD' });
      else if (!Object.hasOwn(actual, key)) output.push({ path: `${path}.${key}`, code: 'MISSING_FIELD' });
      else differences(expected[key], actual[key], `${path}.${key}`, output);
    }
    return output;
  }
  output.push({ path, code: 'VALUE_MISMATCH' });
  return output;
}

function sourceSequenceAudit(runResult) {
  const sequencesByPersona = new Map();
  const issues = [];
  let transitionsSeen = 0;
  let sequencesPresent = 0;
  for (let pageIndex = 0; pageIndex < runResult.pages.length; pageIndex += 1) {
    const page = runResult.pages[pageIndex];
    if (!isRecord(page) || !Array.isArray(page.transitions)) continue;
    for (let transitionIndex = 0; transitionIndex < page.transitions.length; transitionIndex += 1) {
      const transition = page.transitions[transitionIndex];
      if (!isRecord(transition)) continue;
      transitionsSeen += 1;
      const persona = transition.persona ?? page.persona;
      if (!Object.hasOwn(transition, 'observedSequence')) continue;
      sequencesPresent += 1;
      const source = { pageIndex, transitionIndex, persona: typeof persona === 'string' ? persona : null };
      if (typeof persona !== 'string' || !persona.trim() || !Number.isSafeInteger(transition.observedSequence) || transition.observedSequence < 0) {
        issues.push({ code: 'OBSERVED_SEQUENCE_INVALID', ...source });
        continue;
      }
      let seen = sequencesByPersona.get(persona);
      if (!seen) {
        seen = { byValue: new Map(), lastValue: null, lastSource: null };
        sequencesByPersona.set(persona, seen);
      }
      const previous = seen.byValue.get(transition.observedSequence);
      if (previous) {
        issues.push({ code: 'OBSERVED_SEQUENCE_DUPLICATE', ...source, duplicateOf: previous });
      }
      if (seen.lastValue !== null && transition.observedSequence <= seen.lastValue) {
        issues.push({ code: 'OBSERVED_SEQUENCE_NON_MONOTONIC', ...source, previous: seen.lastSource });
      }
      if (!previous) seen.byValue.set(transition.observedSequence, { pageIndex, transitionIndex });
      if (seen.lastValue === null || transition.observedSequence > seen.lastValue) {
        seen.lastValue = transition.observedSequence;
        seen.lastSource = { pageIndex, transitionIndex };
      }
    }
  }
  return { transitionsSeen, sequencesPresent, issueCount: issues.length, issues: issues.slice(0, MAX_PROVENANCE_DIFFS) };
}

/**
 * Verify that a persisted event log is an exact deterministic derivative of a
 * saved witness-scan.v5 result. This verifies derivation consistency, not the
 * authenticity of the original run, its publisher, or the target application.
 */
export function auditProcessRunEventLog({ runResult, eventLog, includeActionText = false } = {}) {
  let expected;
  try {
    expected = buildProcessEventLogFromRun(runResult, { includeActionText });
  } catch (error) {
    if (!(error instanceof ProcessRunAdapterError)) throw error;
    return {
      schema: PROCESS_PROVENANCE_AUDIT_SCHEMA,
      integrityStatus: 'INVALID_SOURCE',
      eligibleForBaseline: false,
      sourceFingerprint: isRecord(runResult) ? fingerprint(runResult) : null,
      suppliedEventLogFingerprint: isRecord(eventLog) ? fingerprint(eventLog) : null,
      expectedEventLogFingerprint: null,
      expectedEventCount: null,
      suppliedEventCount: Array.isArray(eventLog?.events) ? eventLog.events.length : null,
      differences: [],
      sourceSequenceAudit: null,
      processAnalysis: null,
      semantics: {
        sourceScope: 'unknown',
        businessProcessConformanceEligible: false,
        note: 'Invalid or unsupported WITNESS source data cannot be used as process evidence.'
      },
      error: { code: error.code, message: error.message }
    };
  }

  const suppliedIsRecord = isRecord(eventLog);
  const diffs = suppliedIsRecord ? differences(expected, eventLog) : [{ path: '$', code: 'TYPE_MISMATCH' }];
  const consistent = diffs.length === 0;
  const sequenceAudit = sourceSequenceAudit(runResult);
  let analysis = null;
  try {
    analysis = analyzeProcessEventLog(expected);
  } catch {
    // Exact source derivation can be consistent even if the derived log is not analyzable.
    analysis = null;
  }
  const extractionComplete = expected.extraction.status === 'complete';
  const eligibleForBaseline = consistent
    && extractionComplete
    && expected.events.length > 0
    && sequenceAudit.issueCount === 0
    && analysis?.comparable === true;
  const scope = expected.source.semanticScope;

  return {
    schema: PROCESS_PROVENANCE_AUDIT_SCHEMA,
    integrityStatus: consistent ? 'CONSISTENT' : 'MISMATCH',
    eligibleForBaseline,
    sourceFingerprint: fingerprint(runResult),
    suppliedEventLogFingerprint: suppliedIsRecord ? fingerprint(eventLog) : null,
    expectedEventLogFingerprint: fingerprint(expected),
    expectedEventCount: expected.events.length,
    suppliedEventCount: Array.isArray(eventLog?.events) ? eventLog.events.length : null,
    differences: diffs,
    differencesTruncated: diffs.length === MAX_PROVENANCE_DIFFS,
    sourceSequenceAudit: sequenceAudit,
    extraction: {
      status: expected.extraction.status,
      timestampIssues: expected.extraction.timestampIssues,
      warningCount: expected.extraction.warnings.length
    },
    processAnalysis: analysis ? {
      status: analysis.status,
      comparable: analysis.comparable,
      qualityIssueCodes: analysis.dataQuality?.issueCodes ?? [],
      eventCount: analysis.summary?.totalEvents ?? null,
      caseCount: analysis.summary?.totalCases ?? null
    } : { status: 'UNAVAILABLE', comparable: false, qualityIssueCodes: [] },
    semantics: {
      sourceScope: scope,
      businessProcessConformanceEligible: false,
      note: 'This adapter accepts WITNESS scan results only. Its trace represents WITNESS exploration order for a run/persona, not a reconstructed ERP/customer business-case history. Do not present it as proof of business-process conformance without an explicit business-case correlation mapping.'
    },
    limitations: [
      'The audit verifies exact deterministic derivation from the supplied files; it does not authenticate who produced the run or whether the target application observations are truthful.',
      'SHA-256 fingerprints support artifact identity checks but do not constitute a digital signature.',
      ...(consistent && !eligibleForBaseline ? ['The source/event log is consistent but incomplete, ambiguous, or otherwise not comparable; it must not seed or extend a process baseline.'] : []),
      ...(scope === 'witness-exploration-session' ? ['Business-process conformance claims are not supported by this run adapter alone.'] : [])
    ]
  };
}
