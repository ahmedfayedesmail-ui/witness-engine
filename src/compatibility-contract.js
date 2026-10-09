export const COMPATIBILITY_MATRIX_SCHEMA = 'witness-compatibility-matrix.v1';

export const COMPATIBILITY_STATUSES = Object.freeze([
  'measured',
  'measured-existing-ci',
  'contract-measured',
  'boundary-only',
  'planned',
  'unmeasured',
  'unsupported-by-web-scanner',
  'measured-eol',
  'declared'
]);

export const REQUIRED_COMPATIBILITY_TARGETS = Object.freeze([
  'react-runtime',
  'angular-runtime',
  'vue-runtime',
  'nextjs-runtime',
  'node-runtime',
  'nest-runtime',
  'spring-boot-runtime',
  'aspnetcore-runtime',
  'django-runtime',
  'rails-runtime',
  'api-only-runtime',
  'microservices-distributed',
  'event-driven-architecture',
  'sso-oidc',
  'sso-saml',
  'cross-origin-distributed',
  'monorepo-layout',
  'websocket',
  'service-worker-heavy'
]);

const CLAIMABLE = new Set(['measured', 'measured-existing-ci', 'contract-measured']);
const SOURCE_SHA_PATTERN = /^[a-f0-9]{40}$/i;
const EVIDENCE_SHA_PATTERN = /^[a-f0-9]{64}$/i;
const TRACEABLE_RECORD_STATUSES = new Set(['PASS', 'EVIDENCE-REGISTERED']);

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isSha256(value) {
  return typeof value === 'string' && EVIDENCE_SHA_PATTERN.test(value);
}

function isSourceRevision(value) {
  return typeof value === 'string' && SOURCE_SHA_PATTERN.test(value);
}

function isParseableDate(value) {
  return nonEmpty(value) && Number.isFinite(Date.parse(value));
}

function normalizeRepositoryFullName(value) {
  if (!nonEmpty(value)) return null;
  const normalized = value.trim().replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/.test(normalized)) {
    return null;
  }
  return normalized.toLowerCase();
}

function matchesGitHubActionsPath(value, repositoryFullName, suffix) {
  try {
    const parsed = new URL(value);
    const expectedPath = `/${repositoryFullName}/actions/runs/${suffix}`;
    return parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      !parsed.username &&
      !parsed.password &&
      parsed.pathname.toLowerCase() === expectedPath.toLowerCase() &&
      !parsed.search &&
      !parsed.hash;
  } catch {
    return false;
  }
}

function hasTargetIdentity(record) {
  return [
    record.targetCommit,
    record.targetRepoCommit,
    record.targetRuntime,
    record.frameworkVersion,
    record.repoOrigin,
    record.servedUrl
  ].some(nonEmpty);
}

function directEvidenceIssues(record) {
  const issues = [];
  const sourceRevision = record.witnessCommit || record.commit;
  const evidenceDigest = record.evidenceSha256 || record.manifestSha256 || record.artifactSha256 || record.testLogSha256;

  if (!isSourceRevision(sourceRevision)) issues.push('missing-or-invalid-source-revision');
  if (!nonEmpty(record.runId)) issues.push('missing-run-id');
  if (record.measuredAt !== undefined && !isParseableDate(record.measuredAt)) issues.push('invalid-measured-at');
  if (!isSha256(evidenceDigest)) issues.push('missing-or-invalid-evidence-digest');
  if (!nonEmpty(record.scan)) issues.push('missing-scan-identity');
  if (!hasTargetIdentity(record)) issues.push('missing-target-identity');
  if (!isRecord(record.summary)) issues.push('missing-result-summary');

  return issues;
}

