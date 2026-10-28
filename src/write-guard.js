import fs from 'node:fs/promises';

// Network write guard (enforce mode). While WITNESS drives a browser, every request whose
// method is not GET, HEAD or OPTIONS is aborted unless an owner-supplied allowlist entry
// marks it as a read-style request on the authorized origin (for example a search POST or a
// GraphQL query). This holds for page-load scripts, clicks, beacons and form submissions,
// so a misleading button label cannot cause a write. WebSockets are not covered.

export const WRITE_ALLOWLIST_SCHEMA = 'witness-write-allowlist.v1';
export const SAFE_REQUEST_METHODS = Object.freeze(['GET', 'HEAD', 'OPTIONS']);
export const MAX_INSPECTED_BODY_BYTES = 64 * 1024;
const MAX_ALLOWLIST_ENTRIES = 100;

function guardError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// Allowlist entries are POST-only, path-scoped and apply only to the authorized origin.
// PUT, PATCH and DELETE can never be allowlisted.
export function parseWriteAllowlist(value) {
  if (value === null || value === undefined) return Object.freeze([]);
  if (!value || value.schema !== WRITE_ALLOWLIST_SCHEMA || !Array.isArray(value.entries)) {
    throw guardError('WRITE_ALLOWLIST_INVALID', 'Write allowlist must be a ' + WRITE_ALLOWLIST_SCHEMA + ' object with an entries array.');
  }
  if (value.entries.length > MAX_ALLOWLIST_ENTRIES) throw guardError('WRITE_ALLOWLIST_INVALID', 'Write allowlist has more than ' + MAX_ALLOWLIST_ENTRIES + ' entries.');
  return Object.freeze(value.entries.map((entry, index) => {
    const where = 'Write allowlist entry ' + index;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw guardError('WRITE_ALLOWLIST_INVALID', where + ' must be an object.');
    if (entry.method !== 'POST') throw guardError('WRITE_ALLOWLIST_INVALID', where + ': only POST can be allowlisted.');
    const path = String(entry.path || '');
    if (!/^\/[A-Za-z0-9._~!$&'()+,;=:@%/-]*(\/\*)?$/.test(path) || path.includes('..') || path.includes('*') && !path.endsWith('/*')) {
      throw guardError('WRITE_ALLOWLIST_INVALID', where + ': path must be an absolute path, optionally ending in /*.');
    }
    if (entry.graphql !== undefined && entry.graphql !== null && entry.graphql !== 'query-only') throw guardError('WRITE_ALLOWLIST_INVALID', where + ': graphql must be "query-only" when set.');
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) throw guardError('WRITE_ALLOWLIST_INVALID', where + ': a reason is required.');
    return Object.freeze({method: 'POST', path, graphql: entry.graphql || null, reason: entry.reason.trim().slice(0, 200)});
  }));
}

export async function readWriteAllowlist(file) {
  if (!file) return Object.freeze([]);
  const raw = await fs.readFile(file, 'utf8');
  if (Buffer.byteLength(raw) > 256 * 1024) throw guardError('WRITE_ALLOWLIST_INVALID', 'Write allowlist file is too large.');
  return parseWriteAllowlist(JSON.parse(raw));
}

function pathMatches(entryPath, pathname) {
  if (entryPath.endsWith('/*')) {
    const prefix = entryPath.slice(0, -1);
    return pathname.startsWith(prefix) && pathname.length > prefix.length;
  }
  return pathname === entryPath;
}

// Removes string literals and comments so that "mutation" inside a value or comment does
// not count, and so that a mutation hidden in a comment-free string is still seen.
function graphqlOperationText(query) {
  return String(query).replace(/#[^\n\r]*/g, ' ').replace(/"""[\s\S]*?"""/g, ' ').replace(/"(?:\\.|[^"\\])*"/g, ' ');
}

// True only when every operation in the body is a GraphQL query with visible query text.
// Persisted queries (hash only), mutations, subscriptions and unparsable bodies are not.
export function isGraphqlQueryOnly(postData, contentType = '') {
  if (typeof postData !== 'string' || !postData.trim() || Buffer.byteLength(postData) > MAX_INSPECTED_BODY_BYTES) return false;
  let queries;
  if (/application\/graphql/i.test(contentType)) {
    queries = [postData];
  } else {
    let body;
    try { body = JSON.parse(postData); } catch { return false; }
    const operations = Array.isArray(body) ? body : [body];
    if (!operations.length) return false;
    queries = operations.map((operation) => (operation && typeof operation === 'object' ? operation.query : null));
  }
  return queries.every((query) => typeof query === 'string' && query.trim() && !/\b(?:mutation|subscription)\b/.test(graphqlOperationText(query)));
}

export function evaluateRequest({method, url, postData = null, contentType = ''} = {}, {allowedOrigin, allowlist = []} = {}) {
  const verb = String(method || 'GET').toUpperCase();
  if (SAFE_REQUEST_METHODS.includes(verb)) return {allowed: true, reason: 'safe-method'};
  let target;
  try { target = new URL(url); } catch { return {allowed: false, reason: 'unparsable-url'}; }
  if (target.origin !== allowedOrigin) return {allowed: false, reason: 'write-to-other-origin'};
  if (verb !== 'POST') return {allowed: false, reason: 'write-method'};
  const entry = allowlist.find((candidate) => pathMatches(candidate.path, target.pathname));
  if (!entry) return {allowed: false, reason: 'write-not-allowlisted'};
  if (entry.graphql === 'query-only' && !isGraphqlQueryOnly(postData, contentType)) return {allowed: false, reason: 'graphql-not-query-only'};
  return {allowed: true, reason: 'allowlisted-read-post', allowlistPath: entry.path};
}

// Installs the guard on a browser context that supports route interception (Playwright, or
// the native CDP runtime's Fetch-based route). Without interception the scan must not run.
export async function installWriteGuard(context, {allowedOrigin, allowlist = [], onBlocked = () => {}, onAllowed = () => {}} = {}) {
  if (!context || typeof context.route !== 'function') {
    throw guardError('WRITE_GUARD_UNAVAILABLE', 'This browser runtime cannot intercept requests, so the network write guard cannot run. The scan was not started.');
  }
  await context.route('**/*', async (route) => {
    const request = route.request();
    let decision;
    try {
      const headers = request.headers?.() || {};
      decision = evaluateRequest({method: request.method(), url: request.url(), postData: request.postData?.() ?? null, contentType: headers['content-type'] || ''}, {allowedOrigin, allowlist});
    } catch {
      decision = {allowed: false, reason: 'guard-error'};
    }
    const record = {method: request.method(), url: request.url(), resourceType: request.resourceType?.() || null, reason: decision.reason};
    try {
      if (decision.allowed) {
        if (decision.reason !== 'safe-method') onAllowed(record);
        await route.continue();
      } else {
        onBlocked(record);
        await route.abort('blockedbyclient');
      }
    } catch {
      // The page or context closed while the request was paused; nothing was sent.
    }
  });
}
