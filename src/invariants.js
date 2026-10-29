import { semanticStatus } from './behavior.js';
import { relatedFailedRequests } from './contradictions.js';

function finding(code, severity, title, page, evidence, confidence = 'confirmed') {
  return { code, severity, title, page, evidence, confidence };
}

export function detectBehaviorInvariants({ page, before, after, action, network = [] }) {
  const findings = [];
  const beforeState = semanticStatus(before);
  const afterState = semanticStatus(after);
  const failed = network.filter(r => Number(r.status) >= 400 || r.error);
  const succeeded = network.filter(r => Number(r.status) >= 200 && Number(r.status) < 400);

  const related = relatedFailedRequests(network, after?.url || before?.url || page);
  if (related.length && afterState.signals.success && !afterState.signals.error) {
    findings.push(finding('TRUTH-001', 'high', 'The interface reports success while a related network operation failed', page, {
      action,
      failedRequests: related.slice(0, 12),
      beforeState,
      afterState
    }));
  }

  if (!failed.length && succeeded.length && beforeState.state !== afterState.state && afterState.state === 'error') {
    findings.push(finding('TRUTH-002', 'medium', 'The application moved into an error state after successful network responses', page, {
      action,
      successfulResponses: succeeded.slice(0, 12),
      beforeState,
      afterState
    }));
  }

  // Any request the action started counts as a change, including one the write guard blocked (no status):
  // WITNESS suppressed its outcome, so "no observable change" would describe the scan, not the application.
  if (!network.length && action && before?.url === after?.url && before?.textHash === after?.textHash) {
    findings.push(finding('BEHAVIOR-001', 'low', 'A safe interactive action produced no observable browser or network change', page, {
      action,
      beforeUrl: before?.url,
      afterUrl: after?.url,
      beforeFingerprint: before?.textHash,
      afterFingerprint: after?.textHash
    }, 'observed'));
  }

  if (action?.kind === 'link-navigation' && before?.url === after?.url && afterState.signals.notFound) {
    findings.push(finding('ROUTE-001', 'medium', 'A navigable link resolves into a not-found state', page, {
      action,
      finalUrl: after?.url,
      state: afterState
    }));
  }

  return findings;
}
