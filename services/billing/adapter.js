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
  authority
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
        const updated = await authority.applyEvent(mapping.licenseId, mapping.authorityEvent, {
          metadata: {
            billingProvider: verified.event.provider,
            billingEventId: verified.event.eventId,
            billingEventHash: verified.eventHash,
            idempotencyKey: verified.event.idempotencyKey
          }
        });
        await idempotencyStore.put({
          ...(recorded.record || {}),
          status: 'processed',
          result: {authorityState: updated.state, authorityEvent: mapping.authorityEvent, licenseId: mapping.licenseId},
          updatedAt: new Date().toISOString()
        });
        return Object.freeze({
          status: 'processed',
          eventHash: verified.eventHash,
          authorityEvent: mapping.authorityEvent,
          licenseId: mapping.licenseId,
          authorityState: updated.state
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
