import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { negationOfMatch, withLineBreaks } from './ui-claims.js';
import { authorizeBackendRead, backendRpcUrl } from './operation-safety.js';
import { classifyObservation } from './outcomes.js';

const SAFE_METHODS = new Set(['GET','HEAD']);
const MAX_RESPONSE_BYTES = 128 * 1024;
const SENSITIVE_KEY = /(authorization|cookie|set-cookie|x[-_]?api[-_]?key|api[-_]?key|token|access[-_]?token|refresh[-_]?token|aws[-_]?access[-_]?key[-_]?id|aws[-_]?secret[-_]?access[-_]?key|aws[-_]?session[-_]?token|password|secret)/i;

function pathOf(url='') { try { return new URL(url).pathname; } catch { return String(url || ''); } }
function matches(value, pattern) {
  if (!pattern) return true;
  try { return new RegExp(pattern, 'i').test(String(value || '')); } catch { return String(value || '').toLowerCase().includes(String(pattern).toLowerCase()); }
}
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}
function sha256(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
function asArray(value) { return value == null ? [] : Array.isArray(value) ? value : [value]; }
function getPath(value, expression='') {
  const parts = String(expression).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur = value;
  for (const part of parts) {
    if (cur == null || !(part in Object(cur))) return { found:false, value:undefined };
    cur = cur[part];
  }
  return { found:true, value:cur };
}
function sameValue(actual, expected) { return canonical(actual) === canonical(expected); }
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v)]));
  }
  return value;
}

function redactScalarIfSensitivePath(value, path) {
  if (!path) return value;
  const segments = path.split('.');
  const lastSegment = segments[segments.length - 1];
  if (SENSITIVE_KEY.test(lastSegment)) return '[REDACTED]';
  return value;
}

function originOf(value='') {
  const parsed = new URL(String(value));
  if (!['http:','https:'].includes(parsed.protocol)) throw new Error('Business-truth origin must use http or https.');
  if (parsed.username || parsed.password) throw new Error('Business-truth origin must not embed credentials.');
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('Business-truth allowedOrigins must contain origins only.');
  return parsed.origin;
}

