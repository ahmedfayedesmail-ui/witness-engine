// Capability profile: what a scan can observe and conclude, built from its configuration before any page
// is opened, so a check that cannot succeed is known (and explained) up front. Following LSP's rule, a
// capability that is not listed is absent. Each source says how it is known: 'declared' (configuration),
// 'probed' (measured during the scan) or 'protocol-documented' (an adapter's documented guarantee).
//
// The profile decides which conclusions are reachable: without a ready state check, success claims can
// only be recorded as unverified (strategy 'ui-and-network-only'); they are never confirmed from the UI.

import { adapterFor, authorizeBackendRead, backendRpcUrl } from './operation-safety.js';
import { outcomeForReason } from './outcomes.js';

const originOf = (value) => { try { return new URL(value).origin; } catch { return null; } };
const isAbsolute = (value) => /^https?:\/\//i.test(String(value || ''));

function envHeaderNames(check) {
  const source = check?.api?.observation?.headersFromEnv || {};
  return Object.entries(source).map(([header, env]) => ({header, env: String(env)}));
}

/** Readiness of one business-truth check: ready, conditional (decided at run time) or unsupported. */
export function checkCapability(check, {readOnlyBackends = [], env = process.env} = {}) {
  const base = {checkId: check.id, observes: null, origin: null, status: 'ready', reason: null, argument: null, needs: null, canConfirm: Boolean(check.when?.pathPattern), assurance: null};
  const unsupported = (reason, extra = {}) => ({...base, ...extra, status: 'unsupported', reason, needs: outcomeForReason(reason).needs, canConfirm: false});
  let url = null;
  if (check.api?.rpc) {
    const built = backendRpcUrl(check.api.rpc, readOnlyBackends);
    base.observes = 'declared-backend'; base.origin = originOf(check.api.rpc.backend);
    if (built.reason) return unsupported(built.reason, {argument: built.argument || null, detail: built.detail || null});
    url = built.url;
  } else if (isAbsolute(check.api?.path)) {
    url = check.api.path; base.origin = originOf(url);
  } else {
    base.observes = 'same-origin';
  }
  if (url) {
    const read = authorizeBackendRead({method: check.api.method || 'GET', url}, readOnlyBackends);
    if (read && !read.authorized) return unsupported(read.reason, {observes: 'declared-backend'});
    if (read) {
      const backend = readOnlyBackends.find(b => b.origin === read.operation.origin);
      base.observes = 'declared-backend';
      base.assurance = adapterFor(backend)?.assurance || null;
    } else base.observes = base.observes || 'cross-origin';
  }
  const missing = envHeaderNames(check).filter(h => !env[h.env]);
  // Names only: a header's value is a credential and never appears in the profile.
  if (missing.length) return {...unsupported('observer_precondition_failed'), missingEnv: missing.map(h => h.env)};
  if (!base.canConfirm) return {...base, status: 'ready', reason: 'check_scope_unbounded', needs: outcomeForReason('check_scope_unbounded').needs};
  // Same-origin and cross-origin reads depend on the target's answer (auth, availability), known only at run time.
  if (base.observes !== 'declared-backend') return {...base, status: 'conditional', reason: 'depends-on-target-response'};
  return base;
}

/** Profile for one scan configuration. Pure: no network, no browser. */
export function buildCapabilityProfile({businessTruth = [], readOnlyBackends = [], writeAllowlist = [], getPolicy = 'observe', declaredReads = 0, contracts = 0, workflowConfig = null, allowSafeActions = false, explorationScope = 'all', repository = false, browserRuntime = null, guardLimitations = [], env = process.env} = {}) {
  const checks = businessTruth.map(check => checkCapability(check, {readOnlyBackends, env}));
  const confirmable = checks.filter(c => c.status !== 'unsupported' && c.canConfirm);
  const strategy = confirmable.length ? 'state-verified' : 'ui-and-network-only';
  const adapters = readOnlyBackends.map(b => {
    const adapter = adapterFor(b);
    return {origin: b.origin, adapter: b.adapter, version: adapter?.version || null, functions: b.functions.length, tables: (b.tables || []).length, capabilities: adapter?.capabilities || null, assurance: adapter?.assurance || null};
  });
  return {
    schema: 'witness-capabilities.v1',
    strategy,
    sources: {
      browserInterface: {available: true, how: 'declared', runtime: browserRuntime},
      browserNetwork: {available: true, how: 'declared', note: 'Requests the page made and their status. A request is not proof that the business operation succeeded.'},
      repository: {available: Boolean(repository), how: 'declared'},
      contracts: {available: contracts > 0, how: 'declared', count: contracts},
      criticalWorkflows: {available: Boolean(workflowConfig), how: 'declared'},
      exploration: {available: Boolean(allowSafeActions), how: 'declared', scope: explorationScope},
      sameOriginReadPosts: {available: writeAllowlist.length > 0, how: 'declared', entries: writeAllowlist.length},
      getRequests: {available: true, how: 'declared', policy: getPolicy, declaredReads},
      readOnlyBackends: {available: adapters.length > 0, how: adapters.length ? 'protocol-documented' : 'declared', adapters},
      stateObservation: {available: checks.length > 0, how: 'declared', checks: checks.length, confirmable: confirmable.length}
    },
    checks,
    conclusions: {
      canConfirm: [
        ...confirmable.map(c => `business-truth contradiction for check ${c.checkId}${c.status === 'conditional' ? ' (if the read is answered)' : ''}`),
        'a success claim made while a related request failed (CONTRADICTION-001)',
        'runtime, console and navigation failures of the target'
      ],
      cannotConfirm: [
        ...(confirmable.length ? [] : ['any business outcome: no ready state check, so success claims are recorded as unverified']),
        ...checks.filter(c => c.status === 'unsupported').map(c => `check ${c.checkId}: ${c.reason}${c.argument ? ' (argument ' + c.argument + ')' : ''}`),
        'the outcome of an operation WITNESS blocked (recorded as inconclusive or unresolved)'
      ]
    },
    blindSpots: [...new Set([
      getPolicy === 'declared-only'
        ? 'GET requests are not blocked for navigation, static assets and declared reads; undeclared API reads are not sent, so pages that need them render with reduced fidelity.'
        : 'GET requests are not blocked unless their URL names a state-changing action; an undeclared operation that changes state on GET is reachable (--get-policy declared-only keeps undeclared API reads out).',
      ...guardLimitations.map(String)
    ])]
  };
}
