import {
  assertBillingAuthorityMapping,
  assertVerifiedBillingEvent
} from './contracts.js';
import { assertBillingIdempotencyBoundary } from './boundaries.js';
import { recordBillingEvent } from './idempotency-store.js';

export function createBillingAdapter({
  idempotencyStore,
  verifyProviderSignature,
  trustedProviders,
  authority,
  applyAuthorityEvent = null
} = {}) {
  assertBillingIdempotencyBoundary(idempotencyStore);
  if (!Array.isArray(trustedProviders) || trustedProviders.length < 1) {
    throw new Error('Billing adapter requires an explicit trustedProviders registry.');
  }
  if (!authority || typeof authority.applyEvent !== 'function') {
    throw new Error('Billing adapter requires an Authority instance.');
  }

  return Object.freeze({
    async accept(envelope) {
      const verified = assertVerifiedBillingEvent(envelope, {
        verifySignature: verifyProviderSignature,
        trustedProviders
      });
      const mapping = assertBillingAuthorityMapping(verified.event);
      if (!mapping.licenseId) {
        throw new Error('Billing event data.licenseId is required before Authority mutation.');
      }

      const eventWithHash = {
        ...verified.event,
        eventHash: verified.eventHash
      };

      if (!mapping.authorityEvent) {
        if (mapping.refundDecision?.disposition === 'reject-ambiguous') {
          throw new Error('Billing refund is ambiguous and cannot mutate or finalize entitlement state.');
        }

        const recorded = await recordBillingEvent(idempotencyStore, eventWithHash, {
          status: 'processed',
          result: {
            authorityState: null,
            authorityEvent: null,
            licenseId: mapping.licenseId,
            observedOnly: true,
            refundDecision: mapping.refundDecision || null
          }
        });
        return Object.freeze({
          status: recorded.action === 'duplicate' ? 'duplicate' : 'processed',
          eventHash: verified.eventHash,
          authorityEvent: null,
          licenseId: mapping.licenseId,
          authorityState: null,
          observedOnly: true,
          refundDecision: mapping.refundDecision || null
        });
      }
      const recorded = await recordBillingEvent(idempotencyStore, eventWithHash, {status: 'processing'});
      if (recorded.action === 'duplicate') {
        return Object.freeze({
          status: 'duplicate',
          eventHash: verified.eventHash,
          authorityEvent: mapping.authorityEvent,
          licenseId: mapping.licenseId
        });
      }

      try {
        const metadata = {
          billingProvider: verified.event.provider,
          billingEventId: verified.event.eventId,
          billingEventHash: verified.eventHash,
          idempotencyKey: verified.event.idempotencyKey
        };
        const updated = typeof applyAuthorityEvent === 'function'
          ? await applyAuthorityEvent(mapping.licenseId, mapping.authorityEvent, {metadata})
          : await authority.applyEvent(mapping.licenseId, mapping.authorityEvent, {metadata});
        const authorityState = updated.state || updated.authorityState;
        if (typeof authorityState !== 'string' || !authorityState) {
          throw new Error('Billing Authority handler must return state or authorityState.');
        }
        const billingResult = {
          authorityState,
          authorityEvent: mapping.authorityEvent,
          licenseId: mapping.licenseId,
          ...(updated.lease ? {lease: updated.lease} : {})
        };
        await idempotencyStore.put({
          ...(recorded.record || {}),
          status: 'processed',
          result: billingResult,
          updatedAt: new Date().toISOString()
        });
        return Object.freeze({
          status: 'processed',
          eventHash: verified.eventHash,
          authorityEvent: mapping.authorityEvent,
          licenseId: mapping.licenseId,
          authorityState,
          ...(updated.lease ? {lease: updated.lease} : {})
        });
      } catch (error) {
        await idempotencyStore.put({
          ...(recorded.record || {}),
          status: 'failed',
          result: {code: error?.code || 'AUTHORITY_EVENT_FAILED'},
          updatedAt: new Date().toISOString()
        });
        throw error;
      }
    }
  });
}
