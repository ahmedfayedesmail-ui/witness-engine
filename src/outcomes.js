// Outcome classes: what a conclusion rests on, kept apart from the public `confidence` and `verdict` fields
// (which are unchanged). Test-oracle terms: a business-truth check is a specified oracle (the owner says
// which state proves the claim); a UI claim alone has no oracle, so it can only ever be observed.
//
//   confirmed-contradiction  the page's claim disagrees with usable, independently read state
//   confirmed-defect         a confirmed finding of another kind (failed request, runtime error, ...)
//   reproduced-defect        a finding replayed with the same result
//   verified-consistent      the claim agrees with usable, independently read state
//   observed-anomaly         seen, but not proven incorrect
//   inconclusive             the decisive state was not observed (unavailable, ambiguous, or prevented by WITNESS)
//   unsupported              a capability or permission the check needs is absent; nothing was sent or read
//   execution-failure        WITNESS, its guard, the browser runtime or the environment failed

export const OUTCOME_CLASSES = Object.freeze(['confirmed-contradiction', 'confirmed-defect', 'reproduced-defect', 'verified-consistent', 'observed-anomaly', 'inconclusive', 'unsupported', 'execution-failure']);

// inconclusiveReason → [class, what would make the check decidable]. A reason missing here is inconclusive.
const REASONS = {
  backend_operation_not_authorized: ['unsupported', 'Declare the function or table in readOnlyBackends, and only if it is a read.'],
  backend_method_not_read_only: ['unsupported', 'Use GET or HEAD; a backend observation never sends another method.'],
  backend_not_declared: ['unsupported', 'Declare the backend origin in readOnlyBackends with the adapter that speaks its protocol.'],
  backend_argument_not_representable: ['unsupported', 'Use argument values the adapter can send exactly (see ADAPTER_CAPABILITIES), or an adapter whose protocol represents this value.'],
  api_auth_failure: ['unsupported', 'Supply credentials for the read through observation.headersFromEnv, or a persona profile, for an account allowed to read this state.'],
  check_scope_unbounded: ['unsupported', 'Add when.pathPattern so the claim and the state belong to the same flow.'],
  api_read_refused: ['inconclusive', 'The backend refused to run the read (405). If the operation writes, it is not observable in safe mode.'],
  api_status_0_opaque_or_redirected: ['inconclusive', 'Point the check at the final URL; WITNESS does not follow redirects for state reads.'],
  api_redirected: ['inconclusive', 'Point the check at the final URL; WITNESS does not follow redirects for state reads.'],
  api_unavailable: ['inconclusive', 'Retry when the API is available, or raise verification.pollAttempts.'],
  api_body_truncated: ['inconclusive', 'Read a narrower resource; the response exceeded the observation size limit.'],
  api_body_not_json: ['inconclusive', 'Point the check at an endpoint that returns JSON for the asserted paths.'],
  api_observation_failed: ['inconclusive', 'The read did not complete (network or CORS). Check that the endpoint is reachable from the page and allows this origin.'],
  browser_claim_negated: ['inconclusive', null],
  browser_claim_ambiguous_forbidden_text: ['inconclusive', null],
  browser_claim_not_observed: ['inconclusive', null],
  browser_not_ready: ['inconclusive', 'The page was still loading or changing when the readiness timeout ran out. Raise --readiness-timeout, or scope the check to a page whose claim appears within it.'],
  claim_value_not_captured: ['inconclusive', 'The page showed the claim, but the equalsClaim group captured nothing; make the named group required in browser.successPattern.'],
  claim_value_ambiguous: ['inconclusive', 'The page shows the claim with different values; narrow browser.successPattern to the one value this state read is about.'],
  claim_value_not_numeric: ['inconclusive', 'Declare the shown number format in claimFormat (decimal and thousands separators), or capture only the digits.'],
  state_value_not_numeric: ['inconclusive', 'equalsClaim compares numbers; point the assertion at a numeric state field.'],
  observer_precondition_failed: ['execution-failure','Fix the observation configuration (for example a missing environment variable for a header).'],
  observer_context_lost: ['execution-failure', 'The page navigated or closed while WITNESS was reading; re-run, or scope the check to a stable page.']
};

const ADJUDICATION_TEXT = {
  'witness-intervention': 'WITNESS blocked an operation this outcome depends on, so what the application would have done was not observed.'
};

export function outcomeForReason(reason) {
  const [klass, needs] = REASONS[reason] || ['inconclusive', null];
  return {class: klass, reason: reason || null, needs};
}

const brief = (value) => { const text = typeof value === 'string' ? value : JSON.stringify(value); return text === undefined ? 'nothing' : text.length > 80 ? text.slice(0, 77) + '...' : text; };
const sourceOf = (api = {}) => api.operation?.functionName ? `read of ${api.operation.functionName}` : api.operation?.table ? `read of table ${api.operation.table}` : 'read-only state observation';

function disagreement(assertions = []) {
  const failed = assertions.find(a => !a.ok);
  if (!failed) return null;
  if (!failed.found) return `${failed.path} was not present`;
  if (failed.expected?.equalsClaim !== undefined) return `${failed.path} was ${brief(failed.observed)} (the page showed ${brief(failed.expected.shown)})`;
  const expected = failed.expected?.equals !== undefined ? brief(failed.expected.equals) : failed.expected?.oneOf ? 'one of ' + brief(failed.expected.oneOf) : failed.expected?.notEquals !== undefined ? 'not ' + brief(failed.expected.notEquals) : 'the expected value';
  return `${failed.path} was ${brief(failed.observed)} (expected ${expected})`;
}

