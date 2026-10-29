// Operation safety beyond the HTTP method. RFC 9110 "safe" methods are a client expectation, not a
// server guarantee, and a POST can be a pure read (Supabase/PostgREST RPC calls are POSTs). A read is
// only let through when its safety rests on evidence that does not depend on WITNESS guessing:
//
//   postgrest-rpc  The owner declares an origin as a PostgREST API and names the functions that are
//                  reads. WITNESS never sends the POST: it re-issues the call as GET. PostgREST runs
//                  GET in a READ ONLY transaction, so a function that writes fails (405) instead of
//                  writing, whatever its declared volatility. The owner's declaration widens what is
//                  observed; the backend's read-only transaction is what keeps it safe.
//
// Everything else keeps the existing rules (same-origin allowlist, otherwise blocked).

export const READ_ONLY_ADAPTERS = Object.freeze(['postgrest-rpc']);
const MAX_BACKENDS = 10;
const MAX_FUNCTIONS = 200;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const SAFE_BASE_PATH = /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const METHOD_OVERRIDE_HEADERS = ['x-http-method-override', 'x-http-method', 'x-method-override'];

function policyError(message) {
  const error = new Error(message);
  error.code = 'WRITE_ALLOWLIST_INVALID';
  return error;
}

function parseOrigin(value, where) {
  let parsed;
  try { parsed = new URL(String(value)); } catch { throw policyError(where + ': origin must be a URL origin such as https://api.example.com.'); }
  if (parsed.origin !== String(value).replace(/\/$/, '') || parsed.username || parsed.password) throw policyError(where + ': origin must be scheme, host and optional port only.');
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && LOOPBACK.has(parsed.hostname))) throw policyError(where + ': origin must use https (http only on loopback).');
  return parsed.origin;
}

/**
 * Optional `readOnlyBackends` in a witness-write-allowlist.v1 file. Files without it parse to [];
 * readers that only know `entries` ignore it.
 */
export function parseReadOnlyBackends(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.readOnlyBackends === undefined || value.readOnlyBackends === null) return Object.freeze([]);
  if (!Array.isArray(value.readOnlyBackends)) throw policyError('readOnlyBackends must be an array.');
  if (value.readOnlyBackends.length > MAX_BACKENDS) throw policyError('readOnlyBackends has more than ' + MAX_BACKENDS + ' entries.');
  return Object.freeze(value.readOnlyBackends.map((entry, index) => {
    const where = 'readOnlyBackends entry ' + index;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw policyError(where + ' must be an object.');
    if (!READ_ONLY_ADAPTERS.includes(entry.adapter)) throw policyError(where + ': adapter must be one of ' + READ_ONLY_ADAPTERS.join(', ') + '.');
    const origin = parseOrigin(entry.origin, where);
    const basePath = entry.basePath === undefined ? '/rest/v1' : String(entry.basePath);
    if (!SAFE_BASE_PATH.test(basePath) || basePath.includes('..')) throw policyError(where + ': basePath must be a plain absolute path such as /rest/v1.');
    if (!Array.isArray(entry.functions) || !entry.functions.length || entry.functions.length > MAX_FUNCTIONS) throw policyError(where + ': functions must list 1 to ' + MAX_FUNCTIONS + ' function names.');
    const functions = entry.functions.map(String);
    if (functions.some(name => !IDENTIFIER.test(name))) throw policyError(where + ': function names must be plain identifiers (no wildcards).');
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) throw policyError(where + ': a reason is required.');
    return Object.freeze({adapter: entry.adapter, origin, basePath, functions: Object.freeze([...new Set(functions)]), reason: entry.reason.trim().slice(0, 200)});
  }));
}

