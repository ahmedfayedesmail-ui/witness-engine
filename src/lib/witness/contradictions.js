import { classifyUiChange } from './ui-claims.js';

// Resource types that cannot carry the outcome of a user action (a failed image or font is not a failed save).
const STATIC_RESOURCE_TYPES = new Set(['image', 'font', 'stylesheet', 'media', 'manifest', 'texttrack', 'script']);

function hostOf(url, base) {
  try {
    return new URL(String(url || ''), base || undefined).hostname.replace(/^[|]$/g, '').toLowerCase().replace(/^www./, '') || null;
  } catch { return null; }
}

// Same host, or one host is a subdomain of the other (shop.example.test and api.shop.example.test).
// Sibling hosts that share only a parent domain (two github.io sites) are not related by this rule.
function hostsRelated(a, b) {
  if (a === b) return true;
  if (/^[d.]+$/.test(a) || a.includes(':') || /^[d.]+$/.test(b) || b.includes(':')) return false;
  return a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/**
 * Failed requests that can bear on what the page shows: any write, and reads the browser marked
 * same-origin or same-site (Sec-Fetch-Site, recorded as fetchSite when the runtime exposes it). Without
 * that header, a read is related when its host is the page host or a subdomain relation of it. A failed
 * third-party read (analytics, ads) or a static asset says nothing about the user's action.
 */
export function relatedFailedRequests(network = [], pageUrl = null) {
  const pageHost = hostOf(pageUrl);
  // A request WITNESS blocked, or a backend refused because WITNESS ran it read-only, is not the target failing.
  return (network || []).filter(r => (Number(r?.status) >= 400 || r?.error) && !(r.intervention && r.intervention.kind !== 'rewritten')).filter(r => {
    if (STATIC_RESOURCE_TYPES.has(String(r.resourceType || '').toLowerCase())) return false;
    const method = String(r.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return true;
    const fetchSite = String(r.fetchSite || '').toLowerCase();
    if (['same-origin', 'same-site', 'none'].includes(fetchSite)) return true;
    if (fetchSite === 'cross-site') return false;
    const host = hostOf(r.url, pageUrl || undefined);
    return !pageHost || !host || hostsRelated(host, pageHost);
  });
}

const SEVERITY_RANK = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

// CONTRADICTION-001, TRUTH-001 and a no-success-on-network-error contract all describe one occurrence when
// they fire on the same transition: success shown, related request failed. Keep CONTRADICTION-001, record
// the others on it (alsoMatched, alsoViolates) and take the highest severity, so the occurrence is counted
// once and still blocks as strongly as its strictest policy. Other contract types are distinct violations.
export function mergeOverlappingFindings(contradictions = [], invariants = [], contractFindings = []) {
  const primary = contradictions.find(f => f.code === 'CONTRADICTION-001');
  if (!primary) return [...contradictions, ...invariants, ...contractFindings];
  const overlapping = invariants.filter(f => f.code === 'TRUTH-001');
  const sameOccurrence = contractFindings.filter(f => f.contractType === 'no-success-on-network-error');
  if (!overlapping.length && !sameOccurrence.length) return [...contradictions, ...invariants, ...contractFindings];
  const evidence = { ...primary.evidence };
  if (overlapping.length) evidence.alsoMatched = overlapping.map(f => f.code);
  if (sameOccurrence.length) evidence.alsoViolates = sameOccurrence.map(f => ({ code: f.code, contractId: f.evidence?.contractId || null, severity: f.severity }));
  primary.evidence = evidence;
  for (const f of sameOccurrence) if ((SEVERITY_RANK[f.severity] ?? -1) > (SEVERITY_RANK[primary.severity] ?? -1)) primary.severity = f.severity;
  return [...contradictions, ...invariants.filter(f => f.code !== 'TRUTH-001'), ...contractFindings.filter(f => !sameOccurrence.includes(f))];
}

export function detectContradictions({ before, after, network = [] }) {
  const findings = [];
  const failed = relatedFailedRequests(network, after?.url || before?.url);
  const afterText = String(after?.text || '');
  // Only what the action changed is read: a footer "Report an error" link or a "Saved items" menu is not its outcome.
  const uiClaim = classifyUiChange(before?.text, afterText);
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
  // The page changed after a failed request but the change says neither success nor error. A success claim is
  // CONTRADICTION-001 and an error or mixed message is a clear error state, so neither is reported again here.
  // A neutral change (a counter, a spinner, an unrelated widget) does not prove the failure was hidden from
  // the user, so the finding is observed for review, never confirmed.
  if (before?.url === after?.url && before?.textHash && after?.textHash && before.textHash !== after.textHash && failed.length && uiClaim.kind === 'neutral') {
    findings.push({
      code: 'CONTRADICTION-002',
      severity: 'medium',
      title: 'Page state changed after a failed request without a clear error state',
      evidence: { beforeUrl: before.url, afterUrl: after.url, failedRequests: failed.slice(0, 10), uiClaim },
      confidence: 'observed'
    });
  }
  return findings;
}
