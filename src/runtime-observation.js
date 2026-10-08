import crypto from 'node:crypto';

export const RUNTIME_OBSERVATION_SCHEMA = 'witness-runtime-observation.v1';

export const RUNTIME_OBSERVATION_SOURCES = Object.freeze([
  'browser',
  'http',
  'openapi',
  'pact',
  'opentelemetry'
]);

const SECRET_KEY = /(?:password|passphrase|token|secret|authorization|cookie|set-cookie|api[-_]?key|client[-_]?secret|private[-_]?key|access[-_]?key)/i;
const SENSITIVE_ID_KEY = /(?:account[-_]?number|customer[-_]?id|email|phone|ssn|iban|card[-_]?number)/i;
const URL_VALUE_KEY = /(?:url|href|src|endpoint|scope)$/i;
const EVIDENCE_TEXT_KEY = /(?:text|message|error|reason|stack|html)$/i;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function redacted(value, classification) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  return {
    redacted: true,
    classification,
    sha256: sha256(serialized)
  };
}

export function sanitizeEvidenceText(value, maxLength = 1200) {
  let text = String(value ?? '');
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/-]+=*/gi, '$1 [REDACTED]');
  text = text.replace(/([?&](?:password|passphrase|token|secret|authorization|cookie|set-cookie|api[-_]?key|client[-_]?secret|private[-_]?key|access[-_]?key|account[-_]?number|customer[-_]?id|email|phone|ssn|iban|card[-_]?number)=)[^&\s'"]*/gi, '$1[REDACTED]');
  text = text.replace(/\b(https?|wss?|ftp):\/\/[^\s'"]+/gi, match => {
    try { return sanitizeUrl(match); } catch { return match.split(/[?#]/,1)[0]; }
  });
  return text.slice(0, maxLength);
}

export function sanitizeUrl(value) {
  const raw = String(value ?? '');
  if (!raw) return raw;
  try {
    const parsed = new URL(raw);
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';

    for (const [key, currentValue] of [...parsed.searchParams.entries()]) {
      if (SECRET_KEY.test(key) || SENSITIVE_ID_KEY.test(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      } else if (currentValue.length > 2048) {
        parsed.searchParams.set(key, currentValue.slice(0, 2048));
      }
    }

    const sanitizedPath = parsed.pathname
      .split('/')
      .map(segment => {
        if (/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/.test(segment) && segment.length > 32) return '[REDACTED]';
        if (/^[^/\s@]+@[^/\s@]+\.[^/\s@]+$/.test(segment)) return '[REDACTED]';
        if (/^(?:token|secret|key|code|invite|reset|auth)[-_]?[A-Za-z0-9._~-]{8,}$/i.test(segment)) return '[REDACTED]';
        return segment;
      })
      .join('/');
    parsed.pathname = sanitizedPath || '/';

    const result = parsed.toString();
    return result.slice(0, 4096);
  } catch {
    return raw
      .replace(/([?&](?:password|passphrase|token|secret|authorization|cookie|set-cookie|api[-_]?key|client[-_]?secret|private[-_]?key|access[-_]?key|account[-_]?number|customer[-_]?id|email|phone|ssn|iban|card[-_]?number)=)[^&#]*/gi, '$1[REDACTED]')
      .replace(/#.*/g, '')
      .slice(0, 4096);
  }
}

function sanitizeValue(value, key = '') {
  if (value === null || value === undefined) return value;
  if (SECRET_KEY.test(key)) return redacted(value, 'credential-or-secret');
  if (SENSITIVE_ID_KEY.test(key)) return redacted(value, 'sensitive-identifier');
  if (typeof value === 'string') {
    if (URL_VALUE_KEY.test(key)) return sanitizeUrl(value);
    return sanitizeEvidenceText(value, value.length);
  }

  if (Array.isArray(value)) return value.map(item => sanitizeValue(item, key));
  if (typeof value === 'object') {
    const output = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      output[childKey] = sanitizeValue(childValue, childKey);
    }
    return output;
  }

  return value;
}

export function summarizeBody(body, {contentType = null} = {}) {
  if (body === null || body === undefined) {
    return {present: false, bytes: 0, sha256: null, contentType};
  }
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    present: true,
    bytes: Buffer.byteLength(serialized, 'utf8'),
    sha256: sha256(serialized),
    contentType
  };
}

export function sanitizeEvidencePayload(value) {
  return sanitizeValue(value);
}

export function normalizeRuntimeObservation(input = {}) {
  const source = String(input.source || '');
  if (!RUNTIME_OBSERVATION_SOURCES.includes(source)) {
    throw new Error('Unsupported runtime observation source: ' + source);
  }

  const request = input.request || {};
  const response = input.response || {};

  return {
    schema: RUNTIME_OBSERVATION_SCHEMA,
    source,
    at: input.at || new Date().toISOString(),
    trace: input.trace ? {
      traceId: input.trace.traceId || null,
      spanId: input.trace.spanId || null,
      parentSpanId: input.trace.parentSpanId || null
    } : null,
    service: input.service ? String(input.service) : null,
    correlationId: input.correlationId ? String(input.correlationId) : null,
    request: {
      method: request.method ? String(request.method).toUpperCase() : null,
      url: request.url ? sanitizeUrl(request.url) : null,
      origin: request.origin ? sanitizeUrl(request.origin) : null,
      headers: sanitizeValue(request.headers || {}, 'headers'),
      body: summarizeBody(request.body, {contentType: request.contentType || null})
    },
    response: {
      status: Number.isFinite(Number(response.status)) ? Number(response.status) : null,
      headers: sanitizeValue(response.headers || {}, 'headers'),
      body: summarizeBody(response.body, {contentType: response.contentType || null})
    },
    attributes: sanitizeValue(input.attributes || {}),
    contract: sanitizeValue(input.contract || {}),
    outcome: sanitizeValue(input.outcome || {})
  };
}
