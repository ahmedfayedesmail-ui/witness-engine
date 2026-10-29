// Operation safety beyond the HTTP method. RFC 9110 "safe" methods are a client expectation, not a
// server guarantee, and a POST can be a pure read (Supabase/PostgREST RPC calls are POSTs). A read is
// only let through when its safety rests on evidence that does not depend on WITNESS guessing:
//
//   postgrest-rpc  The owner declares an origin as a PostgREST API and names the functions (and tables)
//                  that are reads. WITNESS never sends a POST: a declared call is re-issued as GET.
//                  PostgREST runs GET in a READ ONLY transaction, so a function that writes fails (405)
//                  instead of writing, whatever its declared volatility. The owner's declaration widens
//                  what is observed; the backend's read-only transaction is what keeps it safe.
//
// Everything else keeps the existing rules (same-origin allowlist, otherwise blocked).
//
// Each protocol is an adapter (ADAPTERS): what it can represent exactly (capabilities), what each of its
// safety claims rests on (assurance), and the operations the core calls (encodeArguments, rewrite,
// authorizeRead, readUrl). The core never branches on a protocol; adding one is adding an adapter that
// passes tests/adapter-conformance.test.js.

// What each adapter can represent exactly. A value it cannot represent is refused, never approximated.
export const ADAPTER_CAPABILITIES = Object.freeze({
  'postgrest-rpc': Object.freeze({
    // PostgREST reads GET arguments from the query string, where every value is text. Its documentation
    // gives no query-string form for SQL NULL; omitting the argument applies the function's DEFAULT, which a
    // client cannot see. Sending the POST instead is READ WRITE for VOLATILE functions, and Prefer: tx=rollback
    // is off unless the server enables db-tx-end and is silently ignored otherwise. So no exact, verifiable
    // form exists, and a call with a null argument is not observed.
    nullArguments: 'unsupported',
    numbers: 'exact-source-text',
    arrays: 'scalar-elements-without-separators'
  })
});

const MAX_BACKENDS = 10;
const MAX_FUNCTIONS = 200;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const SAFE_BASE_PATH = /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const METHOD_OVERRIDE_HEADERS = ['x-http-method-override', 'x-http-method', 'x-method-override'];
// Query parameters PostgREST reads as result modifiers or filter trees. An argument with one of these
// names could be read as something other than an argument, so it is refused (conservative).
const RESERVED_QUERY_NAMES = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'and', 'or']);
// A number is forwarded only as plain decimal text, so the server parses exactly what the page sent.
const PLAIN_NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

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

function identifierList(value, where, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_FUNCTIONS) throw policyError(where + ': ' + field + ' must be a list of at most ' + MAX_FUNCTIONS + ' names.');
  const names = value.map(String);
  if (names.some(name => !IDENTIFIER.test(name))) throw policyError(where + ': ' + field + ' names must be plain identifiers (no wildcards).');
  return [...new Set(names)];
}

