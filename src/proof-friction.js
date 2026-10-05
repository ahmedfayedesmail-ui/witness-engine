import crypto from 'node:crypto';

export const PROOF_FRICTION_SCHEMA = 'witness-proof-friction.v1';

const SOURCES = new Set(['WITNESS','CUSTOMER','TARGET','ENVIRONMENT']);
const CLASSIFICATIONS = new Set([
  'EXPECTED_PREREQUISITE',
  'WITNESS_DEFECT',
  'CAPABILITY_GAP',
  'UNSUPPORTED',
  'ENVIRONMENT_INTERRUPTION'
]);
const EFFORT_STATUSES = new Set(['BOUNDED','EXCESSIVE','BLOCKED','NOT_MEASURED']);
const RESOLUTION_CLASSES = new Set([
  'NONE',
  'WITNESS_FIXED',
  'WITNESS_WORKAROUND',
  'CUSTOMER_ACTION',
  'TARGET_ACTION',
  'ENVIRONMENT_RECOVERY',
  'UNRESOLVED'
]);

function assertString(value,name,{max=512,optional=false}={}) {
  if (optional && value == null) return;
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(name + ' must be a non-empty bounded string.');
  }
}

function assertInteger(value,name,{optional=false,max=86400}={}) {
  if (optional && value == null) return;
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(name + ' must be a bounded non-negative integer.');
  }
}

function assertObject(value,name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(name + ' must be an object.');
  }
}

function assertArray(value,name) {
  if (!Array.isArray(value)) throw new Error(name + ' must be an array.');
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k,canonical(value[k])]));
  }
  return value;
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function validateEvent(event,index) {
  assertObject(event,'friction event');
  assertString(event.id,'frictionEvents['+index+'].id',{max:128});
  assertString(event.source,'frictionEvents['+index+'].source',{max:64});
  assertString(event.classification,'frictionEvents['+index+'].classification',{max:64});
  assertString(event.summary,'frictionEvents['+index+'].summary',{max:1024});
  if (!SOURCES.has(event.source)) throw new Error('frictionEvents['+index+'].source is unsupported.');
  if (!CLASSIFICATIONS.has(event.classification)) throw new Error('frictionEvents['+index+'].classification is unsupported.');
  if (event.retryCount != null) assertInteger(event.retryCount,'frictionEvents['+index+'].retryCount',{max:100});
  if (event.resolutionClass != null) {
    assertString(event.resolutionClass,'frictionEvents['+index+'].resolutionClass',{max:64});
    if (!RESOLUTION_CLASSES.has(event.resolutionClass)) throw new Error('frictionEvents['+index+'].resolutionClass is unsupported.');
  }
  if (event.witnessRunId != null) assertString(event.witnessRunId,'frictionEvents['+index+'].witnessRunId',{max:128});
  if (event.workaroundOwner != null) assertString(event.workaroundOwner,'frictionEvents['+index+'].workaroundOwner',{max:64});
  if (event.workaroundApplied != null && typeof event.workaroundApplied !== 'boolean') {
    throw new Error('frictionEvents['+index+'].workaroundApplied must be boolean.');
  }
}

function deriveCommercialReadiness({effortStatus,customerChangesRequired}) {
  if (effortStatus === 'NOT_MEASURED') return 'NOT_MEASURED';
  if (effortStatus === 'BLOCKED') return 'BLOCKED_FRICTION';
  if (effortStatus === 'EXCESSIVE' || customerChangesRequired) return 'REVIEW_FRICTION';
  return 'CLEAR';
}

