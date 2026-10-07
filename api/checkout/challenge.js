import { loadLiveBillingConfig } from '../../services/billing/live-activation-gate.js';
import { issueCheckoutRepositoryChallenge } from '../../services/billing/checkout-challenge.js';
import { assertAllowedBrowserRequest, normalizePublicRepository } from '../../services/billing/public-checkout.js';
import { extractClientIp, assertWithinPublicRateLimit } from '../../services/billing/public-abuse-guard.js';
import { readJsonRequest, sendJson, publicErrorResponse, publicRequestId, setPublicRequestId } from '../../services/billing/public-http.js';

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

  try {
    const live = loadLiveBillingConfig();
    assertAllowedBrowserRequest(req, live.publicSiteUrl);
    const rate = assertWithinPublicRateLimit({
      key: 'challenge:' + extractClientIp(req),
      limit: 10,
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

    const body = await readJsonRequest(req, 8 * 1024);
    const repoUrl = normalizePublicRepository(body?.repoUrl);
    const challenge = issueCheckoutRepositoryChallenge({
      repoUrl,
      secret: live.secretValues.checkoutChallengeSecret
    });

    sendJson(res, 200, {
      ok: true,
      schema: 'witness-checkout-repository-challenge.v1',
      repository: challenge.repoUrl,
      filePath: challenge.filePath,
      fileContent: challenge.fileContent,
      expiresAt: challenge.expiresAt,
      token: challenge.token,
      requestId
    });
  } catch (error) {
    const mapped = publicErrorResponse(error, requestId);
    sendJson(res, mapped.status, mapped.payload);
  }
}
