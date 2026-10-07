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

export function createCheckoutService({fulfillmentService, checkoutProvider} = {}) {
  if (!fulfillmentService || typeof fulfillmentService.prepareActivation !== 'function') {
    fail('CHECKOUT_SERVICE_FULFILLMENT_REQUIRED', 'Checkout service requires fulfillmentService.prepareActivation().');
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

      if (prepared.activation.checkout?.status === 'created') {
        return Object.freeze({
          status: 'duplicate',
          activation: prepared.activation,
          checkout: prepared.activation.checkout
        });
      }

      if (typeof fulfillmentService.beginCheckoutCreation !== 'function' ||
          typeof fulfillmentService.recordCheckout !== 'function' ||
          typeof fulfillmentService.failCheckoutCreation !== 'function') {
        fail(
          'CHECKOUT_SERVICE_FULFILLMENT_CONTRACT_INCOMPLETE',
          'Checkout service requires durable checkout-creation claim support.'
        );
      }

      const claim = await fulfillmentService.beginCheckoutCreation({
        activationId: prepared.activation.activationId
      });

      if (claim.status === 'duplicate') {
        return Object.freeze({
          status: 'duplicate',
          activation: claim.activation,
          checkout: claim.checkout
        });
      }

      const checkoutClaimId = claim.activation.checkoutCreation?.claimId;
      if (!checkoutClaimId) {
        fail('CHECKOUT_SERVICE_CLAIM_INVALID', 'Checkout creation claim did not return a claim id.');
      }

      try {
        const checkout = await checkoutProvider.create({
          activation: claim.activation,
          customerEmail,
          customerName,
          redirectUrl,
          receiptButtonText
        });

        if (!checkout || checkout.status !== 'created') {
          fail('CHECKOUT_SERVICE_PROVIDER_RESULT_INVALID', 'Checkout provider did not create a checkout.');
        }

        const recorded = await fulfillmentService.recordCheckout({
          activationId: claim.activation.activationId,
          claimId: checkoutClaimId,
          checkout
        });

        return Object.freeze({
          status: recorded.status === 'duplicate' ? 'duplicate' : 'created',
          activation: recorded.activation,
          checkout: recorded.checkout
        });
      } catch (error) {
        await fulfillmentService.failCheckoutCreation({
          activationId: claim.activation.activationId,
          claimId: checkoutClaimId,
          error: error?.code || error?.message || String(error)
        }).catch(() => {});
        throw error;
      }
    }
  });
}
