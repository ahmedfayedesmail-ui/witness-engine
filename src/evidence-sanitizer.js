const REDACTED = '[REDACTED]';

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:\/\//i;
const URL_FIELD = /^(?:url|href|uri|starturl|actionurl|origin|destination|route|from|page|path|requesturl|responseurl|location|sourcelocation|currentlocation|src)$/i;
const FIELD_CONTEXT = new Set(['formfield', 'formcontrol', 'input', 'inputelement', 'textarea', 'focusedelement', 'focusedinput', 'editablefield']);
const INPUT_VALUE_FIELD = /^(?:value|text|content)$/i;
const SENSITIVE_FIELD_KEYS = new Set([
  'password', 'passwd', 'passphrase', 'secret', 'clientsecret', 'apikey',
  'accesstoken', 'refreshtoken', 'idtoken', 'authtoken', 'authorization',
  'sessionid', 'sessiontoken', 'credential', 'credentials', 'cookie',
  'cookies', 'setcookie', 'privatekey'
]);

const TOKEN_PATTERN = /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-ant-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{25,}|ya29\.[0-9A-Za-z_-]{20,}|npm_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,})\b/gi;
const TOKEN_TEST = /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-ant-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{25,}|ya29\.[0-9A-Za-z_-]{20,}|npm_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,})\b/i;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const JWT_TEST = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/i;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const EMAIL_TEST = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const BEARER_TEST = /\bBearer\s+\S+/i;
const SECRET_ASSIGNMENT_PATTERN = /\b(password|passwd|passphrase|secret|client[_ -]?secret|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|id[_ -]?token|auth(?:orization)?|session[_ -]?(?:id|token)|credential|cookies?|private[_ -]?key)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;"']+)/gi;
const SECRET_ASSIGNMENT_TEST = /\b(password|passwd|passphrase|secret|client[_ -]?secret|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|id[_ -]?token|auth(?:orization)?|session[_ -]?(?:id|token)|credential|cookies?|private[_ -]?key)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;"']+)/i;
const PRIVATE_KEY_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi;
const PRIVATE_KEY_TEST = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/i;
const ENCODED_RUN_PATTERN = /(?:%[0-9a-f]{2}){4,}/gi;
const EMBEDDED_ABSOLUTE_URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const EMBEDDED_RELATIVE_URL_PATTERN = /(^|[\s("'=|])((?:\/|\.\.\/)[^\s"'<>|]+)/g;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizedKey(value) {
  return String(value || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

// Redact secret-like fields by meaning, not only by a short exact-name list.
// This covers common provider/header aliases while avoiding generic telemetry
// names such as tokenCount.
function isSensitiveFieldKey(value) {
  const key = normalizedKey(value);
  if (SENSITIVE_FIELD_KEYS.has(key)) return true;
  return key.includes('password') ||
    key.includes('passwd') ||
    key.includes('passphrase') ||
    key.includes('secret') ||
    key.includes('credential') ||
    key.includes('privatekey') ||
    key.includes('authorization') ||
    key.includes('apikey') ||
    key.endsWith('token') ||
    key.endsWith('tokens') ||
    key.endsWith('cookie') ||
    key.endsWith('cookies') ||
    key.endsWith('sessionid');
}

function decodeRepeated(value) {
  let decoded = String(value);
  for (let index = 0; index < 3; index += 1) {
    if (!decoded.includes('%')) break;
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded;
}

function isOpaqueIdentifier(value) {
  const candidate = String(value || '').trim();
  return candidate.length >= 32 &&
    /^[A-Za-z0-9_-]+$/.test(candidate) &&
    !UUID_PATTERN.test(candidate) &&
    /[A-Za-z]/.test(candidate) &&
    /\d/.test(candidate);
}

function hasSensitiveShape(value) {
  const candidate = decodeRepeated(value);
  return TOKEN_TEST.test(candidate) ||
    JWT_TEST.test(candidate) ||
    EMAIL_TEST.test(candidate) ||
    BEARER_TEST.test(candidate) ||
    SECRET_ASSIGNMENT_TEST.test(candidate) ||
    PRIVATE_KEY_TEST.test(candidate) ||
    isOpaqueIdentifier(candidate);
}

function sensitivePathSegment(segment) {
  const decoded = decodeRepeated(segment);
  if (hasSensitiveShape(decoded)) return true;
  if (/%[0-9a-f]{2}/i.test(segment) && /(?:token|secret|credential|password|passwd|email|authorization|api[_-]?key)/i.test(decoded)) {
    return true;
  }
  return false;
}

function sanitizeQueryKey(key) {
  const decoded = decodeRepeated(key);
  if (hasSensitiveShape(decoded)) return REDACTED;
  const sanitized = sanitizeString(key, 'query-key', []);
  return sanitized === key ? key : REDACTED;
}

function sanitizePath(pathname) {
  return pathname.split('/').map((segment) => sensitivePathSegment(segment) ? REDACTED : segment).join('/');
}

function sanitizeAbsoluteUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return value;
  }

  let changed = false;
  if (parsed.username) {
    parsed.username = REDACTED;
    changed = true;
  }
  if (parsed.password) {
    parsed.password = REDACTED;
    changed = true;
  }

  const safePath = sanitizePath(parsed.pathname);
  if (safePath !== parsed.pathname) {
    parsed.pathname = safePath;
    changed = true;
  }

  const queryEntries = [...parsed.searchParams.entries()];
  if (queryEntries.length) {
    const redactedQuery = new URLSearchParams();
    for (const [key] of queryEntries) redactedQuery.append(sanitizeQueryKey(key), REDACTED);
    parsed.search = redactedQuery.toString();
    changed = true;
  }

  if (parsed.hash) {
    const fragment = parsed.hash.slice(1);
    if (hasSensitiveShape(fragment)) {
      parsed.hash = REDACTED;
      changed = true;
    }
  }

  return changed ? parsed.toString() : value;
}

function sanitizeRelativeUrl(value) {
  const hashIndex = value.indexOf('#');
  const beforeHash = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const rawHash = hashIndex >= 0 ? value.slice(hashIndex + 1) : '';
  const queryIndex = beforeHash.indexOf('?');
  const rawPath = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const rawQuery = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : '';
  const safePath = sanitizePath(rawPath);
  let safeQuery = rawQuery;
  let changed = safePath !== rawPath;

  if (queryIndex >= 0) {
    const query = new URLSearchParams(rawQuery);
    if ([...query.keys()].length) {
      const redactedQuery = new URLSearchParams();
      for (const [key] of query.entries()) redactedQuery.append(sanitizeQueryKey(key), REDACTED);
      safeQuery = redactedQuery.toString();
      changed = true;
    }
  }

  let safeHash = rawHash;
  if (rawHash && hasSensitiveShape(rawHash)) {
    safeHash = REDACTED;
    changed = true;
  }

  if (!changed) return value;
  let result = safePath;
  if (queryIndex >= 0) result += '?' + safeQuery;
  if (hashIndex >= 0) result += '#' + safeHash;
  return result;
}

function looksLikeUrl(value, key) {
  if (ABSOLUTE_URL.test(value)) return true;
  if (/^(?:\/|\.\.?\/|\?|\#)/.test(value)) return true;
  return URL_FIELD.test(String(key || '')) && !/\s/.test(value) && /[/?#]/.test(value);
}

function withTrailingPunctuation(candidate, callback) {
  const match = candidate.match(/[),.;!?]+$/);
  const trailing = match ? match[0] : '';
  const core = trailing ? candidate.slice(0, -trailing.length) : candidate;
  return callback(core) + trailing;
}

function isFieldValue(key, ancestors) {
  return INPUT_VALUE_FIELD.test(String(key || '')) &&
    ancestors.some((ancestor) => FIELD_CONTEXT.has(normalizedKey(ancestor)));
}

function sanitizeString(value, key, ancestors) {
  let text = String(value);

  if (isFieldValue(key, ancestors) && text.length) return REDACTED;

  text = text.replace(EMBEDDED_ABSOLUTE_URL_PATTERN, (candidate) => withTrailingPunctuation(candidate, (url) => sanitizeAbsoluteUrl(url)));
  text = text.replace(EMBEDDED_RELATIVE_URL_PATTERN, (whole, prefix, candidate) => {
    const safe = withTrailingPunctuation(candidate, (url) => sanitizeRelativeUrl(url));
    return prefix + safe;
  });
  text = text.replace(PRIVATE_KEY_PATTERN, REDACTED);
  text = text.replace(BEARER_PATTERN, 'Bearer ' + REDACTED);
  text = text.replace(TOKEN_PATTERN, REDACTED);
  text = text.replace(JWT_PATTERN, REDACTED);
  text = text.replace(EMAIL_PATTERN, REDACTED);
  text = text.replace(SECRET_ASSIGNMENT_PATTERN, (whole, name, separator) => name + separator + REDACTED);
  text = text.replace(ENCODED_RUN_PATTERN, (encoded) => hasSensitiveShape(decodeRepeated(encoded)) ? REDACTED : encoded);

  return text;
}

function hasContent(value) {
  if (value === null || value === undefined || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

function sanitizeNode(value, key, ancestors) {
  if (typeof value === 'string') {
    if (isSensitiveFieldKey(key) && value.length) return REDACTED;
    if (looksLikeUrl(value, key)) {
      return ABSOLUTE_URL.test(value) ? sanitizeAbsoluteUrl(value) : sanitizeRelativeUrl(value);
    }
    return sanitizeString(value, key, ancestors);
  }

  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => {
    // Header-like arrays often encode secrets as [{name: "x-api-key", value: "..."}].
    // The field label is data, not the property key, so explicitly protect the paired value.
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const label = [item.name, item.key, item.header, item.headerName]
        .find((candidate) => typeof candidate === 'string');
      if (label && isSensitiveFieldKey(label)) {
        const safeItem = {};
        for (const [childKey, childValue] of Object.entries(item)) {
          const normalizedChildKey = normalizedKey(childKey);
          if (['value', 'content', 'values', 'data'].includes(normalizedChildKey) && hasContent(childValue)) {
            safeItem[childKey] = Array.isArray(childValue)
              ? childValue.map((entry) => hasContent(entry) ? REDACTED : entry)
              : REDACTED;
          } else {
            safeItem[childKey] = sanitizeNode(childValue, childKey, ancestors.concat(childKey));
          }
        }
        return safeItem;
      }
    }
    return sanitizeNode(item, '', ancestors);
  });

  const output = {};
  for (const childKey of Object.keys(value)) {
    const child = value[childKey];
    if (isSensitiveFieldKey(childKey) && hasContent(child)) {
      output[childKey] = REDACTED;
    } else {
      output[childKey] = sanitizeNode(child, childKey, ancestors.concat(childKey));
    }
  }
  return output;
}

/**
 * Sanitize a typed evidence payload deterministically before it crosses a
 * persistence boundary. It returns a new value and never mutates its input.
 * This is a best-effort pattern-based privacy filter, not a universal secret
 * detector. Event type is explicit so call sites cannot omit the event context.
 */
export function sanitizeEvidencePayload(eventType, payload) {
  const type = String(eventType || 'unknown');
  return sanitizeNode(payload, type, [type]);
}

/** Serialize scan sidecar artifacts through the same privacy boundary. */
export function serializeEvidenceArtifact(value, space = 2) {
  return JSON.stringify(sanitizeEvidencePayload('scan-artifact', value), null, space);
}
