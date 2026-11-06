// Readiness: whether a page has shown what the applicable checks are about, or has stopped changing,
// before WITNESS reads it. A single-page application renders after the document loads, so a snapshot
// taken a fixed time after DOMContentLoaded can miss content that is merely late.
//
// Bounded: it waits at most timeoutMs and then reports how far it got. It never waits for the whole
// network to go idle: long-polling and streaming connections never finish, so a request in flight for
// longer than longRequestMs no longer holds readiness back.
//
//   ready, basis 'expectations-met'  every claim the applicable checks name is visible
//   ready, basis 'settled'           the text was stable for quietMs with no short request in flight
//                                    (absentQuietMs when a named claim is still missing: absence needs
//                                    longer evidence than presence)
//   incomplete                       the timeout passed while the page was still changing or loading
// An incomplete result is evidence that the page was not observed, never that a claim is absent.

export const READINESS_DEFAULTS = Object.freeze({timeoutMs: 6000, intervalMs: 150, quietMs: 500, absentQuietMs: 1500, longRequestMs: 2000});
export const MAX_READINESS_TIMEOUT_MS = 30000;
// Same cap as snapshotPage, so a claim counted as visible here is also in the text checks evaluate.
const TEXT_LIMIT = 5000;
const TRACKED_TYPES = new Set(['document', 'xhr', 'fetch']);

const readText = (page) => page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 5000));

/** Counts the page's document, XHR and fetch requests in flight. Attach before navigating. */
export function createRequestTracker(page, {now = Date.now} = {}) {
  const pending = new Map();
  const ended = new WeakSet();
  const keyOf = (request) => { try { return String(request.method()) + ' ' + String(request.url()); } catch { return null; } };
  const start = (request) => {
    try { if (!TRACKED_TYPES.has(String(request.resourceType()))) return; } catch { return; }
    const key = keyOf(request);
    if (!key) return;
    if (!pending.has(key)) pending.set(key, []);
    pending.get(key).push(now());
  };
  // Playwright reports a finished request as both 'response' and 'requestfinished' with the same object.
  const end = (request) => {
    if (!request || typeof request !== 'object') return;
    if (ended.has(request)) return;
    ended.add(request);
    const key = keyOf(request);
    const list = key && pending.get(key);
    if (!list) return;
    list.shift();
    if (!list.length) pending.delete(key);
  };
  page.on('request', start);
  page.on('requestfinished', end);
  page.on('requestfailed', end);
  page.on('response', (response) => { try { end(response.request()); } catch {} });
  return Object.freeze({
    inFlight(at = now(), longRequestMs = READINESS_DEFAULTS.longRequestMs) {
      let short = 0; let long = 0;
      for (const list of pending.values()) for (const startedAt of list) { if (at - startedAt >= longRequestMs) long += 1; else short += 1; }
      return {short, long};
    }
  });
}

/**
 * Wait until the page is ready to be read, at most timeoutMs. expectations: [{id, met(text)}], usually
 * the claims of the business-truth checks that apply to this page. Returns a witness-readiness.v1 record.
 */
export async function waitForReadiness(page, {expectations = [], tracker = null, now = Date.now, read = readText, ...options} = {}) {
  const o = {...READINESS_DEFAULTS};
  for (const [k, v] of Object.entries(options)) if (Number.isFinite(v) && k in o) o[k] = v;
  o.timeoutMs = Math.min(MAX_READINESS_TIMEOUT_MS, Math.max(0, o.timeoutMs));
  const startedAt = now();
  let lastText = null; let stableSince = startedAt; let samples = 0;
  for (;;) {
    let text;
    try { text = String((await read(page)) ?? '').slice(0, TEXT_LIMIT); } catch { text = lastText ?? ''; }
    samples += 1;
    const at = now();
    if (text !== lastText) { lastText = text; stableSince = at; }
    const met = expectations.filter(e => { try { return e.met(text); } catch { return false; } }).map(e => e.id);
    const unmet = expectations.map(e => e.id).filter(id => !met.includes(id));
    const inFlight = tracker ? tracker.inFlight(at, o.longRequestMs) : {short: 0, long: 0};
    const elapsedMs = at - startedAt;
    const record = (status, basis) => ({schema: 'witness-readiness.v1', status, basis, elapsedMs, samples, timeoutMs: o.timeoutMs, expectations: {met, unmet}, inFlight});
    if (expectations.length && !unmet.length) return record('ready', 'expectations-met');
    const quietNeeded = unmet.length ? o.absentQuietMs : o.quietMs;
    if (at - stableSince >= quietNeeded && inFlight.short === 0) return record('ready', 'settled');
    if (elapsedMs >= o.timeoutMs) return record('incomplete', inFlight.short ? 'requests-in-flight' : 'still-changing');
    await page.waitForTimeout(o.intervalMs);
  }
}