export function buildProofFriction({
  engagement,
  frictionEvents = [],
  customerChangesRequired = false,
  customerChangeNotes = null,
  witnessSetupElapsedSeconds = null,
  effortStatus = 'NOT_MEASURED',
  notes = null
} = {}) {
  assertObject(engagement,'engagement');
  assertString(engagement.engagementId,'engagement.engagementId',{max:128});
  assertString(engagement.applicationId,'engagement.applicationId',{max:128});
  assertString(engagement.applicationFingerprint,'engagement.applicationFingerprint',{max:128});
  assertArray(frictionEvents,'frictionEvents');
  if (typeof customerChangesRequired !== 'boolean') throw new Error('customerChangesRequired must be boolean.');
  assertString(customerChangeNotes,'customerChangeNotes',{max:2048,optional:true});
  assertInteger(witnessSetupElapsedSeconds,'witnessSetupElapsedSeconds',{optional:true,max:86400});
  assertString(effortStatus,'effortStatus',{max:64});
  if (!EFFORT_STATUSES.has(effortStatus)) throw new Error('effortStatus is unsupported.');
  assertString(notes,'notes',{max:2048,optional:true});
  frictionEvents.forEach(validateEvent);

  if (customerChangesRequired && !customerChangeNotes) {
    throw new Error('customerChangeNotes is required when customerChangesRequired is true.');
  }
  if (effortStatus === 'EXCESSIVE' && frictionEvents.length === 0) {
    throw new Error('EXCESSIVE effort requires at least one friction event.');
  }
  if (effortStatus === 'BLOCKED' && frictionEvents.length === 0) {
    throw new Error('BLOCKED effort requires at least one friction event.');
  }

  const counts = Object.fromEntries([...CLASSIFICATIONS].map(key => [
    key, frictionEvents.filter(event => event.classification === key).length
  ]));
  const sourceCounts = Object.fromEntries([...SOURCES].map(key => [
    key, frictionEvents.filter(event => event.source === key).length
  ]));

  const artifact = {
    schema: PROOF_FRICTION_SCHEMA,
    version: 1,
    engagementId: engagement.engagementId,
    applicationId: engagement.applicationId,
    applicationFingerprint: engagement.applicationFingerprint,
    frictionEvents: frictionEvents.map(event => ({
      id: event.id,
      source: event.source,
      classification: event.classification,
      summary: event.summary,
      witnessRunId: event.witnessRunId ?? null,
      retryCount: event.retryCount ?? 0,
      workaroundApplied: event.workaroundApplied === true,
      workaroundOwner: event.workaroundOwner ?? null,
      resolutionClass: event.resolutionClass ?? 'NONE'
    })),
    counts: {byClassification: counts,bySource: sourceCounts},
    customerChangesRequired,
    customerChangeNotes,
    witnessSetupElapsedSeconds,
    effortStatus,
    commercialReadiness: deriveCommercialReadiness({effortStatus,customerChangesRequired}),
    notes
  };

  return {...artifact,fingerprint:fingerprint(artifact)};
}

export function verifyProofFriction(artifact) {
  if (!artifact || artifact.schema !== PROOF_FRICTION_SCHEMA || artifact.version !== 1 || !artifact.fingerprint) {
    return false;
  }
  if (typeof artifact.engagementId !== 'string' || typeof artifact.applicationId !== 'string' ||
      typeof artifact.applicationFingerprint !== 'string') return false;
  try {
    return fingerprint({...artifact,fingerprint:undefined}) === artifact.fingerprint;
  } catch {
    return false;
  }
}

export function summarizeProofFriction(artifact) {
  if (!verifyProofFriction(artifact)) throw new Error('proof friction must be a valid witness-proof-friction.v1 artifact.');
  return {
    schema: PROOF_FRICTION_SCHEMA,
    effortStatus: artifact.effortStatus,
    commercialReadiness: artifact.commercialReadiness,
    customerChangesRequired: artifact.customerChangesRequired,
    witnessSetupElapsedSeconds: artifact.witnessSetupElapsedSeconds,
    frictionEventCount: artifact.frictionEvents.length,
    byClassification: {...artifact.counts.byClassification},
    bySource: {...artifact.counts.bySource},
    fingerprint: artifact.fingerprint
  };
}
