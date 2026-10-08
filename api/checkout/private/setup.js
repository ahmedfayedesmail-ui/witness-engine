import { createPrivateCheckoutRuntime } from '../../../services/billing/private-checkout-runtime.js';
import { inspectPrivateCheckoutState, buildGitHubAppUserAuthorizationUrlForState, verifyPrivateCheckoutInstallationHint } from '../../../services/billing/github-app-private-repository.js';
import { queryParam, positiveQueryInteger, privateRateLimit, privateErrorResponse } from '../../../services/billing/private-checkout-http.js';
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
    privateRateLimit(req, 'setup', 20);

    const stateToken = queryParam(req, 'state', 4096);
    if (!stateToken) {
      return res.status(400).json({ok:false, error:'PRIVATE_CHECKOUT_QUERY_INVALID', message:'state is required.', requestId});
    }
    const installationId = positiveQueryInteger(req, 'installation_id');
    const state = inspectPrivateCheckoutState(stateToken, {
      secret: runtime.config.github.stateSecret
    });
    const transaction = await runtime.store.getByStateToken(stateToken);
    if (!transaction) {
      return res.status(400).json({ok:false, error:'PRIVATE_CHECKOUT_STATE_NOT_FOUND', message:'Private checkout authorization is no longer available.', requestId});
    }
    if (transaction.status === 'consumed') {
      return res.status(409).json({ok:false, error:'GITHUB_APP_STATE_REPLAYED', message:'This private checkout authorization has already been used.', requestId});
    }

    const installation = await verifyPrivateCheckoutInstallationHint({
      stateToken,
      stateSecret: runtime.config.github.stateSecret,
      installationId,
      config: runtime.config.github
    });
    await runtime.store.bindInstallation(state, {installationId: installation.id});
    const authorization = buildGitHubAppUserAuthorizationUrlForState({
      clientId: runtime.config.github.clientId,
      callbackUrl: runtime.config.github.callbackUrl,
      state: stateToken,
      stateSecret: runtime.config.github.stateSecret
    });

    res.statusCode = 302;
    res.setHeader('Location', authorization.url);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end();
  } catch (error) {
    const mapped = privateErrorResponse(error, requestId);
    return res.status(mapped.status).json(mapped.payload);
  } finally {
    try { await runtime?.pool?.end?.(); } catch {}
  }
}
