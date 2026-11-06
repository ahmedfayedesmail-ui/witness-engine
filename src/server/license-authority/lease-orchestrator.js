import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import {
  LEASE_ELIGIBLE_AUTHORITY_EVENTS
} from './core.js';

export const LEASE_ORCHESTRATION_CONTRACT = 'witness-license-lease-orchestration.v1';

function assertString(value, name, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new LicenseAuthorityError(
      'LEASE_ORCHESTRATION_INPUT_INVALID',
      name + ' must be a non-empty bounded string.'
    );
  }
  return value;
}

function assertMetadata(metadata) {
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new LicenseAuthorityError(
      'LEASE_ORCHESTRATION_METADATA_INVALID',
      'Lease orchestration metadata must be an object.'
    );
  }
  return metadata;
}

export function assertLeaseOrchestrationEvent(event) {
  if (!LEASE_ELIGIBLE_AUTHORITY_EVENTS.includes(event)) {
    throw new LicenseAuthorityError(
      'LEASE_ORCHESTRATION_EVENT_UNSUPPORTED',
      'Authority event "' + String(event) + '" is not eligible for automatic lease issuance.',
      {event, supportedEvents: [...LEASE_ELIGIBLE_AUTHORITY_EVENTS]}
    );
  }
  return event;
}

export function createLeaseOrchestrator({authority} = {}) {
  if (!authority || typeof authority.applyEventAndIssueLease !== 'function') {
    throw new LicenseAuthorityError(
      'LEASE_ORCHESTRATION_AUTHORITY_INVALID',
      'Lease orchestrator requires Authority Core applyEventAndIssueLease().'
    );
  }

  return Object.freeze({
    async apply({licenseId, authorityEvent, operationKey, metadata = {}} = {}) {
      assertString(licenseId, 'licenseId', 256);
      assertString(operationKey, 'operationKey', 512);
      assertLeaseOrchestrationEvent(authorityEvent);
      const safeMetadata = assertMetadata(metadata);

      return authority.applyEventAndIssueLease(licenseId, authorityEvent, {
        operationKey,
        metadata: safeMetadata
      });
    }
  });
}
