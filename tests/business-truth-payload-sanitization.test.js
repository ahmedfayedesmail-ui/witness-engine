import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateBusinessTruthObservation } from '../src/business-truth.js';
import { createEvidenceStore, verifyEvidenceBundle } from '../src/evidence.js';

// Issue #210: opaque secret aliases (x-api-key, x-auth-token, secretKey, aws_secret_access_key,
// aws_session_token, ...) inside an observed API value must not reach the evidence chain.
//
// Scope, as implemented in src/business-truth.js: only values an assertion path extracts are
// recorded, and those values pass through redact() (SENSITIVE_KEY) before the observation is
// built. This is defence in depth for key names; it is not a detector of every secret format.

const SECRETS = {
  apiKey: 'SYNTH-APIKEY-7f3a9c',
  authToken: 'SYNTH-AUTHTOKEN-2b8e41',
  secretKey: 'SYNTH-SECRETKEY-c90d12',
  awsSecret: 'SYNTH-AWSSECRET-5e6f77',
  awsSession: 'SYNTH-AWSSESSION-a1b2c3',
<<<<<<< HEAD
=======
  awsAccessKey: 'SYNTH-AWSACCESS-8d9e0f',
>>>>>>> fix/business-truth-payload-sanitization-20261121
  password: 'SYNTH-PASSWORD-d4e5f6',
  refresh: 'SYNTH-REFRESH-0918ab'
};

const check = (assertions) => ({
  id: 'config-state',
  browser: { successPattern: 'Saved' },
  api: { path: '/api/config', expectStatus: 200 },
  state: { assertions }
});

const browser = { url: 'https://app.test/settings', text: 'Saved', state: 'success', persona: 'customer' };
const api = (json) => ({ url: 'https://app.test/api/config', status: 200, contentType: 'application/json', bodyHash: 'h', jsonValid: true, json });

