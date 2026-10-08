import { createPrivateCheckoutRuntime } from '../../../services/billing/private-checkout-runtime.js';
import { verifyPrivateRepositoryChallenge, inspectPrivateCheckoutState } from '../../../services/billing/github-app-private-repository.js';
import { queryParam, privateRateLimit, privateErrorResponse } from '../../../services/billing/private-checkout-http.js';
import { publicRequestId, setPublicRequestId } from '../../../services/billing/public-http.js';

export default async function handler(req, res) {
  const requestId = publicRequestId();
  setPublicRequestId(res, requestId);
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ok:false, error:'METHOD_NOT_ALLOWED', requestId});
  }

  let runtime;
  try {
    runtime = await createPrivateCheckoutRuntime();
    privateRateLimit(req, 'callback', 20);

    const stateToken = queryParam(req, 'state', 4096);
    const oauthCode = queryParam(req, 'code', 4096);
    const oauthError = queryParam(req, 'error', 256);
    if (!stateToken) return res.status(400).json({ok:false, error:'PRIVATE_CHECKOUT_QUERY_INVALID', message:'state is required.', requestId});
    if (oauthError) return res.status(400).json({ok:false, error:'GITHUB_APP_USER_AUTH_FAILED', message:'GitHub authorization was declined or could not be completed.', requestId});
    if (!oauthCode) return res.status(400).json({ok:false, error:'PRIVATE_CHECKOUT_QUERY_INVALID', message:'code is required.', requestId});

    const state = inspectPrivateCheckoutState(stateToken, {
      secret: runtime.config.github.stateSecret
    });
    const transaction = await runtime.store.getByStateToken(stateToken);
    if (!transaction) return res.status(400).json({ok:false, error:'PRIVATE_CHECKOUT_STATE_NOT_FOUND', message:'Private checkout authorization is no longer available.', requestId});
    if (transaction.status === 'consumed' && transaction.proof) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        ok: true,
        schema: 'witness-private-repository-verification.v1',
        status: 'verified',
        activationId: transaction.activationId,
        repositoryBinding: transaction.proof,
        requestId
      });
    }
    if (transaction.status === 'consumed') {
      return res.status(409).json({ok:false, error:'GITHUB_APP_STATE_REPLAYED', message:'This private checkout authorization has already been used.', requestId});
    }
    if (!transaction.installationId) {
      return res.status(400).json({ok:false, error:'PRIVATE_CHECKOUT_INSTALLATION_REQUIRED', message:'GitHub installation was not completed for this checkout transaction.', requestId});
    }

    const proof = await verifyPrivateRepositoryChallenge({
      token: transaction.challengeToken,
      challengeSecret: runtime.config.checkoutChallengeSecret,
      stateToken,
      stateSecret: runtime.config.github.stateSecret,
      installationId: transaction.installationId,
      oauthCode,
      config: runtime.config.github,
      consume: async (inspected) => runtime.store.consume(inspected)
    });

    const persisted = await runtime.store.recordVerification(state, proof);

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json({
      ok: true,
      schema: 'witness-private-repository-verification.v1',
      status: 'verified',
      activationId: persisted.activationId,
      repositoryBinding: persisted.proof,
      requestId
    });
  } catch (error) {
    const mapped = privateErrorResponse(error, requestId);
    return res.status(mapped.status).json(mapped.payload);
  } finally {
    try { await runtime?.pool?.end?.(); } catch {}
  }
}