function validateCiEvidenceReference(reference, categoryId, expectedRepositoryFullName = null) {
  const issues = [];
  if (!isRecord(reference)) return ['invalid-ci-evidence-reference'];
  if (!['github-actions-job', 'github-actions-artifact'].includes(reference.kind)) {
    issues.push('unsupported-ci-evidence-kind');
  }

  const runId = String(reference.runId ?? '');
  const jobId = String(reference.jobId ?? '');
  const declaredRepository = normalizeRepositoryFullName(reference.repositoryFullName);
  const hasExpectedRepository = nonEmpty(expectedRepositoryFullName);
  const expectedRepository = hasExpectedRepository
    ? normalizeRepositoryFullName(expectedRepositoryFullName)
    : null;

  if (!/^\d+$/.test(runId)) issues.push('invalid-ci-run-id');
  if (!/^\d+$/.test(jobId)) issues.push('invalid-ci-job-id');
  if (!isSourceRevision(reference.sourceCommit)) issues.push('missing-or-invalid-ci-source-commit');
  if (!nonEmpty(reference.jobName)) issues.push('missing-ci-job-name');
  if (!declaredRepository) issues.push('missing-or-invalid-ci-repository-full-name');
  if (!hasExpectedRepository) {
    issues.push('expected-ci-repository-not-supplied');
  } else if (!expectedRepository) {
    issues.push('invalid-expected-ci-repository-full-name');
  } else if (declaredRepository && expectedRepository !== declaredRepository) {
    issues.push('ci-repository-mismatch');
  }

  if (!expectedRepository || !matchesGitHubActionsPath(reference.runUrl, expectedRepository, runId)) {
    issues.push('invalid-ci-run-url');
  }
  if (!expectedRepository || !matchesGitHubActionsPath(reference.jobUrl, expectedRepository, runId + '/job/' + jobId)) {
    issues.push('invalid-ci-job-url');
  }

  if (reference.kind === 'github-actions-artifact') {
    if (String(reference.caseId || '') !== categoryId) issues.push('ci-artifact-case-mismatch');
    if (String(reference.caseStatus || '').toUpperCase() !== 'PASS') issues.push('ci-artifact-case-not-passing');
    if (!/^\d+$/.test(String(reference.artifactId ?? ''))) issues.push('invalid-ci-artifact-id');
    if (!nonEmpty(reference.artifactName)) issues.push('missing-ci-artifact-name');
    if (!isSha256(reference.artifactSha256)) issues.push('missing-or-invalid-ci-artifact-digest');
    if (!expectedRepository ||
        !matchesGitHubActionsPath(reference.artifactUrl, expectedRepository, runId + '/artifacts/' + String(reference.artifactId))) {
      issues.push('invalid-ci-artifact-url');
    }
  } else {
    if (!nonEmpty(reference.stepName)) issues.push('missing-ci-step-name');
    if (!nonEmpty(reference.testSelector)) issues.push('missing-ci-test-selector');
    if (String(reference.proofStatus || '').toLowerCase() !== 'success') issues.push('ci-proof-not-successful');
  }

  return [...new Set(issues)];
}

function inspectRecordProof(recordId, records, expectedEvidence, visiting = new Set(), expectedRepositoryFullName = null) {
  const record = records.get(recordId);
  if (!record) {
    return {traceable: false, proofType: null, issues: ['missing-evidence-record']};
  }

  const issues = [];
  if (!TRACEABLE_RECORD_STATUSES.has(record.status)) issues.push('unsupported-evidence-record-status');
  if (!nonEmpty(record.evidence)) issues.push('missing-evidence-reference');
  else if (expectedEvidence && record.evidence !== expectedEvidence) issues.push('evidence-reference-mismatch');

  if (visiting.has(recordId)) {
    issues.push('cyclic-grouped-evidence');
    return {traceable: false, proofType: null, issues: [...new Set(issues)]};
  }

  if (record.status === 'PASS' && Array.isArray(record.cases)) {
    if (record.cases.length === 0) {
      issues.push('empty-grouped-evidence');
    } else {
      const nextVisiting = new Set(visiting);
      nextVisiting.add(recordId);
      for (const childIdValue of record.cases) {
        const childId = String(childIdValue || '');
        if (!childId) {
          issues.push('invalid-grouped-case-id');
          continue;
        }
        const child = records.get(childId);
        if (!child) {
          issues.push('missing-grouped-case:' + childId);
          continue;
        }
        const childProof = inspectRecordProof(childId, records, child.evidence, nextVisiting, expectedRepositoryFullName);
        if (!childProof.traceable) {
          for (const code of childProof.issues) issues.push('grouped-case:' + childId + ':' + code);
        }
      }
    }
    return {traceable: issues.length === 0, proofType: 'grouped-certificate', issues: [...new Set(issues)]};
  }

  if (record.status === 'PASS') {
    issues.push(...directEvidenceIssues(record));
    return {traceable: issues.length === 0, proofType: 'direct-certificate', issues: [...new Set(issues)]};
  }

  if (record.status === 'EVIDENCE-REGISTERED') {
    const refs = Array.isArray(record.ciEvidence) ? record.ciEvidence : [];
    if (refs.length === 0) {
      issues.push('missing-ci-evidence-reference');
    } else {
      let oneValidRef = false;
      const refIssues = [];
      for (const ref of refs) {
        const currentIssues = validateCiEvidenceReference(ref, recordId, expectedRepositoryFullName);
        if (currentIssues.length === 0) oneValidRef = true;
        else refIssues.push(...currentIssues);
      }
      if (!oneValidRef) issues.push(...refIssues);
    }
    return {traceable: issues.length === 0, proofType: refs.length ? 'ci-evidence' : null, issues: [...new Set(issues)]};
  }

  return {traceable: false, proofType: null, issues: [...new Set(issues)]};
}

