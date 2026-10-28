// Redacts secret-bearing URL parts before scan evidence is written: values of
// sensitive query/fragment/matrix parameters (magic-link tokens, OAuth codes,
// signed-URL signatures, session ids) and passwords in URL userinfo. Works on
// free text, so URLs inside error messages, selectors and page text are covered.

export const REDACTED = 'REDACTED';

// Matched against the decoded parameter name. Substrings catch compound names
// (reset_token, X-Amz-Signature, jsessionid); short names must match exactly so
// that e.g. "author" or "keyword" are left alone.
const SENSITIVE_SUBSTRING = /token|secret|passw|pwd|signature|credential|api[-_]?key|session|auth[-_]?code|assertion|samlresponse/i;
const SENSITIVE_EXACT = new Set(['code', 'key', 'sig', 'sid', 'jwt', 'otp', 'nonce', 'auth', 'ticket', 'hash', 'pin']);
// Matched by a substring above but carry no secret (OAuth token metadata).
const NOT_SENSITIVE = new Set(['token_type']);

const PARAM = /([?&#;])([^=&#;\s"'<>`]+)=([^&#;\s"'<>`]*)/g;
const USERINFO_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^/?#\s:@"'<>`]*):([^@/?#\s"'<>`]+)@/gi;

export function isSensitiveParamName(name) {
  let key = String(name || '');
  try { key = decodeURIComponent(key); } catch {}
  key = key.trim().toLowerCase();
  if (NOT_SENSITIVE.has(key)) return false;
  return SENSITIVE_EXACT.has(key) || SENSITIVE_SUBSTRING.test(key);
}

export function redactSensitiveUrlText(text) {
  if (typeof text !== 'string' || !/[?&#;@]/.test(text)) return text;
  return text
    .replace(PARAM, (match, sep, key, value) => (value && value !== REDACTED && isSensitiveParamName(key) ? `${sep}${key}=${REDACTED}` : match))
    .replace(USERINFO_PASSWORD, (match, prefix) => `${prefix}:${REDACTED}@`);
}

// Returns a redacted copy of plain JSON-like data (strings, arrays, plain objects,
// including object keys); other values are returned unchanged. The input is not mutated.
export function redactUrlsDeep(value) {
  if (typeof value === 'string') return redactSensitiveUrlText(value);
  if (Array.isArray(value)) return value.map(redactUrlsDeep);
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const out = {};
    for (const [key, item] of Object.entries(value)) out[redactSensitiveUrlText(key)] = redactUrlsDeep(item);
    return out;
  }
  return value;
}
