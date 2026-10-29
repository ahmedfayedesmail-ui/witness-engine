import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore, verifyEvidenceBundle } from '../src/evidence.js';
import { loadEvidencePublisherSigner } from '../src/evidence-signing.js';
import { compareReplay, readReplayInputs, replayExitCode, replayFinding, ReplayError } from '../src/finding-replay.js';

const ORIGIN = 'http://127.0.0.1:4100';
const check = {id: 'price', when: {pathPattern: '^/$'}, browser: {successPattern: 'Apple Juice 0\\.49'}, api: {method: 'GET', path: '/api/Products/1', expectStatus: 200}, state: {assertions: [{path: 'data.price', equals: 0.49}]}};
const configured = (extra = {}) => ({schema: 'witness-scan-configuration.v1', startUrl: ORIGIN + '/', maxPages: 1, personas: ['guest'], allowSafeActions: false, getPolicy: 'declared-only', readinessTimeoutMs: 4000,
  writePolicy: {schema: 'witness-write-allowlist.v1', entries: [], readOnlyBackends: [], declaredReads: [{method: 'GET', path: '/api/Products/1', reason: 'state read'}]}, businessTruth: [check], ...extra});
const failed = (observed) => [{path: 'data.price', expected: {equals: 0.49}, found: true, observed, ok: false}];
const finding = (page = ORIGIN + '/', extra = {}) => ({code: 'BUSINESS-TRUTH-001', severity: 'medium', confidence: 'confirmed', page, persona: 'guest',
  evidence: {checkId: 'price', api: {url: ORIGIN + '/api/Products/1', status: 200, assertions: failed(1.99)}, ...extra}});
const observation = (verdict, {inconclusiveReason, assertions} = {}) => ({checkId: 'price', verdict, ...(inconclusiveReason ? {inconclusiveReason} : {}), state: {assertions: assertions || []}});
const refused = (promise, code) => assert.rejects(promise, e => e instanceof ReplayError && e.code === code, code);

// A bundle written the way a scan writes one: configuration and findings in the hash chain, then finalized.
async function bundle({config = configured(), findings = [finding()]} = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-replay-'));
  const store = await createEvidenceStore(dir, {runId: 'run-original', startUrl: ORIGIN + '/'});
  if (config) await store.append('scan.configured', config);
  for (const f of findings) await store.append('finding.confirmed', f);
  await store.finalize({status: 'completed'});
  return dir;
}

test('compareReplay: the same failing assertions reproduce; agreeing state or an absent claim do not; an unready page decides nothing', () => {
  const original = failed(1.99);
  const status = (o) => { const c = compareReplay(original, o); return [c.status, c.reason]; };
  assert.deepEqual(status(observation('CONTRADICTION', {assertions: failed(1.99)})), ['reproduced', 'same-assertions-failed']);
  // Another stored value that still disagrees fails the same assertion.
  assert.deepEqual(status(observation('CONTRADICTION', {assertions: failed(2.5)})), ['reproduced', 'same-assertions-failed']);
  assert.deepEqual(status(observation('CONTRADICTION', {assertions: [{path: 'data.name', ok: false}, {path: 'data.price', ok: true}]})), ['changed', 'different-assertions-failed']);
  assert.deepEqual(status(observation('CONSISTENT')), ['not-reproduced', 'state-agrees']);
  assert.deepEqual(status(observation('INCONCLUSIVE', {inconclusiveReason: 'browser_claim_not_observed'})), ['not-reproduced', 'claim-not-shown']);
  assert.deepEqual(status(observation('INCONCLUSIVE', {inconclusiveReason: 'browser_not_ready'})), ['undecided', 'browser_not_ready']);
  assert.deepEqual(status(observation('INCONCLUSIVE', {inconclusiveReason: 'api_unavailable'})), ['undecided', 'api_unavailable']);
  assert.deepEqual(status(null), ['undecided', 'check-not-run']);
  // A sign-in page the original did not show means the session did not hold: undecided, not "fixed".
  const signedOut = {...observation('INCONCLUSIVE', {inconclusiveReason: 'browser_claim_not_observed'}), browser: {state: 'auth-required'}};
  assert.deepEqual(status(signedOut), ['undecided', 'session-not-authenticated']);
  assert.equal(compareReplay(original, signedOut, {originalState: 'auth-required'}).status, 'not-reproduced');
  assert.deepEqual(['reproduced', 'not-reproduced', 'undecided', 'changed'].map(s => replayExitCode({status: s})), [0, 20, 21, 21]);
});

