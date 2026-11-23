import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore } from '../src/evidence.js';
import { loadEvidencePublisherSigner } from '../src/evidence-signing.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildClaimsReport, ClaimsReportError, claimsExitCode } from '../src/claims-report.js';

const ORIGIN = 'http://127.0.0.1:4100';
const PAGE = ORIGIN + '/#/';
const checks = [
  {id: 'price', title: 'Apple Juice is shown at 0.49', personas: ['guest'], when: {pathPattern: '^/$'}, browser: {successPattern: 'Apple Juice 0\\.49'}, api: {method: 'GET', path: '/api/Products/1', expectStatus: 200}, state: {assertions: [{path: 'data.price', equals: 0.49}]}},
  {id: 'name', title: 'Apple Pomace is listed', personas: ['guest'], when: {pathPattern: '^/$'}, browser: {mustContain: ['Apple Pomace']}, api: {method: 'GET', path: '/api/Products/24', expectStatus: 200}, state: {assertions: [{path: 'data.name', equals: 'Apple Pomace'}]}},
  {id: 'banner', title: 'Sale banner is shown', personas: ['guest'], when: {pathPattern: '^/$'}, browser: {successPattern: 'Sale'}, api: {method: 'GET', path: '/api/Products/1', expectStatus: 200}, state: {assertions: [{path: 'data.price', equals: 1.99}]}},
  {id: 'admin', title: 'Admin balance', personas: ['admin'], when: {pathPattern: '^/admin$'}, browser: {successPattern: 'Balance'}, api: {method: 'GET', path: '/api/balance'}, state: {assertions: []}}
];
const priceAssertion = (observed) => [{path: 'data.price', expected: {equals: 0.49}, found: true, observed, ok: observed === 0.49}];
const attempt = (n, verdict) => ({attempt: n, status: 200, bodyHash: 'b'.repeat(64), jsonValid: true, verdict});
const observed = (checkId, verdict, {assertions = [], inconclusiveReason = null, url = ORIGIN + '/api/Products/1'} = {}) => ({schema: 'witness-business-truth-observation.v1', checkId, verdict,
  ...(inconclusiveReason ? {inconclusiveReason} : {}), browser: {url: PAGE, state: 'neutral', visibleClaim: verdict !== 'INCONCLUSIVE', readiness: {status: 'ready', basis: 'settled', elapsedMs: 900}},
  api: {url, status: 200, bodyHash: 'b'.repeat(64), jsonValid: true, observation: {mode: 'same-origin', allowedOrigin: true, headerNames: []}},
  state: {assertions}, verification: {pollAttempts: 2, attempts: [attempt(1, verdict), attempt(2, verdict)]}});
const refused = (promise, code) => assert.rejects(promise, e => e instanceof ClaimsReportError && e.code === code, code);

// A bundle written the way a scan writes one, with one contradiction, one consistent claim and one claim not shown.
async function scanBundle({title = checks[0].title, excerpt = 'shopping_cart 0 Apple Juice 0.49 Apple Pomace 0.89', signer = null, adjudicate = false} = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-claims-'));
  const store = await createEvidenceStore(dir, {runId: 'run-scan', startUrl: ORIGIN + '/', personas: ['guest'], authorization: {authorized: true, authorizationType: 'local-repository', scopes: ['read']}}, {publisherSigner: signer});
  await store.append('license.verified', {plan: 'pro', kid: 'dev-1', trust: 'UNLICENSED-DEV', unlicensedDev: true});
  await store.append('scan.configured', {schema: 'witness-scan-configuration.v1', startUrl: ORIGIN + '/', personas: ['guest'], getPolicy: 'declared-only',
    writePolicy: {schema: 'witness-write-allowlist.v1', entries: [], readOnlyBackends: [], declaredReads: [{method: 'GET', path: '/api/Products/1', reason: 'state'}]}, businessTruth: [{...checks[0], title}, ...checks.slice(1)]});
  await store.append('persona.started', {id: 'guest'});
  await store.append('network.write-guard', {mode: 'enforce', protection: 'partial', coverage: {webSockets: 'refused-before-page-scripts'}});
  await store.append('business-truth.initial-observed', observed('price', 'CONTRADICTION', {assertions: priceAssertion(1.99)}));
  await store.append('business-truth.initial-observed', observed('name', 'CONSISTENT', {url: ORIGIN + '/api/Products/24', assertions: [{path: 'data.name', expected: {equals: 'Apple Pomace'}, found: true, observed: 'Apple Pomace', ok: true}]}));
  await store.append('business-truth.initial-observed', observed('banner', 'INCONCLUSIVE', {inconclusiveReason: 'browser_claim_not_observed'}));
  if (adjudicate) await store.append('business-truth.adjudicated', {checkId: 'price', outcome: {class: 'inconclusive', reason: 'witness-intervention', explanation: 'WITNESS blocked an operation this outcome depends on.', observedVerdict: 'CONTRADICTION'}});
  await store.append('finding.confirmed', {code: 'BUSINESS-TRUTH-001', severity: 'medium', confidence: 'confirmed', page: PAGE, persona: 'guest',
    evidence: {checkId: 'price', browser: {url: PAGE, state: 'neutral', visibleClaim: true, textExcerpt: excerpt}, api: {url: ORIGIN + '/api/Products/1', status: 200, assertions: priceAssertion(1.99)}}});
  await store.append('network.writes-blocked', {persona: 'guest', count: 3, writes: [{method: 'GET', reason: 'read-not-declared'}, {method: 'GET', reason: 'read-not-declared'}, {method: 'POST', reason: 'write-not-allowlisted'}]});
  await store.append('run.completed', {summary: {}});
  await store.finalize({status: 'completed'});
  return dir;
}