// PostgREST reads GET arguments from the query string. Only values that have one unambiguous text
// form are rewritten; anything else is refused rather than approximated.
function queryValue(value) {
  if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return {text: String(value)};
  if (value === null) return {reason: 'read-only-argument-null'};
  if (Array.isArray(value)) {
    const items = [];
    for (const item of value) {
      if (typeof item === 'string' && !/[{},"\\\s]/.test(item) && item.length) items.push(item);
      else if (typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) items.push(String(item));
      else return {reason: 'read-only-argument-not-scalar'};
    }
    return {text: '{' + items.join(',') + '}'};
  }
  return {reason: 'read-only-argument-not-scalar'};
}

/**
 * Decide a POST to a declared read-only backend. Returns null when no backend applies, a refusal
 * ({allowed:false, reason}), or {allowed:true, reason:'read-only-rewrite', rewrite:{method,url,headers}}.
 */
export function readOnlyRewrite({method, url, postData = null, headers = {}, bodyUnavailable = false, maxBodyBytes = 64 * 1024} = {}, backends = []) {
  if (String(method || '').toUpperCase() !== 'POST' || !backends.length) return null;
  let target;
  try { target = new URL(url); } catch { return null; }
  const backend = backends.find(b => b.origin === target.origin);
  if (!backend) return null;
  const operation = {semantics: 'unknown', origin: backend.origin, adapter: backend.adapter};
  const prefix = backend.basePath + '/rpc/';
  if (!target.pathname.startsWith(prefix)) return {allowed: false, reason: 'read-only-backend-not-rpc', operation};
  const functionName = target.pathname.slice(prefix.length);
  if (!IDENTIFIER.test(functionName) || !backend.functions.includes(functionName)) return {allowed: false, reason: 'read-only-function-not-declared', operation: {...operation, functionName}};
  if (bodyUnavailable) return {allowed: false, reason: 'body-not-inspectable', operation: {...operation, functionName}};
  const lower = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  if (METHOD_OVERRIDE_HEADERS.some(h => h in lower) || target.searchParams.has('_method')) return {allowed: false, reason: 'method-override', operation: {...operation, functionName}};
  // Prefer: tx=commit asks for a writable outcome; params=single-object changes how the body is read.
  if (/\b(?:tx|params)\s*=/i.test(lower.prefer || '')) return {allowed: false, reason: 'read-only-prefer-unsupported', operation: {...operation, functionName}};
  const text = typeof postData === 'string' ? postData : '';
  if (Buffer.byteLength(text) > maxBodyBytes) return {allowed: false, reason: 'body-too-large', operation: {...operation, functionName}};
  let args = {};
  if (text.trim()) {
    if (lower['content-type'] && !/json/i.test(lower['content-type'])) return {allowed: false, reason: 'read-only-body-not-json', operation: {...operation, functionName}};
    try { args = JSON.parse(text); } catch { return {allowed: false, reason: 'read-only-body-not-json', operation: {...operation, functionName}}; }
    if (!args || typeof args !== 'object' || Array.isArray(args)) return {allowed: false, reason: 'read-only-body-not-object', operation: {...operation, functionName}};
  }
  const rewritten = new URL(target.href);
  for (const [name, value] of Object.entries(args)) {
    if (!IDENTIFIER.test(name)) return {allowed: false, reason: 'read-only-argument-name', operation: {...operation, functionName}};
    if (rewritten.searchParams.has(name)) return {allowed: false, reason: 'read-only-argument-conflict', operation: {...operation, functionName}};
    const encoded = queryValue(value);
    if (encoded.reason) return {allowed: false, reason: encoded.reason, operation: {...operation, functionName}};
    rewritten.searchParams.set(name, encoded.text);
  }
  const out = {...headers};
  for (const name of Object.keys(out)) {
    const key = name.toLowerCase();
    if (key === 'content-type' || key === 'content-length') delete out[name];
    // PostgREST selects the schema with Content-Profile on POST and Accept-Profile on GET.
    if (key === 'content-profile') { if (!('accept-profile' in lower)) out['Accept-Profile'] = out[name]; delete out[name]; }
  }
  return {
    allowed: true,
    reason: 'read-only-rewrite',
    rewrite: {method: 'GET', url: rewritten.href, headers: out},
    operation: {...operation, functionName, semantics: 'read', basis: 'owner-declared-read-function', enforcement: 'postgrest-get-read-only-transaction'}
  };
}
