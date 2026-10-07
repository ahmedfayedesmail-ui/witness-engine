import { loadLiveBillingConfig } from '../../services/billing/live-activation-gate.js';
import { verifyLicenseDownloadToken, tokenFingerprint } from '../../services/billing/license-download-token.js';
import { createLiveBillingRuntime } from '../../services/billing/live-runtime.js';
import { assertAllowedBrowserRequest } from '../../services/billing/public-checkout.js';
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

  let runtime = null;
  try {
    const live = loadLiveBillingConfig();
    assertAllowedBrowserRequest(req, live.publicSiteUrl);
    const body = await readJsonRequest(req, 8 * 1024);
    const token = body?.token;

    const rate = assertWithinPublicRateLimit({
      key: 'license-download:' + extractClientIp(req) + ':' + tokenFingerprint(token),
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

    const claims = verifyLicenseDownloadToken(token, {
      secret: live.secretValues.licenseDownloadSecret
    });

    runtime = await createLiveBillingRuntime();
    const record = await runtime.fulfillmentStore.get(claims.activationId);
    if (!record ||
        record.activationId !== claims.activationId ||
        record.licenseId !== claims.licenseId ||
        record.customerId !== claims.customerId ||
        record.repoUrl !== claims.repoUrl ||
        record.status !== 'delivered' ||
        !record.license) {
      const error = new Error('License download binding could not be verified.');
      error.code = 'LICENSE_DOWNLOAD_BINDING_INVALID';
      throw error;
    }

    const authorityRecord = await runtime.authority.getLicense(claims.licenseId);
    if (!authorityRecord ||
        authorityRecord.customerId !== claims.customerId ||
        authorityRecord.repoUrl !== claims.repoUrl ||
        authorityRecord.state !== 'active') {
      const error = new Error('Current Authority state does not permit customer download.');
      error.code = 'LICENSE_DOWNLOAD_NOT_ACTIVE';
      throw error;
    }

    if (typeof runtime.authority.recordAuditEvent !== 'function') {
      const error = new Error('Authority audit support is required for customer download.');
      error.code = 'LICENSE_DOWNLOAD_AUDIT_UNAVAILABLE';
      throw error;
    }

    await runtime.authority.recordAuditEvent({
      licenseId: claims.licenseId,
      event: 'license.downloaded',
      metadata: {
        activationId: claims.activationId,
        channel: 'customer-download',
        tokenFingerprint: tokenFingerprint(token)
      }
    });

    const bodyText = JSON.stringify(record.license, null, 2) + '\n';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="witness-license.json"');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.status(200).send(bodyText);
  } catch (error) {
    const mapped = publicErrorResponse(error, requestId);
    const status = error?.code === 'LICENSE_DOWNLOAD_BINDING_INVALID' ||
      error?.code === 'LICENSE_DOWNLOAD_NOT_ACTIVE' ||
      error?.code === 'LICENSE_DOWNLOAD_AUDIT_UNAVAILABLE' ? 403 : mapped.status;
    sendJson(res, status, mapped.payload);
  } finally {
    try {
      await runtime?.pool?.end?.();
    } catch {}
  }
}
