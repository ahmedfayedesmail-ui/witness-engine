import crypto from 'node:crypto';

function normalizeText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, 2400);
}

export function semanticStatus(snapshot = {}) {
  const text = normalizeText(snapshot.text || '');
  const url = String(snapshot.url || '');
  const signals = {
    success: /(success|successful|saved|completed|done|created|updated|approved|thank you|sent|welcome)/i.test(text),
    error: /(error|failed|failure|forbidden|unauthorized|not found|invalid|unable|something went wrong)/i.test(text),
    authRequired: /(sign in|log in|login|authentication required|please authenticate|session expired)/i.test(text),
    forbidden: /(forbidden|access denied|not authorized|permission denied|403)/i.test(text),
    notFound: /(page not found|404|not found)/i.test(text),
    empty: /(nothing here|no results|empty|your cart is empty)/i.test(text)
  };
  const ordered = ['forbidden','authRequired','notFound','error','success','empty'];
  const state = ordered.find(key => signals[key]) || 'neutral';
  return { state, signals, url, title: String(snapshot.title || '').slice(0, 240) };
}

export function contentFingerprint(snapshot = {}) {
  const payload = [
    snapshot.url || '',
    snapshot.title || '',
    normalizeText(snapshot.text || ''),
    `interactiveCount=${Number(snapshot.interactiveCount || 0)}`,
    `interactiveHash=${String(snapshot.interactiveHash || '')}`,
    `formCount=${Number(snapshot.formCount || 0)}`
  ].join('\n');
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
}

export function contractObservation({ before, after, network = [], action = null }) {
  const failed = network.filter(r => Number(r.status) >= 400 || r.error);
  const successful = network.filter(r => Number(r.status) >= 200 && Number(r.status) < 400);
  const beforeState = semanticStatus(before);
  const afterState = semanticStatus(after);
  const moved = before?.url !== after?.url;
  return {
    action: action ? {
      text: String(action.text || ''),
      aria: String(action.aria || ''),
      kind: action.kind || null,
      selector: action.selector || null
    } : null,
    before: { ...beforeState, fingerprint: contentFingerprint(before) },
    after: { ...afterState, fingerprint: contentFingerprint(after) },
    network: { failedCount: failed.length, successfulCount: successful.length },
    transition: moved ? 'route-change' : (contentFingerprint(before) !== contentFingerprint(after) ? 'state-change' : 'no-visible-change'),
    proofLevel: failed.length ? 'degraded' : (moved || contentFingerprint(before) !== contentFingerprint(after) ? 'observed-transition' : 'observed-no-transition')
  };
}
