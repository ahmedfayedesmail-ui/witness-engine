import { classifyUiClaim } from './ui-claims.js';

// Resource types that cannot carry the outcome of a user action (a failed image or font is not a failed save).
const STATIC_RESOURCE_TYPES = new Set(['image', 'font', 'stylesheet', 'media', 'manifest', 'texttrack', 'script']);

function siteOf(url, base) {
  try {
    const host = new URL(String(url || ''), base || undefined).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host) return null;
    if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
    return host.split('.').filter(Boolean).slice(-2).join('.');
  } catch { return null; }
}

/**
 * Failed requests that can bear on what the page shows: same-site requests and any write. A failed
 * third-party read (analytics, ads) or a static asset says nothing about the user's action.
 */
export function relatedFailedRequests(network = [], pageUrl = null) {
  const pageSite = siteOf(pageUrl);
  return (network || []).filter(r => Number(r?.status) >= 400 || r?.error).filter(r => {
    if (STATIC_RESOURCE_TYPES.has(String(r.resourceType || '').toLowerCase())) return false;
    const method = String(r.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return true;
    const site = siteOf(r.url, pageUrl || undefined);
    return !pageSite || !site || site === pageSite;
  });
}

// CONTRADICTION-001 and TRUTH-001 describe the same occurrence (success shown, related request failed):
// keep CONTRADICTION-001 and record the overlap instead of counting it twice.
export function mergeOverlappingFindings(contradictions = [], invariants = []) {
  const primary = contradictions.find(f => f.code === 'CONTRADICTION-001');
  const overlapping = primary ? invariants.filter(f => f.code === 'TRUTH-001') : [];
  if (!overlapping.length) return [...contradictions, ...invariants];
  primary.evidence = { ...primary.evidence, alsoMatched: overlapping.map(f => f.code) };
  return [...contradictions, ...invariants.filter(f => f.code !== 'TRUTH-001')];
}

export function detectContradictions({ before, after, network = [] }) {
  const findings = [];
  const failed = relatedFailedRequests(network, after?.url || before?.url);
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
