import { loadLiveBillingConfig } from '../../services/billing/live-activation-gate.js';
import { verifyLicenseDownloadToken, tokenFingerprint } from '../../services/billing/license-download-token.js';
import { createLiveBillingRuntime } from '../../services/billing/live-runtime.js';
import { assertAllowedBrowserRequest } from '../../services/billing/public-checkout.js';
import { extractClientIp, assertWithinPublicRateLimit } from '../../services/billing/public-abuse-guard.js';
import { readJsonRequest, sendJson, publicErrorResponse, publicRequestId, setPublicRequestId } from '../../services/billing/public-http.js';

export const config = { api: { bodyParser: false } };

async function resolveCurrentLicense(runtime, token) {
  const activation = await runtime.fulfillmentStore.get(token.activationId);
  if (!activation || activation.activationId !== token.activationId ||
      activation.licenseId !== token.licenseId ||
      activation.customerId !== token.customerId ||
      activation.repoUrl !== token.repoUrl ||
      activation.status !== 'delivered' ||
      !activation.license) {
    const error = new Error('License download binding could not be verified.');
    error.code = 'LICENSE_DOWNLOAD_BINDING_INVALID';
    throw error;
  }

  const authorityRecord = await runtime.authority.getLicense(token.licenseId);
  if (!authorityRecord ||
      authorityRecord.customerId !== token.customerId ||
      authorityRecord.repoUrl !== token.repoUrl ||
      authorityRecord.state !== 'active') {
    const error = new Error('Current Authority state does not permit customer download.');
    error.code = 'LICENSE_DOWNLOAD_NOT_ACTIVE';
    throw error;
  }

  return activation.license;
}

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
    const body = await readJsonRequest(req, 8 * 1024);
    const token = body?.token;

    const rate = assertWithinPublicRateLimit({
      key: 'license-status:' + extractClientIp(req) + ':' + tokenFingerprint(token),
      limit: 30,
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

    const claims = verifyLicenseDownloadToken(token, {
      secret: live.secretValues.licenseDownloadSecret
    });

    runtime = await createLiveBillingRuntime();
    const license = await resolveCurrentLicense(runtime, claims);

    sendJson(res, 200, {
      ok: true,
      schema: 'witness-license-download-status.v1',
      license: {
        plan: license.payload.plan,
        repository: license.payload.repoUrl,
        licenseId: license.payload.licenseId,
        customerId: license.payload.customerId,
        validUntil: license.payload.expiresAt,
        status: license.payload.status
      },
      requestId
    }, {'Cache-Control':'no-store'});
  } catch (error) {
    const mapped = publicErrorResponse(error, requestId);
    const status = error?.code === 'LICENSE_DOWNLOAD_BINDING_INVALID' || error?.code === 'LICENSE_DOWNLOAD_NOT_ACTIVE' ? 403 : mapped.status;
    sendJson(res, status, mapped.payload);
  } finally {
    try {
      await runtime?.pool?.end?.();
    } catch {}
  }
}
