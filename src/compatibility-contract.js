export const COMPATIBILITY_MATRIX_SCHEMA = 'witness-compatibility-matrix.v1';
export const COMPATIBILITY_EVIDENCE_SCHEMA = 'witness-compatibility-evidence.v1';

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

export function validateCompatibilityEvidence(matrix, evidenceDocument) {
  if (!evidenceDocument || typeof evidenceDocument !== 'object') {
    throw new Error('Compatibility evidence document must be an object.');
  }
  if (evidenceDocument.schema !== undefined && evidenceDocument.schema !== COMPATIBILITY_EVIDENCE_SCHEMA) {
    throw new Error('Unsupported compatibility evidence schema: ' + String(evidenceDocument.schema));
  }
  if (!Array.isArray(evidenceDocument.targets)) {
    throw new Error('Compatibility evidence document must contain a targets array.');
  }
  const targetEvidence = new Map();
  for (const target of evidenceDocument.targets) {
    if (!target || !target.id) continue;
    const id = String(target.id);
    if (targetEvidence.has(id)) {
      throw new Error('Compatibility evidence contains a duplicate evidence record: ' + id);
    }
    targetEvidence.set(id, target);
  }
  for (const category of matrix.categories) {
    if (!CLAIMABLE.has(category.status)) continue;
    const record = targetEvidence.get(String(category.id));
    if (!record) {
      throw new Error('Measured compatibility category lacks durable evidence record: ' + category.id);
    }
    if (!['PASS','EVIDENCE-REGISTERED'].includes(String(record.status || '').toUpperCase())) {
      throw new Error('Compatibility evidence record is not successful: ' + category.id);
    }
    if (record.evidence && category.evidence && record.evidence !== category.evidence) {
      throw new Error('Compatibility evidence reference mismatch: ' + category.id);
    }
  }
  return Object.freeze({
    valid: true,
    evidenceTargets: targetEvidence.size
  });
}

export function validateCompatibilityInputs(matrix, evidenceDocument) {
  const matrixResult = validateCompatibilityMatrix(matrix);
  const evidenceResult = validateCompatibilityEvidence(matrix, evidenceDocument);
  return Object.freeze({matrix:matrixResult,evidence:evidenceResult});
}
