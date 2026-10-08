import { LicenseAuthorityError } from '../../src/license-authority.js';
import { extractClientIp, assertWithinPublicRateLimit } from './public-abuse-guard.js';

export function queryParam(req, name, max = 4096) {
  const direct = req?.query?.[name];
  const raw = Array.isArray(direct) ? direct[0] : direct;
  const fallback = raw ?? (() => {
    try {
      const base = 'https://witness-engine.invalid' + String(req?.url || '/');
      return new URL(base).searchParams.get(name);
    } catch {
      return null;
    }
  })();
  if (fallback == null) return null;
  if (typeof fallback !== 'string' || !fallback.trim() || fallback.length > max) {
    throw new LicenseAuthorityError('PRIVATE_CHECKOUT_QUERY_INVALID', name + ' query parameter is invalid.');
  }
  return fallback.trim();
}

export function positiveQueryInteger(req, name) {
  const value = queryParam(req, name, 32);
  if (value == null || !/^\d+$/.test(value)) {
    throw new LicenseAuthorityError('PRIVATE_CHECKOUT_QUERY_INVALID', name + ' must be a positive integer.');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new LicenseAuthorityError('PRIVATE_CHECKOUT_QUERY_INVALID', name + ' must be a positive integer.');
  }
  return parsed;
}

export function privateRateLimit(req, operation, limit = 20) {
  const requestIp = extractClientIp(req);
  const token = queryParam(req, 'state', 4096);
  const rate = assertWithinPublicRateLimit({
    key: 'private:' + operation + ':' + requestIp + ':' + String(token || '').slice(0, 64),
    limit,
    windowMs: 10 * 60 * 1000
  });
  if (!rate.allowed) {
    const error = new LicenseAuthorityError('PUBLIC_RATE_LIMITED', 'Private checkout request rate limit exceeded.');
    error.retryAfterMs = rate.retryAfterMs;
    throw error;
  }
  return rate;
}

function messageFor(code) {
  if (code === 'PRIVATE_CHECKOUT_DISABLED') return 'Private repository checkout is not currently enabled.';
  if (code === 'PUBLIC_CHECKOUT_ORIGIN_DENIED') return 'This browser request is not allowed.';
  if (code === 'GITHUB_APP_STATE_REPLAYED') return 'This private checkout authorization has already been used. Please restart verification.';
  if (/^GITHUB_APP_PROVIDER_/.test(code) || code === 'GITHUB_APP_USER_AUTH_FAILED' || code === 'GITHUB_APP_PROVIDER_REJECTED') {
    return 'GitHub authorization could not be completed. Please restart verification.';
  }
  if (/^GITHUB_APP_/.test(code) || /^PRIVATE_CHECKOUT_/.test(code)) {
    return 'Private repository verification could not be completed. Please restart verification.';
  }
  return 'The private repository verification request could not be completed.';
}

export function privateErrorResponse(error, requestId = null) {
  const code = error?.code || 'PRIVATE_CHECKOUT_REQUEST_FAILED';
  const status =
    code === 'PRIVATE_CHECKOUT_DISABLED' ? 503 :
    code === 'PUBLIC_CHECKOUT_ORIGIN_DENIED' ? 403 :
    code === 'PUBLIC_RATE_LIMITED' ? 429 :
    code === 'GITHUB_APP_STATE_REPLAYED' ? 409 :
    /^GITHUB_APP_PROVIDER_/.test(code) || code === 'GITHUB_APP_USER_AUTH_FAILED' || code === 'GITHUB_APP_PROVIDER_REJECTED' ? 502 :
    /^PRIVATE_CHECKOUT_CONFIG_/.test(code) ? 503 :
    /^PRIVATE_CHECKOUT_/.test(code) || /^GITHUB_APP_/.test(code) ? 400 :
    500;
  return {
    status,
    payload: {
      ok: false,
      error: code,
      message: messageFor(code),
      ...(requestId ? {requestId} : {})
    }
  };
}
