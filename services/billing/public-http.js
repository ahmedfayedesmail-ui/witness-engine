import { LicenseAuthorityError } from '../../src/license-authority.js';

export function requestHeader(req, name) {
  const raw = req?.headers?.[name.toLowerCase()];
  return Array.isArray(raw) ? raw[0] : raw;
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

export function publicErrorResponse(error) {
  const code = error?.code || 'PUBLIC_REQUEST_FAILED';
  const status =
    code === 'PUBLIC_CHECKOUT_ORIGIN_DENIED' ? 403 :
    code === 'PUBLIC_RATE_LIMITED' ? 429 :
    /^LIVE_CONFIG_|^LIVE_ACTIVATION_|^LIVE_EMAIL_|^LIVE_PUBLIC_/.test(code) ? 503 :
    /^PUBLIC_CHECKOUT_PROVIDER_|^CHECKOUT_PROVIDER_/.test(code) ? 502 :
    /^LICENSE_DOWNLOAD_PROVIDER_/.test(code) ? 502 :
    400;
  return {status, payload: {ok: false, error: code}};
}
