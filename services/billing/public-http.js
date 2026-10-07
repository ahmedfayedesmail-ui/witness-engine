import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { WITNESS_SUPPORT_EMAIL } from '../../src/license-support.js';

export function requestHeader(req, name) {
  const raw = req?.headers?.[name.toLowerCase()];
  return Array.isArray(raw) ? raw[0] : raw;
}

export function publicRequestId() {
  return 'req_' + crypto.randomBytes(12).toString('hex');
}

export function setPublicRequestId(res, requestId) {
  if (requestId) res.setHeader('X-Witness-Request-Id', requestId);
}

export async function readJsonRequest(req, maxBytes = 16 * 1024) {
  if (req?.body !== undefined && req.body !== null && typeof req.body !== 'string' && !Buffer.isBuffer(req.body)) {
    const serialized = JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
      throw new LicenseAuthorityError('PUBLIC_REQUEST_TOO_LARGE', 'Request body exceeds the safety limit.');
    }
    return req.body;
  }

  if (typeof req?.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      throw new LicenseAuthorityError('PUBLIC_REQUEST_TOO_LARGE', 'Request body exceeds the safety limit.');
    }
    try {
      return JSON.parse(req.body);
    } catch {
      throw new LicenseAuthorityError('PUBLIC_REQUEST_INVALID_JSON', 'Request body must be valid JSON.');
    }
  }

  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        throw new LicenseAuthorityError('PUBLIC_REQUEST_TOO_LARGE', 'Request body exceeds the safety limit.');
      }
      chunks.push(buffer);
    }
  } catch (error) {
    if (error instanceof LicenseAuthorityError) throw error;
    throw new LicenseAuthorityError('PUBLIC_REQUEST_INVALID', 'Request body could not be read safely.');
  }

  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new LicenseAuthorityError('PUBLIC_REQUEST_INVALID_JSON', 'Request body must be valid JSON.');
  }
}

export function sendJson(res, status, payload, headers = {}) {
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.status(status).json(payload);
}

function friendlyMessage(code) {
  if (/^LIVE_CONFIG_|^LIVE_ACTIVATION_|^LIVE_EMAIL_|^LIVE_PUBLIC_/.test(code)) {
    return 'WITNESS commercial services are temporarily unavailable. Please try again shortly or contact ' + WITNESS_SUPPORT_EMAIL + '.';
  }
  if (code === 'PUBLIC_CHECKOUT_ORIGIN_DENIED') {
    return 'We could not verify this browser session. Please reopen the WITNESS website and try again.';
  }
  if (code === 'PUBLIC_RATE_LIMITED') {
    return 'There have been too many attempts. Please wait a few minutes and try again.';
  }
  if (code === 'PUBLIC_CHECKOUT_REPOSITORY_MISMATCH') {
    return 'The repository verification does not match this checkout request. Please restart checkout from the same repository.';
  }
  if (code === 'CHECKOUT_CHALLENGE_EXPIRED' || code === 'CHECKOUT_CHALLENGE_TOKEN_INVALID') {
    return 'This repository verification has expired or is no longer valid. Please restart checkout and verify the repository again.';
  }
  if (/^CHECKOUT_CHALLENGE_/.test(code)) {
    return 'We could not verify repository control. Please confirm the verification file is present and try again.';
  }
  if (/^PUBLIC_CHECKOUT_PROVIDER_|^CHECKOUT_PROVIDER_/.test(code)) {
    return 'We could not start checkout right now. Please try again shortly or contact ' + WITNESS_SUPPORT_EMAIL + '.';
  }
  if (/^LICENSE_DOWNLOAD_(BINDING_INVALID|NOT_ACTIVE|AUDIT_UNAVAILABLE)$/.test(code)) {
    return 'This license download is no longer available. Please use the latest WITNESS license email or contact ' + WITNESS_SUPPORT_EMAIL + '.';
  }
  if (/^LICENSE_DOWNLOAD_TOKEN_/.test(code)) {
    return 'This secure download link is invalid or has expired. Please use the latest WITNESS license email.';
  }
  if (code === 'PUBLIC_REQUEST_TOO_LARGE' || code === 'PUBLIC_REQUEST_INVALID_JSON' || code === 'PUBLIC_REQUEST_INVALID') {
    return 'We could not process that request. Please check the information and try again.';
  }
  return 'We could not complete that request. Please try again shortly or contact ' + WITNESS_SUPPORT_EMAIL + '.';
}

export function publicErrorResponse(error, requestId = null) {
  const code = error?.code || 'PUBLIC_REQUEST_FAILED';
  const status =
    code === 'PUBLIC_CHECKOUT_ORIGIN_DENIED' ? 403 :
    code === 'PUBLIC_RATE_LIMITED' ? 429 :
    /^LIVE_CONFIG_|^LIVE_ACTIVATION_|^LIVE_EMAIL_|^LIVE_PUBLIC_/.test(code) ? 503 :
    /^PUBLIC_CHECKOUT_PROVIDER_|^CHECKOUT_PROVIDER_/.test(code) ? 502 :
    /^LICENSE_DOWNLOAD_PROVIDER_/.test(code) ? 502 :
    code === 'LICENSE_DOWNLOAD_AUDIT_UNAVAILABLE' ? 503 :
    /^LICENSE_DOWNLOAD_(BINDING_INVALID|NOT_ACTIVE)$/.test(code) ? 403 :
    /^PUBLIC_/.test(code) || /^CHECKOUT_(CHALLENGE_|EMAIL_|INPUT_|CUSTOMER_|LICENSE_|PLAN_|REPOSITORY_|ACTIVATION_|URL_)/.test(code) ? 400 :
    500;
  return {
    status,
    payload: {
      ok: false,
      error: code,
      message: friendlyMessage(code),
      ...(requestId ? {requestId} : {})
    }
  };
}
