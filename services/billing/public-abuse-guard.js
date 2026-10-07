import crypto from 'node:crypto';

const MAX_BUCKETS = 5000;
const buckets = new Map();

function prune(now) {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, value] of buckets) {
    if (value.resetAt <= now) buckets.delete(key);
    if (buckets.size <= MAX_BUCKETS) break;
  }
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex').slice(0, 32);
}

export function assertWithinPublicRateLimit({
  key,
  limit = 10,
  windowMs = 10 * 60 * 1000,
  now = Date.now()
} = {}) {
  if (typeof key !== 'string' || !key.trim()) throw new Error('Rate limit key is required.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error('Rate limit limit is invalid.');
  if (!Number.isSafeInteger(windowMs) || windowMs < 1000 || windowMs > 24 * 60 * 60 * 1000) throw new Error('Rate limit window is invalid.');

  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new Error('Rate limit clock is invalid.');

  prune(timestamp);

  const safeKey = fingerprint(key);
  const current = buckets.get(safeKey);
  if (!current || current.resetAt <= timestamp) {
    buckets.set(safeKey, {count: 1, resetAt: timestamp + windowMs});
    return Object.freeze({allowed: true, remaining: limit - 1, retryAfterMs: windowMs});
  }

  if (current.count >= limit) {
    return Object.freeze({allowed: false, remaining: 0, retryAfterMs: Math.max(0, current.resetAt - timestamp)});
  }

  current.count += 1;
  return Object.freeze({allowed: true, remaining: limit - current.count, retryAfterMs: Math.max(0, current.resetAt - timestamp)});
}

export function extractClientIp(req) {
  // On Vercel, x-vercel-forwarded-for is the platform's canonical client-IP header.
  // Prefer it over x-forwarded-for so an upstream proxy cannot replace the value used
  // as the abuse/rate-limit identity. In other environments, fall back safely.
  const canonical = req?.headers?.['x-vercel-forwarded-for'];
  const forwarded = req?.headers?.['x-forwarded-for'];
  const real = req?.headers?.['x-real-ip'];
  const pick = value => Array.isArray(value) ? value[0] : value;
  const first = value => typeof value === 'string' ? value.split(',')[0].trim() : '';
  return first(pick(canonical)) || first(pick(real)) || first(pick(forwarded)) || req?.socket?.remoteAddress || 'unknown';
}