export function validateCompatibilityMatrix(matrix, {requireTargets = true, requireEvidenceForMeasured = true} = {}) {
  if (!matrix || typeof matrix !== 'object') throw new TypeError('Compatibility matrix must be an object.');
  if (matrix.schema !== COMPATIBILITY_MATRIX_SCHEMA) {
    throw new Error('Unsupported compatibility matrix schema: ' + String(matrix.schema));
  }
  if (!Array.isArray(matrix.categories)) {
    throw new Error('Compatibility matrix categories must be an array.');
  }

  const seen = new Set();
  for (const category of matrix.categories) {
    if (!category || typeof category !== 'object') {
      throw new Error('Every compatibility category must be an object.');
    }
    const id = String(category.id || '');
    if (!id) throw new Error('Compatibility category id is required.');
    if (seen.has(id)) throw new Error('Duplicate compatibility category: ' + id);
    seen.add(id);

    if (!COMPATIBILITY_STATUSES.includes(category.status)) {
      throw new Error('Unknown compatibility status for ' + id + ': ' + String(category.status));
    }
    if (requireEvidenceForMeasured && CLAIMABLE.has(category.status) && !category.evidence) {
      throw new Error('Claimable compatibility category lacks evidence: ' + id);
    }
    if (category.status === 'planned' && category.evidence) {
      throw new Error('Planned compatibility category cannot carry PASS-like evidence: ' + id);
    }
  }

  if (requireTargets) {
    const missing = REQUIRED_COMPATIBILITY_TARGETS.filter(id => !seen.has(id));
    if (missing.length) {
      throw new Error('Required compatibility targets are missing: ' + missing.join(', '));
    }
  }

  if (!String(matrix.policy || '').toLowerCase().includes('measured')) {
    throw new Error('Compatibility policy must be evidence/measured based.');
  }

  const serialized = JSON.stringify(matrix).toLowerCase();
  if (serialized.includes('universally compatible') || serialized.includes('compatible with everything')) {
    throw new Error('Universal compatibility language is forbidden in the compatibility matrix.');
  }

  return Object.freeze({
    valid: true,
    categoryCount: matrix.categories.length,
    claimableCount: matrix.categories.filter(category => CLAIMABLE.has(category.status)).length,
    plannedCount: matrix.categories.filter(category => category.status === 'planned').length
  });
}

export function getCompatibilityCategory(matrix, id) {
  const category = matrix?.categories?.find(item => item?.id === id);
  if (!category) throw new Error('Compatibility category not found: ' + id);
  return category;
}

export function isEvidenceBackedStatus(status) {
  return CLAIMABLE.has(status);
}

/**
 * Audits whether each claimable matrix category resolves to traceable proof.
 *
 * This is intentionally separate from structural validation: legacy records can
 * remain readable while the returned report makes their missing provenance
 * explicit. Use validateCompatibilityEvidence(..., {requireTraceability:true})
 * at a release gate only after all current records have been reconciled.
 */
