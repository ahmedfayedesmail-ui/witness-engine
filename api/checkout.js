import { randomBytes } from 'node:crypto';
import { loadLiveBillingConfig } from '../services/billing/live-activation-gate.js';
import { normalizePublicRepository, normalizePublicAddOns, assertCustomerEmail, assertPaidPlan, deriveCustomerId, deriveActivationId, assertAllowedBrowserRequest, buildFixedCheckoutRedirect, checkoutResponseSummary, assertBoundedString } from '../services/billing/public-checkout.js';
import { verifyCheckoutRepositoryChallenge } from '../services/billing/checkout-challenge.js';
import { createLiveBillingRuntime } from '../services/billing/live-runtime.js';
import { extractClientIp, assertWithinPublicRateLimit } from '../services/billing/public-abuse-guard.js';
import { readJsonRequest, requestHeader, sendJson, publicErrorResponse, publicRequestId, setPublicRequestId } from '../services/billing/public-http.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  const requestId = publicRequestId();
  setPublicRequestId(res, requestId);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, {
      ok: false,
      error: 'METHOD_NOT_ALLOWED',
      message: 'This endpoint only accepts secure POST requests.',
      requestId
    });
    return;
  }

  let runtime = null;
  try {
    const live = loadLiveBillingConfig();
    assertAllowedBrowserRequest(req, live.publicSiteUrl);

    const body = await readJsonRequest(req, 16 * 1024);
    const plan = assertPaidPlan(body?.plan);
    const customerEmail = assertCustomerEmail(body?.customerEmail);
    const customerName = body?.customerName == null ? null : assertBoundedString(body.customerName, 'customerName', 320);
    const repoUrl = normalizePublicRepository(body?.repoUrl);
    const addOnIds = normalizePublicAddOns(body?.addOnIds, plan);
    const challengeToken = assertBoundedString(body?.challengeToken, 'challengeToken', 4096);
    const idempotencyKey = assertBoundedString(
      requestHeader(req, 'idempotency-key') || body?.idempotencyKey,
      'idempotencyKey',
      200
    );

    const rateKey = 'checkout:' + extractClientIp(req) + ':' + repoUrl + ':' + customerEmail;
    const rate = assertWithinPublicRateLimit({
      key: rateKey,
      limit: 5,
      windowMs: 10 * 60 * 1000
    });
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(rate.retryAfterMs / 1000)));
      sendJson(res, 429, {
        ok: false,
        error: 'PUBLIC_RATE_LIMITED',
        message: 'There have been too many attempts. Please wait a few minutes and try again.',
        requestId
      });
      return;
    }

    const binding = await verifyCheckoutRepositoryChallenge({
      token: challengeToken,
      secret: live.secretValues.checkoutChallengeSecret
    });

    if (binding.repoUrl !== repoUrl) {
      sendJson(res, 400, {
        ok: false,
        error: 'PUBLIC_CHECKOUT_REPOSITORY_MISMATCH',
        message: 'The repository verification does not match this checkout request. Please restart checkout from the same repository.',
        requestId
      });
      return;
    }

    const customerId = deriveCustomerId({
      secret: live.secretValues.checkoutChallengeSecret,
      customerEmail,
      repoUrl
    });
    const activationId = deriveActivationId({
      secret: live.secretValues.checkoutChallengeSecret,
      idempotencyKey,
      customerEmail,
      repoUrl,
      plan,
      addOnIds
    });

    runtime = await createLiveBillingRuntime();
    const result = await runtime.checkoutService.createPaidCheckout({
      activationId,
      customerId,
      customerEmail,
      customerName,
      plan,
      repoUrl,
      repositoryBinding: binding,
      addOnIds,
      redirectUrl: buildFixedCheckoutRedirect(live.publicSiteUrl),
      receiptButtonText: 'Return to WITNESS Engine'
    });

    const summary = checkoutResponseSummary(result);
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, {ok: true, ...summary, requestId});
  } catch (error) {
    const mapped = publicErrorResponse(error, requestId);
    sendJson(res, mapped.status, mapped.payload);
  } finally {
    try {
      await runtime?.pool?.end?.();
    } catch {
      // Keep the response deterministic even if connection cleanup fails.
    }
  }
}