/**
 * Optional `readOnlyBackends` in a witness-write-allowlist.v1 file. Files without it parse to [];
 * readers that only know `entries` ignore it. `functions` are RPC reads; `tables` can only be read with
 * GET (business-truth observations), never written.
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
    const functions = identifierList(entry.functions, where, 'functions');
    const tables = identifierList(entry.tables, where, 'tables');
    if (!functions.length && !tables.length) throw policyError(where + ': declare at least one function or table.');
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) throw policyError(where + ': a reason is required.');
    return Object.freeze({adapter: entry.adapter, origin, basePath, functions: Object.freeze(functions), tables: Object.freeze(tables), reason: entry.reason.trim().slice(0, 200)});
  }));
}

// One value as query-string text, or the reason it has no exact query-string form. `source` is the
// number's text as the page wrote it, when known.
function queryValue(value, source) {
  if (value === null) return {reason: 'read-only-argument-null'};
  // The text "null" is not documented as plain text in a PostgREST query string either, so it is not sent.
  if (typeof value === 'string' && /^null$/i.test(value)) return {reason: 'read-only-argument-null-text'};
  if (typeof value === 'string' || typeof value === 'boolean') return {text: String(value)};
  if (typeof value === 'number') {
    const text = typeof source === 'string' ? source : (Number.isSafeInteger(value) || !Number.isInteger(value)) ? String(value) : null;
    return text && PLAIN_NUMBER.test(text) ? {text} : {reason: 'read-only-argument-number-inexact'};
  }
  return {reason: 'read-only-argument-not-scalar'};
}

// Array elements go inside a PostgreSQL array literal, where an unquoted NULL is SQL NULL and commas,
// braces, quotes, backslashes and spaces change the structure. Such elements are refused.
function arrayElement(value, source) {
  if (typeof value === 'string') {
    if (!value.length || /[{},"\\\s]/.test(value)) return {reason: 'read-only-argument-not-scalar'};
    if (/^null$/i.test(value)) return {reason: 'read-only-argument-null'};
    return {text: value};
  }
  if (typeof value === 'boolean' || typeof value === 'number') return queryValue(value, source);
  if (value === null) return {reason: 'read-only-argument-null'};
  return {reason: 'read-only-argument-not-scalar'};
}

/**
 * Encode RPC arguments as GET query parameters, exactly or not at all. `sources` maps an argument name (or
 * name/index for array elements) to the number's original text. Returns {params:[[name,text],...]} or {reason}.
 */
export function encodeRpcArguments(args = {}, {sources = new Map()} = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {reason: 'read-only-body-not-object'};
  const params = [];
  for (const [name, value] of Object.entries(args)) {
    if (!IDENTIFIER.test(name)) return {reason: 'read-only-argument-name', argument: name};
    if (RESERVED_QUERY_NAMES.has(name.toLowerCase())) return {reason: 'read-only-argument-name-reserved', argument: name};
    if (Array.isArray(value)) {
      const items = [];
      for (const [index, item] of value.entries()) {
        const encoded = arrayElement(item, sources.get(name + '/' + index));
        if (encoded.reason) return {reason: encoded.reason, argument: name};
        items.push(encoded.text);
      }
      params.push([name, '{' + items.join(',') + '}']);
      continue;
    }
    const encoded = queryValue(value, sources.get(name));
    if (encoded.reason) return {reason: encoded.reason, argument: name};
    params.push([name, encoded.text]);
  }
  return {params};
}

// Names of the top-level object's keys, in order, from the raw JSON text (JSON.parse keeps only the last
// of duplicated keys, and a server might keep the first).
function topLevelKeys(text) {
  const keys = [];
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (depth === 1) {
        let k = j + 1;
        while (/\s/.test(text[k] || '')) k += 1;
        if (text[k] === ':') { try { keys.push(JSON.parse(text.slice(i, j + 1))); } catch {} }
      }
      i = j;
    } else if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') depth -= 1;
  }
  return keys;
}

// Parse a JSON body, recording each top-level number's (and array element's) original text.
function parseArguments(text) {
  const holders = new WeakMap();
  let root;
  try {
    root = JSON.parse(text, function (key, value, context) {
      if (typeof value === 'number' && context && typeof context.source === 'string') {
        if (!holders.has(this)) holders.set(this, new Map());
        holders.get(this).set(key, context.source);
      }
      return value;
    });
  } catch { return {reason: 'read-only-body-not-json'}; }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return {reason: 'read-only-body-not-object'};
  const keys = topLevelKeys(text);
  if (new Set(keys).size !== keys.length) return {reason: 'read-only-body-duplicate-key'};
  const sources = new Map();
  for (const [name, value] of Object.entries(root)) {
    const own = holders.get(root)?.get(name);
    if (own !== undefined) sources.set(name, own);
    if (Array.isArray(value)) for (const [index, source] of holders.get(value) || []) sources.set(name + '/' + index, source);
  }
  return {args: root, sources};
}