function envHeadersOf(observation={}) {
  const raw = observation.headersFromEnv ?? {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Business-truth headersFromEnv must be an object.');
  return Object.fromEntries(Object.entries(raw).map(([header, envName]) => {
    if (!/^[!#$%&'*+.^_|~0-9A-Za-z-]+$/.test(String(header))) throw new Error('Business-truth header name is invalid.');
    if (!/^[A-Z_][A-Z0-9_]*$/i.test(String(envName || ''))) throw new Error('Business-truth header ' + header + ' must reference a valid environment variable name.');
    return [header, String(envName)];
  }));
}

function observationPolicy(check) {
  const source = check?.api?.observation || {};
  const mode = String(source.mode || 'same-origin').toLowerCase();
  if (!['same-origin', 'cross-origin'].includes(mode)) throw new Error('Unsupported business-truth observation mode: ' + mode + '.');
  const allowedOrigins = Array.from(new Set(asArray(source.allowedOrigins).map(originOf)));
  if (mode === 'cross-origin' && !allowedOrigins.length) {
    throw new Error('Business-truth check ' + (check?.id || 'unknown') + ' must explicitly allow at least one cross-origin origin.');
  }
  const headersFromEnv = envHeadersOf(source);
  return {
    mode,
    allowedOrigins,
    headersFromEnv,
    credentials: mode === 'cross-origin' ? 'omit' : String(source.credentials || 'include')
  };
}

export function loadBusinessTruthContractsObject(doc) {
  if (!doc || doc.schema !== 'witness-business-truth.v1') throw new Error('Unsupported WITNESS business-truth schema.');
  if (!Array.isArray(doc.checks)) throw new Error('Business-truth file must contain a checks array.');
  for (const check of doc.checks) {
    if (!check?.id || !(check?.api?.path || check?.api?.rpc)) throw new Error('Each business-truth check requires id and api.path (or api.rpc).');
    const method = String(check.api.method || 'GET').toUpperCase();
    if (!SAFE_METHODS.has(method)) throw new Error('Business-truth check ' + check.id + ' uses a non-read-only method: ' + method + '.');
    const policy = observationPolicy(check);
    // api.rpc reads a function on a declared read-only backend. The check must name that origin itself as an
    // allowed cross-origin observation; the backend declaration (write policy) must also list the function.
    if (check.api.rpc) {
      const rpc = check.api.rpc;
      if (check.api.path) throw new Error('Business-truth check ' + check.id + ' must use either api.path or api.rpc, not both.');
      if (!rpc || typeof rpc !== 'object' || typeof rpc.function !== 'string' || (rpc.args !== undefined && (typeof rpc.args !== 'object' || rpc.args === null || Array.isArray(rpc.args)))) {
        throw new Error('Business-truth check ' + check.id + ': api.rpc needs backend, function and an optional args object.');
      }
      if (policy.mode !== 'cross-origin' || !policy.allowedOrigins.includes(originOf(rpc.backend))) {
        throw new Error('Business-truth check ' + check.id + ': api.rpc requires observation.mode=cross-origin with the backend origin in allowedOrigins.');
      }
    }
  }
  for (const check of doc.checks) validateClaimAssertions(check);
  return doc.checks;
}

// equalsClaim: a state field must equal the number the page showed in a named group of browser.successPattern.
// The number format is declared (claimFormat), never guessed.
function validateClaimAssertions(check) {
  for (const assertion of asArray(check.state?.assertions || check.api?.assertions)) {
    if (assertion?.equalsClaim === undefined) {
      if (assertion?.claimFormat !== undefined) throw new Error('Business-truth check ' + check.id + ': claimFormat applies only to an equalsClaim assertion.');
      continue;
    }
    const name = String(assertion.equalsClaim);
    const where = 'Business-truth check ' + check.id + ', assertion ' + assertion.path + ': ';
    if (assertion.equals !== undefined || assertion.oneOf !== undefined || assertion.notEquals !== undefined) throw new Error(where + 'use equalsClaim or equals/oneOf/notEquals, not both.');
    const pattern = String(check.browser?.successPattern || '');
    try { new RegExp(pattern); } catch { throw new Error(where + 'browser.successPattern is not a valid regular expression.'); }
    if (!/^[A-Za-z_$][\w$]*$/.test(name) || !pattern.includes('(?<' + name + '>')) throw new Error(where + 'equalsClaim must name a group of browser.successPattern, written (?<' + name + '>...).');
    const problem = claimFormatProblem(assertion.claimFormat);
    if (problem) throw new Error(where + problem + '.');
  }
}

const CLAIM_DECIMALS = new Set(['.', ',']);
const CLAIM_THOUSANDS = new Set(['', ',', '.', ' ', "'"]);
function claimFormatProblem(format) {
  if (format == null) return null;
  if (typeof format !== 'object' || Array.isArray(format)) return 'claimFormat must be an object';
  const decimal = format.decimal ?? '.';
  const thousands = format.thousands ?? '';
  if (!CLAIM_DECIMALS.has(decimal)) return 'claimFormat.decimal must be "." or ","';
  if (!CLAIM_THOUSANDS.has(thousands) || thousands === decimal) return 'claimFormat.thousands must be "", ",", ".", " " or "\'" and differ from the decimal separator';
  const minor = format.minorUnits ?? 0;
  if (!Number.isInteger(minor) || minor < 0 || minor > 4) return 'claimFormat.minorUnits must be an integer from 0 to 4';
  return null;
}

// The shown text as {value, decimals}, or null when it is not a plain number in the declared format.
function claimNumber(raw, format = {}) {
  const esc = (s) => s.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
  const decimal = format?.decimal ?? '.';
  const thousands = format?.thousands ?? '';
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim().replace(/^[−–]/, '-');
  const whole = thousands ? `\\d{1,3}(?:${esc(thousands)}\\d{3})+|\\d+` : '\\d+';
  const m = new RegExp(`^(-?)(${whole})(?:${esc(decimal)}(\\d+))?$`).exec(text);
  if (!m) return null;
  const value = Number(m[1] + (thousands ? m[2].split(thousands).join('') : m[2]) + (m[3] ? '.' + m[3] : ''));
  return Number.isFinite(value) ? { value, decimals: m[3] ? m[3].length : 0 } : null;
}

// Every value the page shows for the named groups of the claim pattern (first 50 matches).
function claimGroupsOf(text, pattern) {
  if (!pattern) return [];
  let re;
  try { re = new RegExp(pattern, 'gi'); } catch { return []; }
  const out = [];
  for (const m of String(text || '').matchAll(re)) { if (m.groups) out.push(m.groups); if (out.length >= 50) break; }
  return out;
}

// {ok, shown, problem}: a problem means the values could not be compared exactly, which decides nothing.
function compareWithClaim(observed, assertion, groups) {
  const shownTexts = [...new Set(groups.map(g => g?.[String(assertion.equalsClaim)]).filter(v => v !== undefined && v !== null && v !== ''))];
  if (!shownTexts.length) return { ok: false, problem: 'claim_value_not_captured' };
  const parsed = shownTexts.map(v => claimNumber(v, assertion.claimFormat));
  if (parsed.some(p => !p)) return { ok: false, problem: 'claim_value_not_numeric' };
  const values = [...new Set(parsed.map(p => p.value))];
  if (values.length > 1) return { ok: false, problem: 'claim_value_ambiguous' };
  const shown = values[0];
  if (!observed.found) return { ok: false, shown };
  const raw = typeof observed.value === 'string' && /^\s*-?\d+(?:\.\d+)?\s*$/.test(observed.value) ? Number(observed.value) : observed.value;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return { ok: false, shown, problem: 'state_value_not_numeric' };
  const state = raw / 10 ** (assertion.claimFormat?.minorUnits ?? 0);
  // They agree when the state value rounds to the shown number at the precision the page shows it.
  const decimals = Math.min(...parsed.map(p => p.decimals));
  const tolerance = 0.5 * 10 ** -decimals + 8 * Number.EPSILON * Math.max(1, Math.abs(state), Math.abs(shown));
  return { ok: Math.abs(state - shown) <= tolerance, shown };
}

export async function loadBusinessTruthContracts(file) {
  return loadBusinessTruthContractsObject(JSON.parse(await fs.readFile(path.resolve(file), 'utf8')));
}

export function checkApplies(check, { page=null, after=null, action=null } = {}) {
  const target = after || page || {};
  const url = String(target.url || page?.url || '');
  if (!url) return false;
  if (!matches(pathOf(url), check.when?.pathPattern)) return false;
  if (check.when?.actionTextPattern) {
    const label = String(action?.text || action?.aria || action?.label || '');
    if (!matches(label, check.when.actionTextPattern)) return false;
  }
  if (check.personas && !asArray(check.personas).includes(page?.persona)) return false;
  return true;
}

/**
 * The claims of the checks that apply here, as readiness expectations: {id, met(text)}. A claim is met when
 * the text shows it the way evaluateBusinessTruthObservation reads it (successPattern, or every mustContain).
 */
export function claimExpectations(checks = [], { url = '', persona = null, action = null } = {}) {
  return asArray(checks)
    .filter(check => (check.browser?.successPattern || asArray(check.browser?.mustContain).length) && checkApplies(check, { page:{ url, persona }, after:{ url }, action }))
    .map(check => ({
      id: check.id,
      met: check.browser?.successPattern
        ? (text) => matches(text, check.browser.successPattern)
        : (text) => asArray(check.browser.mustContain).every(v => String(text).toLowerCase().includes(String(v).toLowerCase()))
    }));
}

// A check that makes a browser claim without when.pathPattern runs on every visited page,
// so evaluateBusinessTruthObservation never confirms a contradiction for it.
export function businessTruthScopeWarnings(checks = []) {
  return asArray(checks)
    .filter(check => (check?.browser?.successPattern || asArray(check?.browser?.mustContain).length) && !check?.when?.pathPattern)
    .map(check => ({
      code: 'BUSINESS-TRUTH-SCOPE-UNBOUNDED',
      checkId: check.id,
      message: `Business-truth check "${check.id}" has no when.pathPattern. It runs on every visited page and can report CONSISTENT or INCONCLUSIVE, but never a confirmed contradiction. Add when.pathPattern to scope it.`
    }));
}

// Statuses that show the observer could not read the business state, not that the state disagrees.
const AUTH_FAILURE_STATUSES = new Set([401, 403, 407]);
const UNAVAILABLE_STATUSES = new Set([408, 425, 429]);

// Returns a reason when the API observation cannot support a confirmed contradiction, or null.
function apiEvidenceProblem(api, { expectedStatus, statusOk, needsBody }) {
  const status = Number(api?.status);
  if (!Number.isFinite(status) || status === 0) return 'api_status_0_opaque_or_redirected';
  if (!statusOk) {
    if (status >= 300 && status < 400) return 'api_redirected';
    if (AUTH_FAILURE_STATUSES.has(status)) return 'api_auth_failure';
    // 405: the read was refused (a read-only backend refusing a function that writes). Nothing was read.
    if (status === 405) return 'api_read_refused';
    if (UNAVAILABLE_STATUSES.has(status) || status >= 500) return 'api_unavailable';
    return null;
  }
  if (needsBody && api?.truncated) return 'api_body_truncated';
  if (needsBody && !api?.jsonValid) return 'api_body_not_json';
  return null;
}

// What negates a matched success claim ("unsuccessful", "was not completed"), or null. Any negated match
// makes the claim ambiguous, so it can be neither confirmed nor contradicted. Matches are found in the flat
// text; negation is read in the same text with its rendered line breaks, so a word on another line (a cart
// count "0" in the toolbar above a product card) does not negate the claim.
function claimNegation(text, patterns, isRegex, lineBreaks) {
  const lined = withLineBreaks(text, lineBreaks);
  const literal = value => new RegExp(String(value).replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'), 'gi');
  for (const pattern of patterns) {
    let re;
    try { re = isRegex ? new RegExp(pattern, 'gi') : literal(pattern); } catch { re = literal(pattern); }
    for (const m of String(text).matchAll(re)) {
      if (!m[0]) continue;
      const by = negationOfMatch(lined, m.index);
      if (by) return by;
    }
  }
  return null;
}

export function evaluateBusinessTruthObservation(check, { browser, api, readiness = null } = {}) {
  const observationConfig = observationPolicy(check);
  const visibleText = String(browser?.text || '');
  const mustContain = asArray(check.browser?.mustContain);
  const mustNotContain = asArray(check.browser?.mustNotContain);
  const visibleContains = mustContain.filter(v => visibleText.toLowerCase().includes(String(v).toLowerCase()));
  const visibleMissing = mustContain.filter(v => !visibleText.toLowerCase().includes(String(v).toLowerCase()));
  const visibleForbidden = mustNotContain.filter(v => visibleText.toLowerCase().includes(String(v).toLowerCase()));
  const browserClaimedSuccess = check.browser?.successPattern ? matches(visibleText, check.browser.successPattern) : Boolean(visibleContains.length && !visibleMissing.length);
  const claimNegatedBy = browserClaimedSuccess ? claimNegation(visibleText, check.browser?.successPattern ? [check.browser.successPattern] : visibleContains, Boolean(check.browser?.successPattern), browser?.lineBreaks) : null;

  const apiAssertions = asArray(check.state?.assertions || check.api?.assertions);
  // Values the page showed, for assertions that compare the state with them (equalsClaim).
  const claimGroups = apiAssertions.some(a => a?.equalsClaim !== undefined) ? claimGroupsOf(visibleText, check.browser?.successPattern) : [];
  const assertionResults = apiAssertions.map(assertion => {
    const observed = getPath(api?.json, assertion.path);
    if (assertion.equalsClaim !== undefined) {
      const compared = compareWithClaim(observed, assertion, claimGroups);
      return {
        path: assertion.path,
        expected: { equalsClaim: String(assertion.equalsClaim), ...(compared.shown !== undefined ? { shown: compared.shown } : {}), ...(assertion.claimFormat?.minorUnits ? { minorUnits: assertion.claimFormat.minorUnits } : {}) },
        found: observed.found,
        observed: observed.found ? redact(observed.value) : null,
        ok: compared.ok === true,
        ...(compared.problem ? { problem: compared.problem } : {})
      };
    }
    const ok = observed.found && (assertion.equals === undefined ? true : sameValue(observed.value, assertion.equals)) &&
      (assertion.oneOf ? assertion.oneOf.some(v => sameValue(observed.value, v)) : true) &&
      (assertion.notEquals === undefined ? true : !sameValue(observed.value, assertion.notEquals));
    const redactedObserved = observed.found ? (
      typeof observed.value === 'object' && observed.value !== null
        ? redact(observed.value)
        : redactScalarIfSensitivePath(observed.value, assertion.path)
    ) : null;
    return {
      path: assertion.path,
      expected: assertion.equals !== undefined ? { equals: redact(assertion.equals) } : assertion.oneOf ? { oneOf: assertion.oneOf.map(redact) } : assertion.notEquals !== undefined ? { notEquals: redact(assertion.notEquals) } : {},
      found: observed.found,
      observed: redactedObserved,
      ok
    };
  });
  const expectedStatus = check.api.expectStatus ?? check.api.status;
  const observedStatus = Number(api?.status);
  const statusOk = observedStatus !== 0 && (expectedStatus == null ? observedStatus >= 200 && observedStatus < 300 : observedStatus === Number(expectedStatus));
  const evidenceProblem = apiEvidenceProblem(api, { expectedStatus, statusOk, needsBody: apiAssertions.length > 0 });
  const apiOk = !evidenceProblem && statusOk && assertionResults.every(r => r.ok);
  // A shown value that cannot be compared exactly (ambiguous, not a number in the declared format) decides nothing.
  const claimValueProblem = assertionResults.find(r => r.problem)?.problem || null;

  const findingRequested = Boolean(check.browser?.successPattern || mustContain.length);
  // Forbidden text next to the success claim makes the claim ambiguous, so it cannot be confirmed either way.
  const claimEstablished = browserClaimedSuccess && visibleForbidden.length === 0 && !claimNegatedBy;
  // An unscoped check runs on every visited page, so a matching claim may belong to a different flow or entity.
  const scopeBounded = Boolean(check.when?.pathPattern);
  const disagreement = browserClaimedSuccess && !evidenceProblem && !claimValueProblem && !apiOk;
  const contradiction = disagreement && claimEstablished && scopeBounded;
  const consistent = !evidenceProblem && !claimValueProblem && (findingRequested ? (claimEstablished && apiOk) : apiOk && visibleForbidden.length === 0);
  const verdict = contradiction ? 'CONTRADICTION' : consistent ? 'CONSISTENT' : 'INCONCLUSIVE';
  const inconclusiveReason = verdict !== 'INCONCLUSIVE' ? null
    : evidenceProblem ? evidenceProblem
      : browserClaimedSuccess && visibleForbidden.length ? 'browser_claim_ambiguous_forbidden_text'
        : browserClaimedSuccess && claimNegatedBy ? 'browser_claim_negated'
        : browserClaimedSuccess && claimValueProblem ? claimValueProblem
        : disagreement && !scopeBounded ? 'check_scope_unbounded'
          // A claim not seen on a page that never became ready was not observed, not shown to be absent.
          : readiness?.status === 'incomplete' ? 'browser_not_ready' : 'browser_claim_not_observed';

  const finding = contradiction ? {
    code: 'BUSINESS-TRUTH-001',
    severity: check.severity || 'high',
    title: check.title || 'User-visible business result conflicts with read-only application truth',
    confidence: 'confirmed',
    page: browser?.url || null,
    persona: browser?.persona || null,
    evidence: {
      checkId: check.id,
      browser: {
        url: browser?.url || null,
        state: browser?.state || null,
        visibleClaim: browserClaimedSuccess,
        textExcerpt: visibleText.slice(0, 1600),
        mustContain: mustContain.map(String),
        visibleContains: visibleContains.map(String)
      },
      api: {
        method: String(check.api.method || 'GET').toUpperCase(),
        url: api?.url || null,
        status: api?.status ?? null,
        contentType: api?.contentType || null,
        bodyHash: api?.bodyHash || null,
        jsonValid: Boolean(api?.jsonValid),
        expectedStatus: expectedStatus ?? null,
        assertions: assertionResults,
        observation: {
          mode: observationConfig.mode,
          allowedOrigin: Boolean(api?.url) && (new URL(api.url).origin === new URL(browser?.url || 'http://localhost').origin || observationConfig.allowedOrigins.includes(new URL(api.url).origin)),
          headerNames: Object.keys(observationConfig.headersFromEnv)
        }
      },
      interpretation: 'browser_claim_conflicts_with_read_only_api_or_state_assertions'
    }
  } : null;

  return { verdict, inconclusiveReason, statusOk, apiOk, browserClaimedSuccess, assertionResults, finding, observation: {
    schema: 'witness-business-truth-observation.v1',
    checkId: check.id,
    verdict,
    ...(inconclusiveReason ? { inconclusiveReason } : {}),
    browser: { url: browser?.url || null, state: browser?.state || null, visibleClaim: browserClaimedSuccess, ...(claimNegatedBy ? { claimNegatedBy } : {}), ...(readiness ? { readiness: { status: readiness.status, basis: readiness.basis, elapsedMs: readiness.elapsedMs } } : {}) },
    api: {
      url: api?.url || null,
      status: api?.status ?? null,
      bodyHash: api?.bodyHash || null,
      jsonValid: Boolean(api?.jsonValid),
      observation: {
        mode: observationConfig.mode,
        allowedOrigin: Boolean(api?.url) && (new URL(api.url).origin === new URL(browser?.url || 'http://localhost').origin || observationConfig.allowedOrigins.includes(new URL(api.url).origin)),
        headerNames: Object.keys(observationConfig.headersFromEnv)
      }
    },
    state: { assertions: assertionResults, consistent: apiOk }
  }};
}


function resolveQueryTemplates(endpoint, currentUrl) {
  return String(endpoint || '').replace(/\{\{query:([A-Za-z0-9_.-]+)\}\}/g, (_match, name) => {
    const value = new URL(currentUrl).searchParams.get(name);
    if (value === null) throw new Error('Business-truth endpoint query template requires browser query parameter ' + name + '.');
    return encodeURIComponent(value);
  });
}

export function resolveReadOnlyApiUrl(currentUrl, endpoint, { allowedOrigins = [] } = {}) {
  const resolved = new URL(resolveQueryTemplates(endpoint, currentUrl), currentUrl);
  const browserOrigin = new URL(currentUrl).origin;
  if (!['http:','https:'].includes(resolved.protocol)) throw new Error('Business-truth API endpoint must use http or https.');
  if (resolved.origin !== browserOrigin) {
    const approvedOrigins = new Set(asArray(allowedOrigins).map(originOf));
    if (!approvedOrigins.has(resolved.origin)) {
      throw new Error('Business-truth API endpoint must remain same-origin with the browser target unless its exact origin is explicitly approved.');
    }
  }
  if (resolved.username || resolved.password) throw new Error('Business-truth API endpoint must not embed credentials in its URL.');
  for (const [key] of resolved.searchParams) if (SENSITIVE_KEY.test(key)) throw new Error('Business-truth API endpoint must not place secrets in query parameters.');
  resolved.hash = '';
  return resolved.href;
}

async function readOnlyApiFromPage(page, url, method='GET', observation={}) {
  const safeMethod = String(method || 'GET').toUpperCase();
  const precondition = (message) => Object.assign(new Error(message), { code: 'OBSERVER_PRECONDITION' });
  if (!SAFE_METHODS.has(safeMethod)) throw precondition('Business-truth API method ' + safeMethod + ' is not read-only.');
  const observationMode = String(observation.mode || 'same-origin').toLowerCase();
  const requestHeaders = {};
  for (const [header, envName] of Object.entries(envHeadersOf(observation))) {
    const value = process.env[envName];
    if (!value) throw precondition('Business-truth observation requires environment variable ' + envName + ' for header ' + header + '.');
    requestHeaders[header] = value;
  }
  const pageUrl = new URL(await page.url());
  const targetUrl = new URL(url);
  if (targetUrl.origin !== pageUrl.origin && observationMode !== 'cross-origin') {
    throw precondition('Cross-origin business-truth observation requires explicit observation.mode=cross-origin.');
  }
  if (targetUrl.origin !== pageUrl.origin && observationMode === 'cross-origin' && observation.credentials !== 'omit') {
    throw precondition('Cross-origin business-truth observation must omit browser credentials.');
  }
  return await page.evaluate(async ({ target, requestMethod, maxBytes, headers, mode, credentials }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(target, {
        method: requestMethod,
        credentials,
        mode,
        headers,
        cache: 'no-store',
        redirect: 'manual'
      });
      const contentType = response.headers.get('content-type') || null;
      const raw = await response.text();
      const truncated = raw.length > maxBytes;
      return { status: response.status, url: response.url || target, contentType, body: raw.slice(0, maxBytes), truncated };
    } finally { clearTimeout(timer); }
  }, {
    target:url,
    requestMethod:safeMethod,
    maxBytes:MAX_RESPONSE_BYTES,
    headers:requestHeaders,
    mode:targetUrl.origin === pageUrl.origin ? 'same-origin' : 'cors',
    credentials:targetUrl.origin === pageUrl.origin ? (observation.credentials || 'include') : 'omit'
  });
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function verificationPolicy(check) {
  const source = check?.verification || {};
  const pollAttempts = Math.min(5, Math.max(1, Number(source.pollAttempts ?? source.attempts ?? 3) || 3));
  const intervalMs = Math.min(1000, Math.max(50, Number(source.pollIntervalMs ?? source.intervalMs ?? 300) || 300));
  return { pollAttempts, intervalMs };
}

// Navigation or a closed page while WITNESS reads: WITNESS's runtime lost the page, not the target's doing.
const CONTEXT_LOST = /Execution context was destroyed|Target (page, context or browser )?(has been )?closed|frame was detached/i;
const withOutcome = (observation) => ({ ...observation, outcome:classifyObservation(observation) });

export async function runBusinessTruthChecks({ page, browserSnapshot, after=null, action=null, persona=null, checks=[], readOnlyBackends=[], onObserve=()=>{}, readiness=null } = {}) {
  const observations = [];
  const findings = [];

  for (const check of checks) {
    if (!checkApplies(check, { page:{...(browserSnapshot||{}), persona}, after, action })) continue;
    const observationConfig = observationPolicy(check);
    const browserUrl = browserSnapshot?.url || after?.url || page.url();
    // A read on a declared read-only backend (write policy readOnlyBackends) must name a declared function or
    // table. Anything else is not sent, and the observation is INCONCLUSIVE: the evidence is unavailable,
    // which is never a contradiction. Origins that are not declared backends keep the existing rules.
    let apiUrl = null; let refusal = null;
    if (check.api.rpc) {
      const built = backendRpcUrl(check.api.rpc, readOnlyBackends);
      if (built.reason) refusal = { reason: built.reason, detail: built.detail || null, argument: built.argument || null };
      else apiUrl = built.url;
    } else {
      apiUrl = resolveReadOnlyApiUrl(browserUrl, check.api.path, { allowedOrigins: observationConfig.allowedOrigins });
    }
    const backendRead = apiUrl ? authorizeBackendRead({ method: check.api.method || 'GET', url: apiUrl }, readOnlyBackends) : null;
    if (backendRead && !backendRead.authorized) refusal = { reason: backendRead.reason, detail: null, argument: null };
    if (refusal) {
      observations.push(withOutcome({
        schema:'witness-business-truth-observation.v1',
        checkId:check.id,
        verdict:'INCONCLUSIVE',
        inconclusiveReason:refusal.reason,
        ...(refusal.detail ? { inconclusiveDetail:refusal.detail } : {}),
        ...(refusal.argument ? { inconclusiveArgument:refusal.argument } : {}),
        browser:{url:browserUrl,state:after?.state || browserSnapshot?.state || null},
        api:{url:apiUrl,status:null,bodyHash:null,jsonValid:false,sent:false,operation:backendRead?.operation || null},
        state:{assertions:[],consistent:false}
      }));
      continue;
    }
    const policy = verificationPolicy(check);
    const attempts = [];
    let evaluated = null;
    let finalRaw = null;
    let lastError = null;
    let failureReason = 'api_observation_failed';

    for (let attempt = 1; attempt <= policy.pollAttempts; attempt += 1) {
      try {
        // Recorded before it is sent, so the observer's own read is never mistaken for the target's traffic.
        onObserve({ method:String(check.api.method || 'GET').toUpperCase(), url:apiUrl });
        const raw = await readOnlyApiFromPage(page, apiUrl, check.api.method || 'GET', observationConfig);
        finalRaw = raw;
        const jsonValid = /json/i.test(raw.contentType || '') || raw.body.trim().startsWith('{') || raw.body.trim().startsWith('[');
        let json = null;
        if (jsonValid) { try { json = JSON.parse(raw.body); } catch {} }
        const api = {
          url:apiUrl,
          status:raw.status,
          contentType:raw.contentType,
          bodyHash:sha256(raw.body),
          jsonValid:Boolean(jsonValid && json !== null),
          truncated:Boolean(raw.truncated),
          json
        };
        evaluated = evaluateBusinessTruthObservation(check,{browser:{...(browserSnapshot||{}), ...(after||{}), persona},api,readiness});
        attempts.push({
          attempt,
          status:raw.status,
          bodyHash:api.bodyHash,
          jsonValid:api.jsonValid,
          verdict:evaluated.verdict,
          ...(evaluated.inconclusiveReason ? { inconclusiveReason:evaluated.inconclusiveReason } : {}),
          apiOk:evaluated.apiOk
        });
        lastError = null;

        if (evaluated.verdict === 'CONSISTENT') break;
        if (attempt < policy.pollAttempts) await sleep(policy.intervalMs);
      } catch (error) {
        finalRaw = null;
        evaluated = null;
        lastError = String(error?.message || error);
        failureReason = error?.code === 'OBSERVER_PRECONDITION' ? 'observer_precondition_failed' : CONTEXT_LOST.test(lastError) ? 'observer_context_lost' : 'api_observation_failed';
        attempts.push({ attempt, status:null, bodyHash:null, jsonValid:false, verdict:'INCONCLUSIVE', apiOk:false });
        if (failureReason !== 'api_observation_failed') break;
        if (attempt < policy.pollAttempts) await sleep(policy.intervalMs);
      }
    }

    if (!evaluated) {
      observations.push(withOutcome({
        schema:'witness-business-truth-observation.v1',
        checkId:check.id,
        verdict:'INCONCLUSIVE',
        inconclusiveReason:failureReason,
        error:lastError || 'No usable read-only API observation was produced.',
        browser:{url:browserSnapshot?.url || page.url(),state:after?.state || browserSnapshot?.state || null},
        api:{url:apiUrl,status:null,bodyHash:null,jsonValid:false},
        state:{assertions:[],consistent:false},
        verification:{pollAttempts:attempts.length,configuredAttempts:policy.pollAttempts,intervalMs:policy.intervalMs,attempts}
      }));
      continue;
    }

    const verification = {
      pollAttempts:attempts.length,
      configuredAttempts:policy.pollAttempts,
      intervalMs:policy.intervalMs,
      attempts
    };
    const observation = withOutcome({
      ...evaluated.observation,
      api:{...evaluated.observation.api, truncated:Boolean(finalRaw?.truncated), ...(backendRead ? { operation:backendRead.operation } : {})},
      verification
    });
    observations.push(observation);

    if (evaluated.finding) {
      evaluated.finding.evidence.verification = verification;
      if (backendRead) evaluated.finding.evidence.api.operation = backendRead.operation;
      evaluated.finding.outcome = observation.outcome;
      findings.push(evaluated.finding);
    }
  }

  return { observations, findings };
}
