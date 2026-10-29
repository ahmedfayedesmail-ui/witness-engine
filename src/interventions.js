// What WITNESS itself did to the target during a scan: requests it blocked or re-issued, sockets and
// workers it refused, and what a declared read-only backend refused to run. Detectors read observations
// through this ledger so that WITNESS's own intervention is never reported as a defect of the target,
// and findings whose outcome WITNESS prevented are marked inconclusive instead of confirmed.
//
// Fault isolation idea (FDI): before attributing a symptom to the plant, account for the actuator.
// Here the actuator is WITNESS's guard; a symptom it explains is not evidence about the application.

import { classifyUiChange } from './ui-claims.js';

// Messages a browser or the guard produces because of WITNESS, not because of the page.
const INTERVENTION_SIGNAL = /net::ERR_BLOCKED_BY_CLIENT|Blocked by the WITNESS write guard|blocked during WITNESS scans|cannot be guarded by the WITNESS write guard|Service workers are blocked during WITNESS scans/i;
// Interventions that stop the action's outcome from being observed. A read-only rewrite that the
// backend answered normally is not one: the target did run the read.
const OUTCOME_SUPPRESSING = new Set(['blocked', 'refused']);
const OUTCOME_CODE_PREFIXES = ['TRUTH-', 'CONTRADICTION-', 'BUSINESS-TRUTH-', 'BEHAVIOR-', 'CONTRACT-'];

export function isInterventionSignal(text) {
  return INTERVENTION_SIGNAL.test(String(text || ''));
}

const keyOf = (method, url) => `${String(method || '').toUpperCase()}|${String(url || '')}`;
const pathOnly = (url) => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return String(url || '').replace(/\?.*$/, ''); } };

export class InterventionLedger {
  constructor() { this.items = []; this.byKey = new Map(); }

  // kind: 'blocked' (never sent), 'rewritten' (sent as a read-only GET), 'refused' (the backend refused it),
  // 'observation' (WITNESS's own read, such as a business-truth check), 'unverified-read' (an API GET sent
  // without evidence that it is a read; not an explanation of anything the page saw).
  record({kind, channel = 'http', method = null, url = null, reason, persona = null, functionName = null, status = null}) {
    const item = {id: `iv-${this.items.length + 1}`, kind, channel, method, url: url ? String(url).slice(0, 2048) : null, reason, persona, functionName, status};
    this.items.push(item);
    if (method && url) {
      const key = keyOf(method, url);
      if (!this.byKey.has(key)) this.byKey.set(key, []);
      this.byKey.get(key).push(item);
    }
    return item;
  }

  forRequest(method, url) { return this.byKey.get(keyOf(method, url)) || []; }

  /** Whether WITNESS blocked or refused a request to exactly this URL (any method). */
  blockedUrl(url) {
    const target = String(url || '').slice(0, 2048);
    return Boolean(target) && this.items.some(i => OUTCOME_SUPPRESSING.has(i.kind) && i.url === target);
  }

  // The intervention, if any, that explains a request the page saw (most decisive kind first).
  explains(method, url) {
    const found = this.forRequest(method, url);
    return found.find(i => i.kind === 'refused') || found.find(i => i.kind === 'blocked') || found.find(i => i.kind === 'rewritten') || found.find(i => i.kind === 'observation') || null;
  }

  /** Network items annotated with the intervention behind them; blocked or refused ones are not target failures. */
  annotate(network = []) {
    return network.map(n => {
      const iv = this.explains(n.method, n.url);
      if (!iv) return n;
      return {...n, intervention: {id: iv.id, kind: iv.kind, reason: iv.reason}};
    });
  }

  summary() {
    const counts = {};
    for (const i of this.items) counts[i.kind] = (counts[i.kind] || 0) + 1;
    return {total: this.items.length, ...counts};
  }