// A POST to a declared PostgREST backend: a refusal, or the same call as GET.
function postgrestRewrite(backend, target, {postData = null, headers = {}, bodyUnavailable = false, maxBodyBytes = 64 * 1024} = {}) {
  const operation = {semantics: 'unknown', origin: backend.origin, adapter: backend.adapter};
  const prefix = backend.basePath + '/rpc/';
  if (!target.pathname.startsWith(prefix)) return {allowed: false, reason: 'read-only-backend-not-rpc', operation};
  const functionName = target.pathname.slice(prefix.length);
  const refuse = (reason) => ({allowed: false, reason, operation: {...operation, functionName}});
  if (!IDENTIFIER.test(functionName) || !backend.functions.includes(functionName)) return refuse('read-only-function-not-declared');
  if (bodyUnavailable) return refuse('body-not-inspectable');
  const lower = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  if (METHOD_OVERRIDE_HEADERS.some(h => h in lower) || target.searchParams.has('_method')) return refuse('method-override');
  // Prefer: tx=commit asks for a writable outcome; params=single-object changes how the body is read.
  if (/\b(?:tx|params)\s*=/i.test(lower.prefer || '')) return refuse('read-only-prefer-unsupported');
  const text = typeof postData === 'string' ? postData : '';
  if (Buffer.byteLength(text) > maxBodyBytes) return refuse('body-too-large');
  let parsed = {args: {}, sources: new Map()};
  if (text.trim()) {
    if (lower['content-type'] && !/json/i.test(lower['content-type'])) return refuse('read-only-body-not-json');
    parsed = parseArguments(text);
    if (parsed.reason) return refuse(parsed.reason);
  }
  const encoded = encodeRpcArguments(parsed.args, {sources: parsed.sources});
  if (encoded.reason) return {...refuse(encoded.reason), argument: encoded.argument};
  const rewritten = new URL(target.href);
  for (const [name, value] of encoded.params) {
    if (rewritten.searchParams.has(name)) return refuse('read-only-argument-conflict');
    rewritten.searchParams.set(name, value);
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

// A GET/HEAD observation of a declared PostgREST backend: only a declared function or table.
function postgrestAuthorizeRead(backend, target, method = 'GET') {
  const base = {origin: backend.origin, adapter: backend.adapter};
  if (!['GET', 'HEAD'].includes(String(method).toUpperCase())) return {authorized: false, reason: 'backend_method_not_read_only', operation: base};
  const prefix = backend.basePath + '/';
  if (!target.pathname.startsWith(prefix)) return {authorized: false, reason: 'backend_operation_not_authorized', operation: base};
  const rest = target.pathname.slice(prefix.length);
  const rpc = rest.startsWith('rpc/') ? rest.slice(4) : null;
  if (rpc !== null) {
    if (!IDENTIFIER.test(rpc) || !backend.functions.includes(rpc)) return {authorized: false, reason: 'backend_operation_not_authorized', operation: {...base, functionName: rpc}};
    return {authorized: true, operation: {...base, functionName: rpc, semantics: 'read', basis: 'owner-declared-read-function', enforcement: 'postgrest-get-read-only-transaction'}};
  }
  if (!IDENTIFIER.test(rest) || !backend.tables.includes(rest)) return {authorized: false, reason: 'backend_operation_not_authorized', operation: {...base, table: rest}};
  return {authorized: true, operation: {...base, table: rest, semantics: 'read', basis: 'owner-declared-table', enforcement: 'postgrest-get-read-only-transaction'}};
}

// URL of a declared RPC read, or a refusal. Shares the encoder (and its exactness rules) with the rewrite.
function postgrestReadUrl(backend, {function: functionName, args = {}} = {}) {
  if (!IDENTIFIER.test(String(functionName || '')) || !backend.functions.includes(functionName)) return {reason: 'backend_operation_not_authorized'};
  const encoded = encodeRpcArguments(args);
  if (encoded.reason) return {reason: 'backend_argument_not_representable', detail: encoded.reason, argument: encoded.argument};
  const url = new URL(backend.origin + backend.basePath + '/rpc/' + functionName);
  for (const [name, value] of encoded.params) url.searchParams.set(name, value);
  return {url: url.href};
}

// What each PostgREST safety claim rests on. 'protocol-documented' is a guarantee of PostgREST itself;
// it holds only if the origin really is PostgREST, which WITNESS cannot establish without sending an
// operation the owner did not declare, so identity stays an owner-declared, unverified prerequisite.
const POSTGREST_ASSURANCE = Object.freeze({
  readOnlyEnforcement: Object.freeze({level: 'protocol-documented', basis: 'PostgREST runs GET and HEAD in a READ ONLY transaction; a function that writes fails instead of writing.', source: 'https://github.com/PostgREST/postgrest/blob/main/docs/references/transactions.rst', holdsIf: 'backendIdentity'}),
  backendIdentity: Object.freeze({level: 'owner-declared-unverified', basis: 'The owner declares the origin as PostgREST. A Server: postgrest/<version> response header, when visible, is self-reported and can be removed by a proxy.', toVerify: 'Owner confirmation of the provider project and environment, outside WITNESS.'}),
  operationSemantics: Object.freeze({level: 'owner-declared-unverified', basis: 'The owner lists which functions and tables are reads. A wrong entry is caught by the read-only transaction, not by the list.'})
});

/** Adapter for PostgREST (Supabase REST and RPC). */
export const POSTGREST_RPC_ADAPTER = Object.freeze({
  id: 'postgrest-rpc',
  version: 1,
  capabilities: ADAPTER_CAPABILITIES['postgrest-rpc'],
  assurance: POSTGREST_ASSURANCE,
  encodeArguments: encodeRpcArguments,
  rewrite: postgrestRewrite,
  authorizeRead: postgrestAuthorizeRead,
  readUrl: postgrestReadUrl,
  // Passive identity evidence from a response WITNESS already received; never a reason to send a request.
  identityFromResponse: (headers = {}) => { const server = String(headers.server || ''); return /^postgrest\//i.test(server) ? {selfReported: server.slice(0, 40)} : null; }
});

export const ADAPTERS = Object.freeze({'postgrest-rpc': POSTGREST_RPC_ADAPTER});
export const READ_ONLY_ADAPTERS = Object.freeze(Object.keys(ADAPTERS));
export const adapterFor = (backend) => ADAPTERS[backend?.adapter] || null;

function backendAt(url, backends) {
  let target;
  try { target = new URL(url); } catch { return null; }
  const backend = backends.find(b => b.origin === target.origin);
  return backend && adapterFor(backend) ? {backend, target, adapter: adapterFor(backend)} : null;
}

/**
 * Decide a POST to a declared read-only backend. Returns null when no backend applies, a refusal
 * ({allowed:false, reason}), or {allowed:true, reason:'read-only-rewrite', rewrite:{method,url,headers}}.
 */
export function readOnlyRewrite(request = {}, backends = []) {
  if (String(request.method || '').toUpperCase() !== 'POST' || !backends.length) return null;
  const at = backendAt(request.url, backends);
  return at ? at.adapter.rewrite(at.backend, at.target, request) : null;
}

/**
 * Authorize a GET/HEAD observation (a business-truth read) against declared read-only backends.
 * Returns null when the URL is not on a declared backend (existing rules apply), a refusal
 * ({authorized:false, reason}), or {authorized:true, operation} for a declared operation.
 */
export function authorizeBackendRead({method = 'GET', url} = {}, backends = []) {
  const at = backendAt(url, backends);
  return at ? at.adapter.authorizeRead(at.backend, at.target, method) : null;
}

/** URL of a declared backend read, or a refusal ({reason, detail?, argument?}). */
export function backendRpcUrl({backend: origin, ...call} = {}, backends = []) {
  const backend = backends.find(b => b.origin === origin);
  if (!backend || !adapterFor(backend)) return {reason: 'backend_not_declared'};
  return adapterFor(backend).readUrl(backend, call);
}
