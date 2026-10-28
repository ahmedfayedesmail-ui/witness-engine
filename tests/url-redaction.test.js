import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { REDACTED, isSensitiveParamName, redactSensitiveUrlText, redactUrlsDeep } from '../src/url-redaction.js';
import { createEvidenceStore, verifyEvidenceBundle } from '../src/evidence.js';
import { writeReplayScript as writeReplay } from '../src/replay.js';
import { writeReplayScript as writeReproductionReplay } from '../src/reproduction.js';

// Magic-link tokens, OAuth codes and signed-URL signatures in query strings or
// fragments must not be written to scan evidence, results or replay scripts.

const SECRET = 'S3CRET-VALUE-123';

test('sensitive query, fragment and userinfo values are redacted', () => {
  const cases = [
    [`https://app.test/reset?token=${SECRET}`, `https://app.test/reset?token=${REDACTED}`],
    [`https://app.test/cb?code=${SECRET}&state=xyz`, `https://app.test/cb?code=${REDACTED}&state=xyz`],
    [`https://app.test/#access_token=${SECRET}&token_type=bearer`, `https://app.test/#access_token=${REDACTED}&token_type=bearer`],
    [`/login?next=%2Fhome&session_id=${SECRET}`, `/login?next=%2Fhome&session_id=${REDACTED}`],
    [`https://cdn.test/f.png?X-Amz-Signature=${SECRET}&X-Amz-Credential=${SECRET}`, `https://cdn.test/f.png?X-Amz-Signature=${REDACTED}&X-Amz-Credential=${REDACTED}`],
    [`https://app.test/p?api%5Fkey=${SECRET}`, `https://app.test/p?api%5Fkey=${REDACTED}`],
    [`https://user:${SECRET}@app.test/`, `https://user:${REDACTED}@app.test/`],
    [`Navigation failed: https://app.test/m?otp=${SECRET} timed out`, `Navigation failed: https://app.test/m?otp=${REDACTED} timed out`],
    [`a[href="/verify?sig=${SECRET}"]`, `a[href="/verify?sig=${REDACTED}"]`]
  ];
  for (const [input, expected] of cases) assert.equal(redactSensitiveUrlText(input), expected, input);
});

test('ordinary parameters, plain text and empty values are left alone', () => {
  for (const value of [
    'https://app.test/search?q=shoes&page=2&sort=price',
    'https://app.test/books?author=ada&keyword=engines',
    'Use code=SAVE10 at checkout',
    'https://app.test/cb?code=',
    'https://app.test/plain',
    'no urls here'
  ]) {
    assert.equal(redactSensitiveUrlText(value), value, value);
  }
  for (const name of ['author', 'keyword', 'q', 'page', 'state']) assert.equal(isSensitiveParamName(name), false, name);
  for (const name of ['token', 'Access_Token', 'code', 'sig', 'reset_token', 'jsessionid', 'password']) assert.equal(isSensitiveParamName(name), true, name);
});

test('redaction is idempotent and deep copies without mutating the input', () => {
  const once = redactSensitiveUrlText(`https://app.test/?token=${SECRET}`);
  assert.equal(redactSensitiveUrlText(once), once);

  const input = {
    url: `https://app.test/?token=${SECRET}`,
    nested: [{ href: `/x?code=${SECRET}` }, 3, null, true],
    [`https://app.test/?sid=${SECRET}|hash`]: 'state-key',
    when: new Date(0)
  };
  const output = redactUrlsDeep(input);
  assert.doesNotMatch(JSON.stringify(output), new RegExp(SECRET));
  assert.match(JSON.stringify(input), new RegExp(SECRET));
  assert.equal(output.nested[1], 3);
  assert.equal(output.nested[2], null);
  assert.equal(output.when, input.when);
});

test('evidence store writes no secret URL values and the chain still verifies', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-url-redaction-'));
  try {
    const store = await createEvidenceStore(dir, { runId: 'redaction', startUrl: `https://app.test/start?token=${SECRET}` });
    await store.append('journey.step', { from: 'https://app.test/', after: { url: `https://app.test/welcome?code=${SECRET}` } });
    await store.append('network', [{ method: 'GET', url: `https://app.test/api/me?access_token=${SECRET}`, status: 200 }]);
    await store.finalize({ status: 'complete', summary: { lastUrl: `https://app.test/#id_token=${SECRET}` } });

    const evidence = await fs.readFile(path.join(dir, 'evidence.jsonl'), 'utf8');
    const manifest = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
    assert.doesNotMatch(evidence, new RegExp(SECRET));
    assert.doesNotMatch(manifest, new RegExp(SECRET));
    assert.match(evidence, /code=REDACTED/);
    assert.match(manifest, /token=REDACTED/);

    const verification = await verifyEvidenceBundle(dir);
    assert.equal(verification.chainValid, true);
    assert.equal(verification.evidenceDigestValid, true);
    assert.deepEqual(verification.failures, []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('replay scripts from both writers contain no secret URL values', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-url-redaction-replay-'));
  try {
    const finding = {
      code: 'JOURNEY-001',
      persona: 'guest',
      page: `https://app.test/reset?token=${SECRET}`,
      evidence: {
        reproduction: { startUrl: `https://app.test/reset?token=${SECRET}`, selector: `a[href="/verify?code=${SECRET}"]`, action: 'Verify' },
        action: { selector: `a[href="/verify?code=${SECRET}"]`, text: 'Verify' }
      }
    };
    for (const write of [writeReplay, writeReproductionReplay]) {
      const relative = await write(dir, finding);
      const script = await fs.readFile(path.join(dir, relative), 'utf8');
      assert.doesNotMatch(script, new RegExp(SECRET));
      assert.match(script, /token=REDACTED/);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
