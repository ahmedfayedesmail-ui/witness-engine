import { LicenseAuthorityError } from './license-authority.js';

export const REFUND_ENTITLEMENT_POLICY_SCHEMA = 'witness-refund-entitlement-policy.v1';
export const REFUND_DISPOSITIONS = Object.freeze([
  'observe-only',
  'revoke-future-entitlement',
  'reject-ambiguous'
]);
export const REFUND_ENFORCEMENT_MODE = 'online-authority-lease';

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertMinor(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('REFUND_AMOUNT_INVALID', name + ' must be a non-negative integer in minor currency units.');
  }
  return value;
}

function assertStatus(value) {
  if (typeof value !== 'string' || !value.trim()) {
    fail('REFUND_STATUS_INVALID', 'refundStatus is required.');
  }
  return value.trim().toLowerCase();
}

export function classifyRefund({
  refundAmountMinor,
  originalAmountMinor,
  refundStatus,
  final = true
} = {}) {
  const refunded = assertMinor(refundAmountMinor, 'refundAmountMinor');
  const original = assertMinor(originalAmountMinor, 'originalAmountMinor');
  const status = assertStatus(refundStatus);

  if (!final || !['refunded', 'partial_refund'].includes(status)) {
    return Object.freeze({
      schema: REFUND_ENTITLEMENT_POLICY_SCHEMA,
      disposition: 'reject-ambiguous',
      authorityEvent: null,
      enforcementMode: REFUND_ENFORCEMENT_MODE,
      refundStatus: status
    });
  }

  if (original === 0 || refunded === 0 || refunded > original) {
    return Object.freeze({
      schema: REFUND_ENTITLEMENT_POLICY_SCHEMA,
      disposition: 'reject-ambiguous',
      authorityEvent: null,
      enforcementMode: REFUND_ENFORCEMENT_MODE,
      refundStatus: status,
      refundAmountMinor: refunded,
      originalAmountMinor: original
    });
  }

  const full = status === 'refunded' && refunded === original;
  const partial = status === 'partial_refund' && refunded < original;

  if (full) {
    return Object.freeze({
      schema: REFUND_ENTITLEMENT_POLICY_SCHEMA,
      disposition: 'revoke-future-entitlement',
      authorityEvent: 'revoke',
      enforcementMode: REFUND_ENFORCEMENT_MODE,
      refundStatus: status,
      refundAmountMinor: refunded,
      originalAmountMinor: original
    });
  }

  if (partial) {
    return Object.freeze({
      schema: REFUND_ENTITLEMENT_POLICY_SCHEMA,
      disposition: 'observe-only',
      authorityEvent: null,
      enforcementMode: REFUND_ENFORCEMENT_MODE,
      refundStatus: status,
      refundAmountMinor: refunded,
      originalAmountMinor: original
    });
  }

  return Object.freeze({
    schema: REFUND_ENTITLEMENT_POLICY_SCHEMA,
    disposition: 'reject-ambiguous',
    authorityEvent: null,
    enforcementMode: REFUND_ENFORCEMENT_MODE,
    refundStatus: status,
    refundAmountMinor: refunded,
    originalAmountMinor: original
  });
}

export function assertRefundPolicyDecision(decision) {
  if (!decision || decision.schema !== REFUND_ENTITLEMENT_POLICY_SCHEMA) {
    fail('REFUND_POLICY_DECISION_INVALID', 'Refund policy decision must use the canonical WITNESS refund policy schema.');
  }
  if (!REFUND_DISPOSITIONS.includes(decision.disposition)) {
    fail('REFUND_POLICY_DECISION_INVALID', 'Refund policy decision has an unsupported disposition.');
  }
  if (decision.enforcementMode !== REFUND_ENFORCEMENT_MODE) {
    fail('REFUND_POLICY_ENFORCEMENT_INVALID', 'Refund enforcement must use the online Authority/lease boundary.');
  }
  if (decision.disposition === 'revoke-future-entitlement' && decision.authorityEvent !== 'revoke') {
    fail('REFUND_POLICY_DECISION_INVALID', 'Full refund decisions must map to Authority revoke.');
  }
  if (decision.disposition !== 'revoke-future-entitlement' && decision.authorityEvent !== null) {
    fail('REFUND_POLICY_DECISION_INVALID', 'Only a full final refund may mutate Authority.');
  }
  return decision;
}

export function describeRefundEnforcement() {
  return Object.freeze({
    schema: REFUND_ENTITLEMENT_POLICY_SCHEMA,
    enforcementMode: REFUND_ENFORCEMENT_MODE,
    authoritySourceOfTruth: 'current',
    offlineLicenseRole: 'cryptographic-integrity-only',
    offlineRefundRevocation: 'not-inferred',
    historicalEvidenceMutation: 'forbidden'
  });
}
