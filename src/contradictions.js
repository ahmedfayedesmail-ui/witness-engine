import { classifyUiClaim } from './ui-claims.js';

export function detectContradictions({ before, after, network = [] }) {
  const findings = [];
  const failed = network.filter(r => Number(r.status) >= 400 || r.error);
  const afterText = String(after?.text || '');
  const uiClaim = classifyUiClaim(afterText);
  // Only an unambiguous success claim contradicts a failed request; negated ("unsuccessful", "not saved")
  // or mixed wording is not proof, so no finding is confirmed for it.
  if (failed.length && uiClaim.kind === 'success') {
    findings.push({
      code: 'CONTRADICTION-001',
      severity: 'high',
      title: 'Visible success state conflicts with a failed network request',
      evidence: { failedRequests: failed.slice(0, 10), visibleTextExcerpt: afterText.slice(0, 1200), beforeUrl: before?.url, afterUrl: after?.url, uiClaim },
      confidence: 'confirmed'
    });
  }
  // A page that shows an error after the failed request has a clear error state, whatever else changed.
  if (before?.url === after?.url && before?.textHash && after?.textHash && before.textHash !== after.textHash && failed.length && uiClaim.kind !== 'error' && uiClaim.kind !== 'mixed') {
    findings.push({
      code: 'CONTRADICTION-002',
      severity: 'medium',
      title: 'Page state changed after a failed request without a clear error state',
      evidence: { beforeUrl: before.url, afterUrl: after.url, failedRequests: failed.slice(0, 10), uiClaim },
      confidence: 'confirmed'
    });
  }
  return findings;
}