  /**
   * What the scan could not observe, grouped by reason and origin, with what would make it observable.
   * A blocked operation is a coverage limit of this scan, not a finding about the target.
   */
  coverageLimitations() {
    const groups = new Map();
    for (const i of this.items.filter(x => x.kind !== 'rewritten' && x.kind !== 'observation' && x.kind !== 'unverified-read')) {
      let origin = null; try { origin = new URL(i.url).origin; } catch {}
      const key = [i.reason, origin, i.channel].join('|');
      if (!groups.has(key)) groups.set(key, {reason: i.reason, channel: i.channel, origin, count: 0, examples: [], required: REQUIRED[i.reason] || REQUIRED.default});
      const g = groups.get(key);
      g.count += 1;
      const example = `${i.method || i.channel} ${i.url ? pathOnly(i.url) : ''}`.trim();
      if (g.examples.length < 5 && !g.examples.includes(example)) g.examples.push(example);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  }

  /** API reads that were sent without operation-level evidence that they are reads, grouped by path. */
  unverifiedReads() {
    const groups = new Map();
    for (const i of this.items.filter(x => x.kind === 'unverified-read')) {
      const key = (i.method || 'GET') + ' ' + pathOnly(i.url);
      groups.set(key, (groups.get(key) || 0) + 1);
    }
    return [...groups].map(([operation, count]) => ({operation, count})).sort((a, b) => b.count - a.count).slice(0, 50);
  }
}

/** What would make an intervention's reason observable, or null when the reason has no specific message. */
export function requiredFor(reason) { return Object.hasOwn(REQUIRED, reason) && reason !== 'default' ? REQUIRED[reason] : null; }

const REQUIRED = {
  'write-to-other-origin': 'A request to another origin was blocked. If it is a read on a PostgREST API, declare the origin and function in readOnlyBackends (re-issued as GET, run read-only by the backend). Otherwise it is not observable in safe mode.',
  'write-not-allowlisted': 'A same-origin write was blocked. A read-style POST can be allowlisted with a reason; a real write is not observable in safe mode.',
  'write-method': 'PUT, PATCH and DELETE are never sent in safe mode.',
  'read-only-function-not-declared': 'The backend is declared read-only, but this function is not listed. Add it to readOnlyBackends.functions only if it is a read.',
  'read-only-execution-refused': 'The backend refused to run this function in a read-only transaction: it writes. Not observable in safe mode.',
  'read-only-argument-null': 'A null argument was not re-issued: PostgREST documents no query-string form for SQL NULL, and omitting it would apply the function default instead. Not observable in safe mode (see ADAPTER_CAPABILITIES in operation-safety.js).',
  'read-only-argument-null-text': 'The text "null" has no documented plain-text meaning in a PostgREST query string, so the call was not re-issued.',
  'read-only-argument-number-inexact': 'A number that cannot be forwarded as the exact text the page sent (exponent form or beyond safe integer range) was not re-issued.',
  'read-only-argument-name-reserved': 'An argument named like a PostgREST query keyword (select, order, limit, ...) could be read as a modifier, so the call was not re-issued.',
  'read-only-body-duplicate-key': 'A JSON body with a duplicated key has no single meaning, so the call was not re-issued.',
  'read-only-argument-not-scalar': 'An object argument has no unambiguous GET form, so the call was not re-issued.',
  'read-only-argument-name': 'An argument name that is not a plain identifier has no unambiguous query-string form, so the call was not re-issued.',
  'read-only-argument-conflict': 'An argument repeats a query parameter already on the URL, so the call was not re-issued.',
  'read-only-backend-not-rpc': 'A POST to a declared backend outside its RPC path (a table insert or update) is a write; it is never sent in safe mode.',
  'read-only-body-not-json': 'A body that is not JSON has no exact query-string form, so the call was not re-issued.',
  'read-only-body-not-object': 'A body that is not a JSON object has no exact query-string form, so the call was not re-issued.',
  'read-only-prefer-unsupported': 'Prefer: tx= or params= changes how PostgREST runs the call, so it was not re-issued as a read.',
  'method-override': 'A method-override header or _method parameter could turn the call into a write, so it was not sent.',
  'body-not-inspectable': 'The request body could not be read, so WITNESS could not decide that the call is a read.',
  'body-too-large': 'The request body was over the inspection limit, so the call was not re-issued.',
  'get-suspected-state-change': 'A GET whose URL names a state-changing action (logout, delete, reset, ...) was not sent. If it is a read, declare it in declaredReads with a reason.',
  'read-not-declared': 'With --get-policy declared-only, an API read that is not declared (declaredReads, readOnlyBackends or a business-truth check) is not sent.',
  'read-only-rewrite-unsupported-runtime': 'This browser runtime cannot re-issue a call as GET and read the answer; use the Playwright runtime.',
  'websocket-refused': 'WebSockets are refused in safe mode.',
  'worker-unguardable': 'Workers that the guard cannot reach are not started in safe mode.',
  default: 'Blocked by the safe-mode guard; not observable without further authorization.'
};

/**
 * Adjudicate one transition's findings against what WITNESS did during it. An outcome finding
 * (contradiction, truth, business-truth, behavior, contract) whose evidence depends on an operation
 * WITNESS blocked or the backend refused becomes 'inconclusive': WITNESS prevented the outcome, so it
 * cannot say what the application would have done. A finding backed by a genuine target failure is kept.
 * When the page still made a success or error claim and no finding covers it, the transition is
 * recorded as unresolved ('outcome-not-observed').
 */
export function adjudicateTransition({findings = [], network = [], before = null, after = null, action = null, persona = null, page = null} = {}) {
  const suppressing = network.filter(n => n.intervention && OUTCOME_SUPPRESSING.has(n.intervention.kind));
  if (!suppressing.length) return {findings, unresolved: null};
  const genuineFailures = network.filter(n => (!n.intervention || n.intervention.kind === 'rewritten') && (Number(n.status) >= 400 || n.error));
  const interventions = [...new Map(suppressing.map(n => [n.intervention.id, {id: n.intervention.id, kind: n.intervention.kind, reason: n.intervention.reason, method: n.method, url: pathOnly(n.url)}])).values()];
  const adjudicated = findings.map(f => {
    if (!OUTCOME_CODE_PREFIXES.some(p => String(f.code || '').startsWith(p))) return f;
    if (genuineFailures.length && !String(f.code).startsWith('BUSINESS-TRUTH-')) return f;
    if (!['confirmed', 'reproduced'].includes(String(f.confidence || ''))) return f;
    return {...f, confidence: 'inconclusive', adjudication: {verdict: 'inconclusive', reason: 'witness-intervention', previousConfidence: f.confidence, interventions}};
  });
  const covered = adjudicated.some(f => OUTCOME_CODE_PREFIXES.some(p => String(f.code || '').startsWith(p)));
  const claim = classifyUiChange(before?.text, after?.text);
  const unresolved = !covered && claim.kind !== 'neutral'
    ? {kind: 'outcome-not-observed', reason: 'witness-intervention', persona, page, action: action ? {text: action.text || action.aria || null, selector: action.selector || null} : null, uiClaim: {kind: claim.kind, scope: claim.scope, cues: claim.cues.slice(0, 4)}, interventions}
    : null;
  return {findings: adjudicated, unresolved};
}