test('readReplayInputs reads the check, policy and finding from the verified chain only', async () => {
  const dir = await bundle();
  try {
    // Files outside the chain are never read: a loosened or redirected copy here changes nothing.
    await fs.writeFile(path.join(dir, 'business-truth-applied.json'), JSON.stringify({schema: 'witness-business-truth.v1', checks: [{...check, api: {path: '/api/admin/reset'}}]}));
    await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify({writeGuard: {getPolicy: 'observe'}}));
    const inputs = await readReplayInputs(dir);
    assert.equal(inputs.check.api.path, '/api/Products/1');
    assert.equal(inputs.configured.getPolicy, 'declared-only');
    assert.deepEqual(inputs.configured.writePolicy.declaredReads.map(d => d.path), ['/api/Products/1']);
    assert.deepEqual(inputs.finding, {checkId: 'price', persona: 'guest', page: ORIGIN + '/', assertions: failed(1.99), browserState: null, profiled: false});
    assert.equal(inputs.bundle.runId, 'run-original');
    assert.match(inputs.bundle.headHash, /^[a-f0-9]{64}$/);
  } finally { await fs.rm(dir, {recursive: true, force: true}); }
});

test('a bundle that does not verify, or lacks what a replay needs, is refused', async () => {
  const dirs = [];
  const make = async (options) => { const dir = await bundle(options); dirs.push(dir); return dir; };
  try {
    const tampered = await make();
    const file = path.join(tampered, 'evidence.jsonl');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('0.49', '0.99'));
    await refused(readReplayInputs(tampered), 'REPLAY_BUNDLE_INVALID');
    // Written by a WITNESS that did not record its configuration in the chain.
    await refused(readReplayInputs(await make({config: null})), 'REPLAY_CONFIGURATION_MISSING');
    await refused(readReplayInputs(await make({findings: [finding(ORIGIN + '/', {action: {text: 'Pay', selector: '#pay'}})]})), 'REPLAY_ACTION_SCOPED');
    await refused(readReplayInputs(await make({config: configured({businessTruth: [{...check, when: {pathPattern: '^/$', actionTextPattern: 'pay'}}]})})), 'REPLAY_ACTION_SCOPED');
    const two = await make({findings: [finding(ORIGIN + '/'), finding(ORIGIN + '/shop')]});
    await refused(readReplayInputs(two), 'REPLAY_FINDING_AMBIGUOUS');
    assert.equal((await readReplayInputs(two, {page: ORIGIN + '/shop'})).finding.page, ORIGIN + '/shop');
    await refused(readReplayInputs(two, {checkId: 'other'}), 'REPLAY_FINDING_NOT_FOUND');
    // A secret-bearing URL is stored redacted, so it cannot be sent again exactly.
    await refused(readReplayInputs(await make({findings: [finding(ORIGIN + '/?token=abc')]})), 'REPLAY_INPUT_REDACTED');
    await refused(readReplayInputs(await make({findings: [finding('http://127.0.0.1:9999/')]})), 'REPLAY_ORIGIN_MISMATCH');
  } finally { for (const dir of dirs) await fs.rm(dir, {recursive: true, force: true}); }
});

test('a persona scanned with a saved session is replayed only with one; the session file is not recorded', async () => {
  const dir = await bundle({config: configured({personas: ['customer'], profiledPersonas: ['customer']}), findings: [{...finding(), persona: 'customer'}]});
  const output = dir + '-replay';
  const profile = dir + '-session.json';
  const calls = [];
  const scan = async (options) => {
    calls.push(options);
    const store = await createEvidenceStore(options.output, {runId: 'run-replay'});
    await store.finalize({status: 'completed'});
    return {runId: 'run-replay', writeGuard: {}, businessTruth: [{checkId: 'price', verdict: 'CONTRADICTION', state: {assertions: failed(1.99)}}]};
  };
  try {
    await refused(replayFinding({bundle: dir, output, scan, authorization: {}}), 'REPLAY_PROFILE_REQUIRED');
    await refused(replayFinding({bundle: dir, output, scan, authorization: {}, profile}), 'REPLAY_PROFILE_MISSING');
    assert.equal(calls.length, 0, 'a refused replay ran a scan');
    await fs.writeFile(profile, JSON.stringify({cookies: [], origins: []}));
    const record = await replayFinding({bundle: dir, output, scan, authorization: {}, profile});
    assert.equal(record.status, 'reproduced');
    assert.deepEqual(calls[0].personaProfiles, {customer: profile});
    assert.equal(record.replay.profileProvided, true);
    assert.doesNotMatch(await fs.readFile(path.join(output, 'replay.json'), 'utf8'), /session\.json/);
  } finally {
    for (const p of [dir, output, profile]) await fs.rm(p, {recursive: true, force: true});
  }
});

