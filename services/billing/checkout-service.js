import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';

export const CHECKOUT_SERVICE_CONTRACT = 'witness-checkout-service.v1';

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('CHECKOUT_SERVICE_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('CHECKOUT_SERVICE_INPUT_INVALID', name + ' must be an object.');
  }
  return value;
}


function buildRequestFingerprint({activation, customerName, redirectUrl, receiptButtonText}) {
  const payload = JSON.stringify({
    contract: CHECKOUT_SERVICE_CONTRACT,
    activationId: activation.activationId,
    licenseId: activation.licenseId,
    customerId: activation.customerId,
    customerEmail: activation.customerEmail,
    plan: activation.plan,
    repoUrl: activation.repoUrl,
    addOnIds: Array.isArray(activation.addOnIds) ? [...activation.addOnIds].sort() : [],
    checkoutMetadata: activation.checkoutMetadata || {},
    customerName: customerName ?? null,
    redirectUrl: redirectUrl ?? null,
    receiptButtonText: receiptButtonText ?? null
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function createCheckoutService({fulfillmentService, checkoutProvider} = {}) {
  if (!fulfillmentService ||
      typeof fulfillmentService.prepareActivation !== 'function' ||
      typeof fulfillmentService.beginCheckout !== 'function' ||
      typeof fulfillmentService.completeCheckout !== 'function' ||
      typeof fulfillmentService.failCheckout !== 'function') {
    fail(
      'CHECKOUT_SERVICE_FULFILLMENT_REQUIRED',
      'Checkout service requires the prepared activation and durable checkout initiation contract.'
    );
  }
  if (!checkoutProvider || typeof checkoutProvider.create !== 'function') {
    fail('CHECKOUT_SERVICE_PROVIDER_REQUIRED', 'Checkout service requires a checkout provider.');
  }

  return Object.freeze({
    contract: CHECKOUT_SERVICE_CONTRACT,

    async createPaidCheckout({
      activationId,
      customerId,
      customerEmail,
      customerName = null,
      plan,
      repoUrl,
      repositoryBinding,
      addOnIds = [],
      redirectUrl = null,
      receiptButtonText = null
    } = {}) {
      const normalizedPlan = assertString(plan, 'plan', 128);
      if (normalizedPlan === 'free') {
        fail('CHECKOUT_SERVICE_FREE_PLAN_UNSUPPORTED', 'Free plans do not require a paid checkout.');
      }

      const prepared = await fulfillmentService.prepareActivation({
        activationId: assertString(activationId, 'activationId', 128),
        customerId: assertString(customerId, 'customerId', 256),
        customerEmail: assertString(customerEmail, 'customerEmail', 320),
        plan: normalizedPlan,
        repoUrl: assertString(repoUrl, 'repoUrl', 512),
        repositoryBinding: assertObject(repositoryBinding, 'repositoryBinding'),
        addOnIds
      });

      if (!prepared.activation || typeof prepared.activation !== 'object') {
        fail('CHECKOUT_SERVICE_PREPARE_INVALID', 'Fulfillment preparation did not return an activation.');
      }

      const requestFingerprint = buildRequestFingerprint({
        activation: prepared.activation,
        customerName,
        redirectUrl,
        receiptButtonText
      });

      const claim = await fulfillmentService.beginCheckout({
        activationId: prepared.activation.activationId,
        requestFingerprint
      });

      if (claim.status === 'duplicate') {
        return Object.freeze({
          status: 'duplicate-checkout',
          activation: claim.activation,
          checkout: claim.checkout
        });
      }

      let checkout;
      try {
        checkout = await checkoutProvider.create({
          activation: claim.activation,
          customerEmail: claim.activation.customerEmail,
          customerName,
          redirectUrl,
          receiptButtonText
        });

        if (!checkout || checkout.status !== 'created') {
          fail(
            'CHECKOUT_SERVICE_PROVIDER_RESULT_INVALID',
            'Checkout provider did not create a checkout.'
          );
        }
      } catch (error) {
        await fulfillmentService.failCheckout({
          activationId: claim.activation.activationId,
          requestFingerprint,
          error
        }).catch(() => {});
        throw error;
      }

      const completed = await fulfillmentService.completeCheckout({
        activationId: claim.activation.activationId,
        requestFingerprint,
        checkout
      });

      return Object.freeze({
        status: completed.status === 'duplicate' ? 'duplicate-checkout' : 'created',
        activation: completed.activation,
        checkout: completed.checkout
      });
    }
  });
}
