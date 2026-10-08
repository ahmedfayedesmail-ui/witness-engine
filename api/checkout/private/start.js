import { createPrivateCheckoutRuntime } from '../../../services/billing/private-checkout-runtime.js';
import { issueCheckoutRepositoryChallenge } from '../../../services/billing/checkout-challenge.js';
import { issuePrivateCheckoutState, buildGitHubAppInstallUrl } from '../../../services/billing/github-app-private-repository.js';
import { normalizePublicRepository, assertBoundedString, assertAllowedBrowserRequest } from '../../../services/billing/public-checkout.js';
import { readJsonRequest, publicRequestId, setPublicRequestId } from '../../../services/billing/public-http.js';
import { privateErrorResponse } from '../../../services/billing/private-checkout-http.js';
import { assertWithinPublicRateLimit, extractClientIp } from '../../../services/billing/public-abuse-guard.js';

export const config = {api: {bodyParser: false}};

export default async function handler(req, res) {
  const requestId = publicRequestId();
  setPublicRequestId(res, requestId);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ok:false, error:'METHOD_NOT_ALLOWED', requestId});
  }

  let runtime;
  try {
    runtime = await createPrivateCheckoutRuntime();
    assertAllowedBrowserRequest(req, runtime.config.publicSiteUrl);

    const body = await readJsonRequest(req, 8 * 1024);
    const repoUrl = normalizePublicRepository(body?.repoUrl);
    const customerId = assertBoundedString(body?.customerId, 'customerId', 256);
    const activationId = assertBoundedString(body?.activationId, 'activationId', 128);

    const rate = assertWithinPublicRateLimit({
      key: 'private-start:' + extractClientIp(req) + ':' + repoUrl,
      limit: 5,
      windowMs: 10 * 60 * 1000
    });
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(rate.retryAfterMs / 1000)));
      return res.status(429).json({ok:false, error:'PUBLIC_RATE_LIMITED', requestId});
    }

    const challenge = issueCheckoutRepositoryChallenge({
      repoUrl,
      secret: runtime.config.checkoutChallengeSecret
    });
    const state = issuePrivateCheckoutState({
      repoUrl: challenge.repoUrl,
      customerId,
      activationId,
      secret: runtime.config.github.stateSecret
    });

    await runtime.store.create({
      stateToken: state.state,
      state,
      challengeToken: challenge.token
    });

    const installUrl = buildGitHubAppInstallUrl({
      appSlug: runtime.config.github.appSlug,
      state: state.state
    });

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.status(200).json({
      ok: true,
      schema: 'witness-private-checkout-start.v1',
      status: 'verification-prepared',
      activationId: state.activationId,
      repository: state.repoUrl,
      challenge: {
        filePath: challenge.filePath,
        fileContent: challenge.fileContent,
        expiresAt: challenge.expiresAt
      },
      installUrl,
      expiresAt: state.expiresAt,
      requestId
    });
  } catch (error) {
    const mapped = privateErrorResponse(error, requestId);
    return res.status(mapped.status).json(mapped.payload);
  } finally {
    try { await runtime?.pool?.end?.(); } catch {}
  }
}