// A replay bundle as `witness replay` writes one: its chain starts by naming the scan it re-runs.
async function replayBundle(scanDir, {price = 1.99, headHash = null} = {}) {
  const manifest = JSON.parse(await fs.readFile(path.join(scanDir, 'manifest.json'), 'utf8'));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-claims-replay-'));
  const store = await createEvidenceStore(dir, {runId: 'run-replay', startUrl: PAGE});
  await store.append('replay.of', {schema: 'witness-replay.v1', runId: 'run-scan', headHash: headHash || manifest.headHash, evidenceSha256: manifest.evidenceSha256, code: 'BUSINESS-TRUTH-001', checkId: 'price', persona: 'guest', page: PAGE});
  await store.append('persona.started', {id: 'guest'});
  await store.append('business-truth.initial-observed', observed('price', price === 0.49 ? 'CONSISTENT' : 'CONTRADICTION', {assertions: priceAssertion(price)}));
  await store.append('network.writes-blocked', {persona: 'guest', count: 2, writes: []});
  await store.finalize({status: 'completed'});
  return dir;
}

test('each observed claim gets a verdict from the verified chain, and a replay of this scan is attached to its claim', async () => {
  const scan = await scanBundle();
  const replay = await replayBundle(scan);
  try {
    const {markdown, summary} = await buildClaimsReport({bundle: scan, replays: [replay]});
    assert.match(markdown, /\| 1 \| Apple Juice is shown at 0\.49 \| guest \| CONTRADICTION \| REPRODUCED \|/);
    assert.match(markdown, /\| 2 \| Apple Pomace is listed \| guest \| CONSISTENT \| n\/a \|/);
    assert.match(markdown, /\| 3 \| Sale banner is shown \| guest \| NOT DECIDED \| n\/a \|/);
    assert.match(markdown, /The page showed: `Apple Juice 0\.49`\./);
    assert.match(markdown, /but in the state read `data\.price` was `1\.99` \(expected `0\.49`\)/);
    assert.match(markdown, /Nothing to verify: the page did not show the claim this check verifies\./);
    assert.match(markdown, /Replay: \*\*REPRODUCED\*\*: the same state assertions failed again/);
    assert.match(markdown, /## Declared but not checked[\s\S]*Admin balance/);
    assert.match(markdown, /Requests stopped before reaching the application: 3 \(in the recorded sample of 3: 2 undeclared read\(s\), 1 write attempt/);
    assert.match(markdown, /WebSocket refused before page scripts run/);
    assert.match(markdown, /development licence \(UNLICENSED-DEV\)/);
    assert.match(markdown, /same origin as the page/);
    assert.match(markdown, /Publisher signature: not signed\./);
    assert.doesNotMatch(markdown, /claimed success/);
    assert.deepEqual({claims: summary.claims, contradictions: summary.contradictions, consistent: summary.consistent, notDecided: summary.notDecided, unchecked: summary.unchecked},
      {claims: 3, contradictions: 1, consistent: 1, notDecided: 1, unchecked: ['admin']});
    assert.deepEqual(summary.replays.map(r => [r.checkId, r.status]), [['price', 'reproduced']]);
    assert.equal(summary.unlicensedDev, true);
  } finally { for (const d of [scan, replay]) await fs.rm(d, {recursive: true, force: true}); }
});

test('a bundle that does not verify, or a replay of another scan, is refused instead of reported', async () => {
  const scan = await scanBundle();
  const other = await replayBundle(scan, {headHash: 'f'.repeat(64)});
  const fixed = await replayBundle(scan, {price: 0.49});
  try {
    await refused(buildClaimsReport({bundle: scan, replays: [other]}), 'REPORT_REPLAY_MISMATCH');
    // A replay whose state now agrees is reported against the claim it re-ran.
    const {markdown} = await buildClaimsReport({bundle: scan, replays: [fixed]});
    assert.match(markdown, /\| CONTRADICTION \| NOT REPRODUCED \|/);
    assert.match(markdown, /the state now agrees with the claim/);
    const file = path.join(scan, 'evidence.jsonl');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('1.99', '0.49'));
    await refused(buildClaimsReport({bundle: scan}), 'REPORT_BUNDLE_INVALID');
    await refused(buildClaimsReport({}), 'REPORT_BUNDLE_REQUIRED');
  } finally { for (const d of [scan, other, fixed]) await fs.rm(d, {recursive: true, force: true}); }
});

test('a contradiction WITNESS caused itself is reported as not decided', async () => {
  const scan = await scanBundle({adjudicate: true});
  try {
    const {markdown, summary} = await buildClaimsReport({bundle: scan});
    assert.match(markdown, /\| 1 \| Apple Juice is shown at 0\.49 \| guest \| NOT DECIDED \| n\/a \|/);
    assert.match(markdown, /WITNESS blocked an operation this outcome depends on\./);
    assert.equal(summary.contradictions, 0);
  } finally { await fs.rm(scan, {recursive: true, force: true}); }
});

test('text from the target or the contract cannot add HTML, link syntax or table cells to the report', async () => {
  const scan = await scanBundle({title: 'Price | <img src=x onerror=alert(1)> [click](https://evil.test)', excerpt: 'Apple Juice 0.49`](https://evil.test) <script>'});
  try {
    const {markdown} = await buildClaimsReport({bundle: scan});
    const row = markdown.split('\n').find(l => l.startsWith('| 1 |'));
    assert.equal(row.split(/(?<!\\)\|/).length, 7, row);
    assert.doesNotMatch(markdown, /(?<!\\)<(img|script)/);
    assert.doesNotMatch(markdown, /(?<!\\)\]\(/);
  } finally { await fs.rm(scan, {recursive: true, force: true}); }
});

test('a signed bundle is reported as signed only when its publisher key verifies it', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const keyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-claims-key-'));
  const keyFile = path.join(keyDir, 'operator.pem');
  await fs.writeFile(keyFile, privateKey.export({type: 'pkcs8', format: 'pem'}));
  const scan = await scanBundle({signer: await loadEvidencePublisherSigner({filePath: keyFile, kid: 'operator-1'})});
  try {
    const publicKeys = {'operator-1': publicKey.export({type: 'spki', format: 'pem'})};
    const {markdown, summary} = await buildClaimsReport({bundle: scan, publicKeys});
    assert.match(markdown, /Publisher signature: signed by evidence publisher key `operator-1`; the signature verified\./);
    assert.match(markdown, /--require-evidence-signature/);
    assert.equal(summary.signed, true);
    await assert.rejects(buildClaimsReport({bundle: scan}), e => e instanceof ClaimsReportError && e.code === 'REPORT_BUNDLE_INVALID' && /publisher key was not supplied/.test(e.message));
  } finally { for (const d of [scan, keyDir]) await fs.rm(d, {recursive: true, force: true}); }
});

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'witness.js');

