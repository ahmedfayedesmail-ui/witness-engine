const successWords = /(success|successful|saved|completed|done|created|updated|approved|thank you|sent)/i;
const blockedWords = /(error|failed|failure|forbidden|unauthorized|not found|invalid|unable)/i;

export function detectContradictions({ before, after, network = [] }) {
  const findings = [];
  const failed = network.filter(r => Number(r.status) >= 400 || r.error);
  const afterText = String(after?.text || '');
  if (failed.length && successWords.test(afterText) && !blockedWords.test(afterText)) {
    findings.push({
      code: 'CONTRADICTION-001',
      severity: 'high',
      title: 'Visible success state conflicts with a failed network request',
      evidence: { failedRequests: failed.slice(0, 10), visibleTextExcerpt: afterText.slice(0, 1200), beforeUrl: before?.url, afterUrl: after?.url },
      confidence: 'confirmed'
    });
  }
  if (before?.url === after?.url && before?.textHash && after?.textHash && before.textHash !== after.textHash && failed.length) {
    findings.push({
      code: 'CONTRADICTION-002',
      severity: 'medium',
      title: 'Page state changed after a failed request without a clear error state',
      evidence: { beforeUrl: before.url, afterUrl: after.url, failedRequests: failed.slice(0, 10) },
      confidence: 'confirmed'
    });
  }
  return findings;
}