export function auditCompatibilityEvidence(matrix, evidenceDocument, {expectedRepositoryFullName = null} = {}) {
  validateCompatibilityMatrix(matrix, {requireTargets: false});
  if (!evidenceDocument || typeof evidenceDocument !== 'object' || !Array.isArray(evidenceDocument.targets)) {
    throw new Error('Compatibility evidence document must contain a targets array.');
  }

  if (expectedRepositoryFullName && !normalizeRepositoryFullName(expectedRepositoryFullName)) {
    throw new Error('Expected CI evidence repository must use the owner/repository format.');
  }

  const targetEvidence = new Map();
  for (const record of evidenceDocument.targets) {
    if (!isRecord(record) || !nonEmpty(record.id)) {
      throw new Error('Every compatibility evidence target must have a non-empty id.');
    }
    const id = String(record.id);
    if (targetEvidence.has(id)) throw new Error('Duplicate compatibility evidence record: ' + id);
    targetEvidence.set(id, record);
  }

  const categories = [];
  for (const category of matrix.categories) {
    if (!CLAIMABLE.has(category.status)) continue;
    const id = String(category.id);
    const proof = inspectRecordProof(id, targetEvidence, category.evidence, new Set(), expectedRepositoryFullName);
    categories.push({
      id,
      matrixStatus: category.status,
      traceable: proof.traceable,
      proofType: proof.proofType,
      issues: proof.issues
    });
  }

  const gaps = categories.filter(item => !item.traceable);
  const proofTypes = {};
  for (const item of categories) {
    if (!item.traceable || !item.proofType) continue;
    proofTypes[item.proofType] = (proofTypes[item.proofType] || 0) + 1;
  }

  return Object.freeze({
    schema: 'witness-compatibility-evidence-audit.v1',
    evidenceVerification: Object.freeze({
      level: 'STRUCTURAL_REFERENCE_CHECK',
      remoteResolution: 'NOT_PERFORMED',
      digestContentVerification: 'NOT_PERFORMED',
      expectedRepositoryFullName: expectedRepositoryFullName
        ? normalizeRepositoryFullName(expectedRepositoryFullName)
        : null
    }),
    status: gaps.length ? 'REVIEW_REQUIRED' : 'COMPLETE',
    valid: gaps.length === 0,
    matrixCategoryCount: matrix.categories.length,
    evidenceRecordCount: targetEvidence.size,
    claimableCategoryCount: categories.length,
    traceableCount: categories.length - gaps.length,
    untraceableCount: gaps.length,
    proofTypes,
    categories,
    gaps: gaps.map(({id, issues}) => ({id, issues}))
  });
}

export function validateCompatibilityEvidence(matrix, evidenceDocument, {requireTraceability = false, expectedRepositoryFullName = null} = {}) {
  if (!evidenceDocument || typeof evidenceDocument !== 'object' || !Array.isArray(evidenceDocument.targets)) {
    throw new Error('Compatibility evidence document must contain a targets array.');
  }
  const targetEvidence = new Map();
  for (const target of evidenceDocument.targets) {
    if (target && target.id) {
      const id = String(target.id);
      if (targetEvidence.has(id)) throw new Error('Duplicate compatibility evidence record: ' + id);
      targetEvidence.set(id, target);
    }
  }

  for (const category of matrix.categories) {
    if (!CLAIMABLE.has(category.status)) continue;
    const record = targetEvidence.get(String(category.id));
    if (!record) {
      throw new Error('Measured compatibility category lacks durable evidence record: ' + category.id);
    }
    if (!record.status || !TRACEABLE_RECORD_STATUSES.has(record.status)) {
      throw new Error('Compatibility evidence record has an unsupported status: ' + category.id);
    }
  }

  const provenance = auditCompatibilityEvidence(matrix, evidenceDocument, {expectedRepositoryFullName});
  if (requireTraceability && !provenance.valid) {
    const missing = provenance.gaps.map(item => item.id + '[' + item.issues.join(',') + ']').join('; ');
    throw new Error('Compatibility evidence traceability is incomplete: ' + missing);
  }

  return Object.freeze({
    valid: true,
    evidenceTargets: targetEvidence.size,
    provenance: {
      status: provenance.status,
      valid: provenance.valid,
      claimableCategoryCount: provenance.claimableCategoryCount,
      traceableCount: provenance.traceableCount,
      untraceableCount: provenance.untraceableCount,
      proofTypes: provenance.proofTypes,
      evidenceVerification: provenance.evidenceVerification,
      gaps: provenance.gaps
    }
  });
}