test('replayFinding runs the recorded check and policy on one page, writes replay.json, and never overwrites', async () => {
  const dir = await bundle();
  const output = dir + '-replay';
  const calls = [];
  const scan = async (options) => {
    calls.push(options);
    const store = await createEvidenceStore(options.output, {runId: 'run-replay'});
    await store.append('replay.of', options.replayOf);
    await store.finalize({status: 'completed'});
    return {runId: 'run-replay', writeGuard: {blockedWrites: 1, blockedGets: 2, unverifiedReads: 0},
      businessTruth: [{checkId: 'price', verdict: 'CONTRADICTION', browser: {readiness: {status: 'ready'}}, state: {assertions: failed(1.99)}}]};
  };
  try {
    await refused(replayFinding({bundle: dir, output, scan}), 'REPLAY_GRANT_REQUIRED');
    const record = await replayFinding({bundle: dir, output, scan, authorization: {grant: 'test'}, allowPrivate: true});
    assert.equal(record.status, 'reproduced');
    assert.equal(replayExitCode(record), 0);
    const [o] = calls;
    assert.equal(o.url, ORIGIN + '/');
    assert.equal(o.maxPages, 1);
    assert.deepEqual(o.personas, ['guest']);
    assert.equal(o.allowSafeActions, false);
    assert.equal(o.discoverRoutes, false);
    assert.deepEqual(o.contracts, []);
    assert.equal(o.getPolicy, 'declared-only');
    assert.equal(o.readinessTimeoutMs, 4000);
    assert.deepEqual(o.writeAllowlist.declaredReads.map(d => d.path), ['/api/Products/1']);
    assert.deepEqual(o.businessTruth.checks.map(c => c.id), ['price']);
    assert.equal(o.replayOf.runId, 'run-original');
    assert.equal(o.replayOf.headHash, record.original.bundle.headHash);
    assert.deepEqual(record.replay.writeGuard, {blockedWrites: 1, blockedGets: 2, blockedSockets: 0, unverifiedReads: 0});
    assert.equal(record.replay.bundleValid, true);
    assert.equal(JSON.parse(await fs.readFile(path.join(output, 'replay.json'), 'utf8')).status, 'reproduced');
    // The original bundle is only read.
    assert.equal((await verifyEvidenceBundle(dir)).valid, true);
    await refused(replayFinding({bundle: dir, output, scan, authorization: {}}), 'REPLAY_OUTPUT_EXISTS');
    assert.equal(calls.length, 1, 'a refused replay ran a scan');
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
    await fs.rm(output, {recursive: true, force: true});
  }
});

test('a replay signs its own evidence with the operator key it is given', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const dir = await bundle();
  const output = dir + '-replay';
  const keyFile = dir + '-operator.pem';
  await fs.writeFile(keyFile, privateKey.export({type: 'pkcs8', format: 'pem'}));
  const publicKeys = {'operator-1': publicKey.export({type: 'spki', format: 'pem'})};
  const calls = [];
  const scan = async (options) => {
    calls.push(options);
    const signer = await loadEvidencePublisherSigner({filePath: options.evidenceSigningKeyFile, kid: options.evidenceSigningKeyId});
    const store = await createEvidenceStore(options.output, {runId: 'run-replay'}, {publisherSigner: signer});
    await store.append('replay.of', options.replayOf);
    await store.finalize({status: 'completed'});
    return {runId: 'run-replay', writeGuard: {}, businessTruth: [{checkId: 'price', verdict: 'CONTRADICTION', state: {assertions: failed(1.99)}}]};
  };
  try {
    const record = await replayFinding({bundle: dir, output, scan, authorization: {}, publicKeys, evidenceSigningKeyFile: keyFile, evidenceSigningKeyId: 'operator-1'});
    assert.equal(calls[0].evidenceSigningKeyFile, keyFile);
    assert.equal(calls[0].evidenceSigningKeyId, 'operator-1');
    assert.equal(record.replay.bundleValid, true);
    assert.equal(record.replay.signed, true);
    assert.equal((await verifyEvidenceBundle(output, {publicKeys, requireSignature: true})).authenticated, true);
  } finally {
    for (const p of [dir, output, keyFile]) await fs.rm(p, {recursive: true, force: true});
  }
});