test('--fail-on gives CI an exit code from the verdicts; under not-decided, NOT DECIDED is never a pass', () => {
  const summary = (claims, contradictions, notDecided, unchecked = []) => ({claims, contradictions, notDecided, unchecked});
  assert.equal(claimsExitCode(summary(3, 1, 1)), 0, 'without --fail-on the exit code does not change');
  assert.equal(claimsExitCode(summary(3, 1, 1), 'contradiction'), 10);
  assert.equal(claimsExitCode(summary(3, 1, 1), 'not-decided'), 10, 'a contradiction wins');
  assert.equal(claimsExitCode(summary(2, 0, 1), 'contradiction'), 0);
  assert.equal(claimsExitCode(summary(2, 0, 1), 'not-decided'), 21);
  assert.equal(claimsExitCode(summary(2, 0, 0, ['admin']), 'not-decided'), 21, 'a declared claim that was not checked is not decided');
  assert.equal(claimsExitCode(summary(0, 0, 0), 'not-decided'), 21, 'no claim checked is not a pass');
  assert.equal(claimsExitCode(summary(2, 0, 0), 'not-decided'), 0);
  assert.throws(() => claimsExitCode(summary(1, 0, 0), 'everything'), e => e instanceof ClaimsReportError && e.code === 'REPORT_FAIL_ON_INVALID');
});

test('witness claims report --fail-on: 10 for a contradiction, 21 for a claim not decided, 2 for an unknown value', async () => {
  const scan = await scanBundle();
  const adjudicated = await scanBundle({adjudicate: true});
  const run = (bundle, ...extra) => {
    const r = spawnSync(process.execPath, [BIN, 'claims', 'report', '--bundle', bundle, ...extra], {encoding: 'utf8', timeout: 30_000});
    if (r.error) throw r.error;
    return r;
  };
  try {
    const plain = run(scan);
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout, /3 claim check\(s\): 1 contradiction\(s\), 1 consistent, 1 not decided\./);
    assert.equal(run(scan, '--fail-on', 'contradiction').status, 10);
    assert.equal(run(scan, '--fail-on', 'not-decided').status, 10);
    // The contradiction WITNESS caused itself is not decided: no contradiction, two claims not decided.
    assert.equal(run(adjudicated, '--fail-on', 'contradiction').status, 0);
    assert.equal(run(adjudicated, '--fail-on', 'not-decided').status, 21);
    const bad = run(scan, '--fail-on', 'everything');
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /--fail-on must be "contradiction" or "not-decided"/);
  } finally { for (const d of [scan, adjudicated]) await fs.rm(d, {recursive: true, force: true}); }
});