const configObject = () => ({
  region: 'eu-west-1',
  plan: 'pro',
  'x-api-key': SECRETS.apiKey,
<<<<<<< HEAD
  'x-auth-token': SECRETS.authToken,
  secretKey: SECRETS.secretKey,
  credentials: {
=======
  'X-API-KEY': SECRETS.apiKey,
  'x_api_key': SECRETS.apiKey,
  'api_key': SECRETS.apiKey,
  'x-auth-token': SECRETS.authToken,
  secretKey: SECRETS.secretKey,
  credentials: {
    aws_access_key_id: SECRETS.awsAccessKey,
>>>>>>> fix/business-truth-payload-sanitization-20261121
    aws_access_key_region: 'eu-west-1',
    aws_secret_access_key: SECRETS.awsSecret,
    aws_session_token: SECRETS.awsSession
  },
  users: [
    { name: 'Ada', password: SECRETS.password },
    { name: 'Lin', refresh_token: SECRETS.refresh }
  ]
});

test('an extracted object value has every opaque secret alias redacted, in the observation and the finding', () => {
  // notEquals on the whole object so the check contradicts and a finding is built too.
  const out = evaluateBusinessTruthObservation(
    { ...check([{ path: 'config', notEquals: configObject() }]), when: { pathPattern: '/settings' } },
    { browser, api: api({ config: configObject() }) }
  );
  assert.equal(out.verdict, 'CONTRADICTION');

  const recorded = JSON.stringify({ observation: out.observation, finding: out.finding, assertions: out.assertionResults });
  for (const [name, value] of Object.entries(SECRETS)) assert.doesNotMatch(recorded, new RegExp(value), name + ' must not be recorded');

  const observed = out.observation.state.assertions[0].observed;
  assert.equal(observed['x-api-key'], '[REDACTED]');
  assert.equal(observed['x-auth-token'], '[REDACTED]');
  assert.equal(observed.secretKey, '[REDACTED]');
  assert.equal(observed.credentials.aws_secret_access_key, '[REDACTED]');
  assert.equal(observed.credentials.aws_session_token, '[REDACTED]');
  assert.equal(observed.users[0].password, '[REDACTED]');
  assert.equal(observed.users[1].refresh_token, '[REDACTED]');
});

test('legitimate fields next to the secrets are kept', () => {
  const out = evaluateBusinessTruthObservation(check([{ path: 'config', notEquals: null }]), { browser, api: api({ config: configObject() }) });
  const observed = out.observation.state.assertions[0].observed;
  assert.equal(observed.region, 'eu-west-1');
  assert.equal(observed.plan, 'pro');
  assert.equal(observed.credentials.aws_access_key_region, 'eu-west-1');
  assert.equal(observed.users[0].name, 'Ada');
  assert.equal(observed.users[1].name, 'Lin');
});

test('key matching is case-insensitive', () => {
  const out = evaluateBusinessTruthObservation(check([{ path: 'headers', notEquals: null }]), {
    browser,
    api: api({ headers: { 'X-API-KEY': SECRETS.apiKey, Authorization: 'Bearer ' + SECRETS.authToken, 'Set-Cookie': 'sid=' + SECRETS.refresh, SecretKey: SECRETS.secretKey, Accept: 'application/json' } })
  });
  const observed = out.observation.state.assertions[0].observed;
  assert.equal(observed['X-API-KEY'], '[REDACTED]');
  assert.equal(observed.Authorization, '[REDACTED]');
  assert.equal(observed['Set-Cookie'], '[REDACTED]');
  assert.equal(observed.SecretKey, '[REDACTED]');
  assert.equal(observed.Accept, 'application/json');
});

test('a scalar compared by an assertion keeps its value, so verdicts are unchanged', () => {
  const out = evaluateBusinessTruthObservation(check([{ path: 'config.plan', equals: 'pro' }]), { browser, api: api({ config: configObject() }) });
  assert.equal(out.verdict, 'CONSISTENT');
  assert.equal(out.observation.state.assertions[0].observed, 'pro');
});

test('sibling fields an assertion does not extract are never recorded', () => {
  const out = evaluateBusinessTruthObservation(check([{ path: 'config.region', equals: 'eu-west-1' }]), { browser, api: api({ config: configObject() }) });
  const recorded = JSON.stringify(out.observation);
  for (const value of Object.values(SECRETS)) assert.doesNotMatch(recorded, new RegExp(value));
});

test('redaction happens before hashing: the persisted chain holds no synthetic secret and still verifies', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-payload-sanitize-'));
  try {
    const out = evaluateBusinessTruthObservation(check([{ path: 'config', notEquals: null }]), { browser, api: api({ config: configObject() }) });
    const store = await createEvidenceStore(dir, { runId: 'sanitize-test', startUrl: 'https://app.test/' });
    // The scanner appends the observation exactly like this (src/scanner.js, business-truth.initial-observed).
    await store.append('business-truth.initial-observed', out.observation);
    await store.finalize({ status: 'complete' });

    const evidence = await fs.readFile(path.join(dir, 'evidence.jsonl'), 'utf8');
    const manifest = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
    for (const [name, value] of Object.entries(SECRETS)) {
      assert.doesNotMatch(evidence, new RegExp(value), name + ' must not be persisted');
      assert.doesNotMatch(manifest, new RegExp(value), name + ' must not be in the manifest');
    }
    assert.match(evidence, /\[REDACTED\]/);
    assert.match(evidence, /eu-west-1/);

    const verification = await verifyEvidenceBundle(dir);
    assert.equal(verification.chainValid, true);
    assert.equal(verification.evidenceDigestValid, true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
<<<<<<< HEAD
=======

test('a scalar secret value extracted directly by assertion path is redacted before persistence', async () => {
  // An assertion that extracts the secret itself (e.g., path: 'credentials.aws_secret_access_key')
  // returns the secret as the observed scalar. This must be redacted before evidence persistence.
  const out = evaluateBusinessTruthObservation(
    check([{ path: 'credentials.aws_secret_access_key', notEquals: null }]),
    { browser, api: api(configObject()) }
  );

  assert.equal(out.observation.state.assertions[0].found, true);
  assert.equal(out.observation.state.assertions[0].observed, '[REDACTED]');
  assert.equal(out.observation.state.assertions[0].ok, true);
  // The secret is redacted but the verdict (notEquals: null) is still correct.
});
>>>>>>> fix/business-truth-payload-sanitization-20261121