/** Outcome for a witness-business-truth-observation.v1 record. */
export function classifyObservation(observation = {}) {
  const api = observation.api || {};
  const assertions = observation.state?.assertions || [];
  if (observation.verdict === 'CONTRADICTION') {
    const what = disagreement(assertions) || `the read returned status ${api.status}`;
    return {class: 'confirmed-contradiction', reason: null, needs: null, explanation: `The page showed the declared claim, but the authorized ${sourceOf(api)} showed ${what}.`};
  }
  if (observation.verdict === 'CONSISTENT') return {class: 'verified-consistent', reason: null, needs: null, explanation: `The ${sourceOf(api)} agreed with what the page showed.`};
  const outcome = outcomeForReason(observation.inconclusiveReason);
  return {...outcome, explanation: explainReason(observation)};
}

function explainReason(o = {}) {
  const r = o.inconclusiveReason;
  const detail = o.inconclusiveDetail;
  switch (r) {
    case 'backend_argument_not_representable':
      return detail === 'read-only-argument-null'
        ? `Not checked: argument ${o.inconclusiveArgument || '(unnamed)'} is null, and this adapter cannot send a null value without changing its meaning.`
        : `Not checked: argument ${o.inconclusiveArgument || '(unnamed)'} has no exact form in this adapter (${detail || 'unrepresentable'}).`;
    case 'backend_operation_not_authorized': return 'Not checked: the operation is not declared as a read on this backend, so WITNESS did not send it.';
    case 'backend_method_not_read_only': return 'Not checked: only GET and HEAD are sent to a declared backend.';
    case 'backend_not_declared': return 'Not checked: the backend named by the check is not declared in readOnlyBackends.';
    case 'api_auth_failure': return `Inconclusive: the state read was refused for lack of credentials (status ${o.api?.status}), so the decisive state was not observed.`;
    case 'api_read_refused': return 'Inconclusive: the backend refused to run the read (405), so nothing was observed.';
    case 'check_scope_unbounded': return 'Not confirmable: the check has no when.pathPattern, so the claim may belong to another flow.';
    case 'browser_claim_not_observed': return 'Nothing to verify: the page did not show the claim this check verifies.';
    case 'browser_not_ready': return 'Inconclusive: the page was still loading or changing when WITNESS stopped waiting, so whether it shows the claim was not observed.';
    case 'browser_claim_negated': return 'Inconclusive: the matched claim is negated on the page, so it is not a success claim.';
    case 'browser_claim_ambiguous_forbidden_text': return 'Inconclusive: the page shows text the check forbids next to the claim, so the claim is ambiguous.';
    case 'claim_value_not_captured': return 'Inconclusive: the page showed the claim, but its named group captured no value to compare.';
    case 'claim_value_ambiguous': return 'Inconclusive: the page shows the claim with different values, so which one the state should equal is ambiguous.';
    case 'claim_value_not_numeric': return 'Inconclusive: the value the page showed is not a plain number in the declared format, so it was not compared.';
    case 'state_value_not_numeric': return 'Inconclusive: the state field is not a number, so it was not compared with the value the page showed.';
    case 'observer_precondition_failed': return `WITNESS could not run the read: ${o.error || 'an observation precondition failed'}.`;
    case 'observer_context_lost': return 'WITNESS lost the page while reading, so nothing was observed.';
    case 'api_observation_failed': return 'Inconclusive: the read did not complete, so nothing was observed.';
    default: return `Inconclusive: ${String(r || 'the decisive state was not observed').replace(/_/g, ' ')}.`;
  }
}

/** Outcome for a finding, after adjudication. Keeps business-truth explanations from their observation. */
export function classifyFinding(finding = {}, {observation = null} = {}) {
  const confidence = String(finding.confidence || 'observed');
  if (confidence === 'inconclusive') {
    const reason = finding.adjudication?.reason || null;
    return {class: 'inconclusive', reason, needs: reason === 'witness-intervention' ? 'Allow or declare the blocked operation only if it is a read; a real write is not observable in safe mode.' : null,
      explanation: ADJUDICATION_TEXT[reason] || 'The decisive outcome was not observed.'};
  }
  if (confidence === 'reproduced') return {class: 'reproduced-defect', reason: null, needs: null, explanation: finding.title || null};
  if (confidence === 'confirmed') {
    if (String(finding.code || '').startsWith('BUSINESS-TRUTH-') && observation) return classifyObservation(observation);
    return {class: String(finding.code || '').startsWith('CONTRADICTION-') ? 'confirmed-contradiction' : 'confirmed-defect', reason: null, needs: null, explanation: finding.title || null};
  }
  return {class: 'observed-anomaly', reason: null, needs: null, explanation: `${finding.title || 'Observed'}; not proven incorrect.`};
}

/** Counts per outcome class, over findings and business-truth observations. */
export function summarizeOutcomes({findings = [], observations = [], unverifiedClaims = []} = {}) {
  const tally = (items) => { const out = {}; for (const i of items) { const k = i.outcome?.class || 'unclassified'; out[k] = (out[k] || 0) + 1; } return out; };
  return {schema: 'witness-outcomes.v1', findings: tally(findings), businessTruth: tally(observations), unverifiedClaims: unverifiedClaims.length};
}
