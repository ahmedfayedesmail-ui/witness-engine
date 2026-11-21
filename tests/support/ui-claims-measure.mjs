// Measure the success/error detectors of a WITNESS source tree on the labelled corpus.
// Usage: node tests/support/ui-claims-measure.mjs [path-to-src] [--list-holdout]
// Holdout misses are listed only with --list-holdout, so the holdout is not read while tuning.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { corpus } from './ui-claims-corpus.mjs';

const root = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : new URL('../../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const listHoldout = process.argv.includes('--list-holdout');
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { detectContradictions } = await load('contradictions.js');
const { detectPageIssues } = await load('detectors.js');
const { evaluateContracts } = await load('contracts.js');
const exploration = await load('exploration.js');

const PAGE = 'https://shop.example.test/checkout';
const NETWORK = {
  related: [{ method: 'POST', url: 'https://shop.example.test/api/order', status: 500, resourceType: 'fetch' }],
  'third-party': [{ method: 'GET', url: 'https://analytics.vendor.test/collect', status: 404, resourceType: 'fetch' }]
};
// The in-page keyword label from snapshotPage, before any re-reading in Node.
const inPageState = (text) => /forbidden|access denied|permission denied|403/i.test(text) ? 'forbidden'
  : /sign in|log in|login|authentication required|session expired/i.test(text) ? 'auth-required'
  : /page not found|404|not found/i.test(text) ? 'not-found'
  : /error|failed|failure|invalid|something went wrong/i.test(text) ? 'error'
  : /success|successful|saved|completed|created|updated|welcome|thank you/i.test(text) ? 'success' : 'neutral';
const pageState = (text) => exploration.refinedPageState ? exploration.refinedPageState(inPageState(text), text) : inPageState(text);
const contract = { id: 'pay', severity: 'high', type: 'no-success-on-network-error', when: { pathPattern: '/checkout' } };

const results = {};
function add(set, detector, expected, actual, id) {
  const t = ((results[set] ||= {})[detector] ||= { tp: 0, fp: 0, fn: 0, tn: 0, fpIds: [], fnIds: [] });
  if (expected && actual) t.tp += 1;
  else if (!expected && actual) { t.fp += 1; t.fpIds.push(id); }
  else if (expected && !actual) { t.fn += 1; t.fnIds.push(id); }
  else t.tn += 1;
}

for (const c of corpus) {
  const network = NETWORK[c.network];
  const before = { url: PAGE, text: c.beforeText, textHash: 'b' };
  const after = { url: PAGE, text: c.afterText, textHash: 'a' };
  const contradictions = detectContradictions({ before, after, network });
  const c001 = contradictions.some(f => f.code === 'CONTRADICTION-001');
  const c002 = contradictions.find(f => f.code === 'CONTRADICTION-002');
  const related = c.network === 'related';
  add(c.set, 'CONTRADICTION-001', related && c.change === 'success', c001, c.id);
  add(c.set, 'CONTRADICTION-002 reported', related && c.change === 'neutral', Boolean(c002), c.id);
  add(c.set, 'CONTRADICTION-002 confirmed', false, c002?.confidence === 'confirmed', c.id);
  const truth = detectPageIssues({ url: PAGE, state: pageState(c.afterText), text: c.afterText, failedRequests: [] }).some(f => f.code === 'TRUTH-003');
  add(c.set, 'TRUTH-003', c.pageError, truth, c.id);
  const contractFires = evaluateContracts({ contracts: [contract], page: { url: PAGE, text: c.afterText }, after, before, network }).length > 0;
  add(c.set, 'Payment contract', related && c.change === 'success', contractFires, c.id);
}

console.log(`source: ${root}`);
for (const [set, detectors] of Object.entries(results)) {
  const n = corpus.filter(c => c.set === set).length;
  console.log(`\n## ${set} (${n} pages)`);
  for (const [name, t] of Object.entries(detectors)) {
    const ids = set === 'dev' || listHoldout ? `${t.fpIds.length ? ` | false alarms: ${t.fpIds.join(' ')}` : ''}${t.fnIds.length ? ` | misses: ${t.fnIds.join(' ')}` : ''}` : '';
    console.log(`${name}: TP ${t.tp} FP ${t.fp} FN ${t.fn} TN ${t.tn}${ids}`);
  }
}
