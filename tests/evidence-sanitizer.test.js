import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createEvidenceStore, verifyEvidenceBundle } from '../src/evidence.js';
import { sanitizeEvidencePayload, serializeEvidenceArtifact } from '../src/evidence-sanitizer.js';
import { saveScreenshot, writeReplayScript } from '../src/reproduction.js';
import { updateBehaviorMemory } from '../src/memory.js';
import { writeReplayScript as writeLegacyReplayScript } from '../src/replay.js';
import {
  buildCriticalWorkflowProof,
  signCriticalWorkflowProof,
  verifyCriticalWorkflowProof,
  writeCriticalWorkflowProof
} from '../src/critical-workflow-proof.js';

function temporaryDirectory(prefix = 'witness-evidence-sanitize-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function makeProbeSet() {
  const github = 'ghp_SYNTHETIC_EVIDENCE_PROBE_1234567890ABCDEF';
  const provider = 'sk_test_SYNTHETIC1234567890ABCDEF';
  const jwt = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJzeW50aGV0aWMifQ.c3ludGhldGlj';
  const email = 'probe.user@example.test';
  const query = 'RAW_QUERY_EVIDENCE_PROBE_12345';
  const password = 'RawPasswordProbe-456XYZ';
  const focusedValue = 'RawFocusedValue-778899';
  const encodedGithub = [...github].map((character) =>
    '%' + character.charCodeAt(0).toString(16).padStart(2, '0')
  ).join('');
  return { github, provider, jwt, email, query, password, focusedValue, encodedGithub };
}

function syntheticJourneyPayload(probes) {
  return {
    persona: 'guest',
    from: 'https://app.test/session/' + probes.encodedGithub + '?token=' + probes.query + '&view=dashboard',
    action: {
      kind: 'safe-candidate',
      text: 'Open catalog for ' + probes.email + ' with ' + probes.provider,
      href: '/continue?access_token=' + probes.provider,
      selector: '[data-test="' + probes.jwt + '"]'
    },
    status: 'observed',
    before: {
      url: 'https://app.test/orders/' + probes.email + '?page=2',
      title: 'Welcome',
      text: 'Welcome ' + probes.email + '. Bearer ' + probes.github,
      focusedElement: { tag: 'input', id: 'login', aria: 'Account ' + probes.email, value: probes.focusedValue }
    },
    after: {
      url: '/profile?state=' + probes.query,
      text: 'password=' + probes.password
    },
    error: 'request failed for https://app.test/callback?code=' + probes.query
  };
}

function syntheticSigner(privateKey, kid = 'sanitizer-test-key') {
  return {
    kid,
    sign: (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')
  };
}

test('typed sanitization is deterministic and redacts nested journey, URL, and focused-element data', () => {
  const probes = makeProbeSet();
  const payload = syntheticJourneyPayload(probes);
  const sanitized = sanitizeEvidencePayload('journey.step', payload);
  const sanitizedAgain = sanitizeEvidencePayload('journey.step', payload);

  assert.deepEqual(sanitizedAgain, sanitized);
  assert.equal(sanitized.status, 'observed');
  assert.equal(sanitized.action.kind, 'safe-candidate');
  assert.equal(sanitized.before.focusedElement.value, '[REDACTED]');
  assert.match(sanitized.action.text, /^Open catalog for \[REDACTED\] with \[REDACTED\]$/);
  assert.match(sanitized.from, /REDACTED/);
  assert.match(sanitized.from, /view=/);
  assert.doesNotMatch(sanitized.from, /dashboard/);

  const compositeIndex = sanitizeEvidencePayload('memory.snapshot', {
    key: 'guest|/account?session=' + probes.query + '|safe-action'
  });
  assert.doesNotMatch(compositeIndex.key, new RegExp(probes.query));
  assert.match(compositeIndex.key, /\|safe-action$/);

  const serialized = serializeEvidenceArtifact({ schema: 'scan-result.v1', journey: payload });
  for (const probe of [probes.github, probes.provider, probes.jwt, probes.email, probes.query, probes.password, probes.focusedValue]) {
    assert.equal(serialized.includes(probe), false, 'raw synthetic probe unexpectedly persisted');
  }
  assert.match(serialized, /scan-result\.v1/);
  assert.match(serialized, /safe-candidate/);
  assert.match(serialized, /observed/);
});

test('secret-like field aliases redact opaque values without erasing token-count telemetry', () => {
  const probes = {
    apiKey: 'opaque-x-api-key-probe-2026-10-21-A7Q9',
    authToken: 'opaque-x-auth-token-probe-2026-10-21-B8R4',
    secretKey: 'opaque-secret-key-probe-2026-10-21-C9S3',
    awsSecretAccessKey: 'opaque-aws-secret-access-key-probe-2026-10-21-D2T8',
    awsSessionToken: 'opaque-aws-session-token-probe-2026-10-21-E3U7',
    genericToken: 'opaque-generic-token-probe-2026-10-21-F4V6'
  };
  const payload = {
    headers: {
      'x-api-key': probes.apiKey,
      'x-auth-token': probes.authToken,
      authorizationToken: probes.genericToken
    },
    credentials: {
      secretKey: probes.secretKey,
      aws_secret_access_key: probes.awsSecretAccessKey,
      aws_session_token: probes.awsSessionToken,
      token: probes.genericToken
    },
    telemetry: {
      tokenCount: 12,
      transitionTokenCount: 3
    }
  };

  const sanitized = sanitizeEvidencePayload('api.response', payload);
  for (const probe of Object.values(probes)) {
    assert.equal(JSON.stringify(sanitized).includes(probe), false, 'opaque secret probe unexpectedly survived');
  }
  assert.equal(sanitized.headers['x-api-key'], '[REDACTED]');
  assert.equal(sanitized.headers['x-auth-token'], '[REDACTED]');
  assert.equal(sanitized.headers.authorizationToken, '[REDACTED]');
  assert.equal(sanitized.credentials.secretKey, '[REDACTED]');
  assert.equal(sanitized.credentials.aws_secret_access_key, '[REDACTED]');
  assert.equal(sanitized.credentials.aws_session_token, '[REDACTED]');
  assert.equal(sanitized.credentials.token, '[REDACTED]');
  assert.equal(sanitized.telemetry.tokenCount, 12);
  assert.equal(sanitized.telemetry.transitionTokenCount, 3);
});

test('secret-like names redact paired values in header arrays', () => {
  const probes = {
    apiKey: 'opaque-header-api-key-probe-2026-10-21-H5W2',
    auth: 'opaque-header-auth-probe-2026-10-21-J6X3',
    cookie: 'opaque-header-cookie-probe-2026-10-21-K7Y4'
  };
  const payload = {
    requestHeaders: [
      { name: 'X-Api-Key', value: probes.apiKey },
      { key: 'Authorization', value: probes.auth },
      { headerName: 'Cookie', value: probes.cookie },
      { name: 'Accept', value: 'application/json' }
    ]
  };
  const sanitized = sanitizeEvidencePayload('network.request', payload);

  for (const probe of Object.values(probes)) {
    assert.equal(JSON.stringify(sanitized).includes(probe), false, 'opaque header secret unexpectedly survived');
  }
  assert.equal(sanitized.requestHeaders[0].name, 'X-Api-Key');
  assert.equal(sanitized.requestHeaders[0].value, '[REDACTED]');
  assert.equal(sanitized.requestHeaders[1].value, '[REDACTED]');
  assert.equal(sanitized.requestHeaders[2].value, '[REDACTED]');
  assert.equal(sanitized.requestHeaders[3].value, 'application/json');
});

test('safe labels and blocked decisions remain useful after sanitization', () => {
  const safeDecision = sanitizeEvidencePayload('planner.decision', {
    status: 'allowed',
    reason: 'same-origin-safe-action',
    action: { kind: 'link-navigation', text: 'Browse catalog', href: 'https://app.test/catalog' }
  });
  const blockedDecision = sanitizeEvidencePayload('planner.decision', {
    status: 'blocked',
    reason: 'cross-origin-navigation-denied',
    action: { kind: 'link-navigation', text: 'Open external documentation', href: 'https://outside.test/docs' }
  });

  assert.equal(safeDecision.status, 'allowed');
  assert.equal(safeDecision.action.text, 'Browse catalog');
  assert.equal(blockedDecision.status, 'blocked');
  assert.equal(blockedDecision.reason, 'cross-origin-navigation-denied');
  assert.equal(blockedDecision.action.text, 'Open external documentation');
  assert.equal(blockedDecision.action.href, 'https://outside.test/docs');
});

test('sanitization runs before append and hash; the signed evidence bundle remains verifiable', async () => {
  const probes = makeProbeSet();
  const dir = await temporaryDirectory();
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const store = await createEvidenceStore(dir, {
    runId: 'synthetic-sanitizer-run',
    startUrl: 'https://app.test/login?token=' + probes.query
  }, {
    publisherSigner: syntheticSigner(privateKey)
  });

  await store.append('journey.step', syntheticJourneyPayload(probes));
  await store.append('planner.decision', {
    status: 'blocked',
    action: { kind: 'destructive', text: 'Delete account safely' },
    note: 'contact ' + probes.email
  });
  const manifest = await store.finalize({
    status: 'complete',
    summary: { note: 'password=' + probes.password }
  });

  const evidenceRaw = await fs.readFile(path.join(dir, 'evidence.jsonl'), 'utf8');
  const manifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
  for (const probe of [probes.github, probes.provider, probes.jwt, probes.email, probes.query, probes.password, probes.focusedValue]) {
    assert.equal(evidenceRaw.includes(probe), false, 'raw probe found in evidence.jsonl');
    assert.equal(manifestRaw.includes(probe), false, 'raw probe found in manifest.json');
  }

  const rows = evidenceRaw.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(rows[0].type, 'journey.step');
  assert.equal(rows[0].payload.status, 'observed');
  assert.equal(rows[1].payload.status, 'blocked');
  assert.equal(manifest.schema, 'witness-evidence.v1');

  const verified = await verifyEvidenceBundle(dir, {
    publicKeys: { 'sanitizer-test-key': publicKey },
    requireSignature: true
  });
  assert.equal(verified.valid, true);
  assert.equal(verified.authenticated, true);
  assert.equal(verified.chainValid, true);
  assert.equal(verified.evidenceDigestValid, true);
  assert.equal(verified.publisherSignature.valid, true);
});

test('replay source is sanitized, and screenshots fail closed when page surfaces contain sensitive probes', async () => {
  const probes = makeProbeSet();
  const dir = await temporaryDirectory();
  const replay = await writeReplayScript(dir, {
    code: 'JOURNEY-001',
    persona: 'guest',
    page: 'https://app.test/session/' + probes.encodedGithub + '?token=' + probes.query,
    evidence: {
      reproduction: {
        startUrl: 'https://app.test/session/' + probes.encodedGithub + '?token=' + probes.query,
        selector: '[data-test="' + probes.jwt + '"]',
        action: 'Continue as ' + probes.email + ' using ' + probes.provider
      },
      action: { kind: 'safe-candidate', text: 'Continue as ' + probes.email }
    }
  });
  const replayRaw = await fs.readFile(path.join(dir, replay), 'utf8');
  for (const probe of [probes.github, probes.provider, probes.jwt, probes.email, probes.query]) {
    assert.equal(replayRaw.includes(probe), false, 'raw probe found in replay source');
  }
  assert.match(replayRaw, /REDACTED/);

  const legacyReplay = await writeLegacyReplayScript(dir, {
    code: 'JOURNEY-002',
    persona: 'guest',
    page: 'https://app.test/session/' + probes.encodedGithub + '?token=' + probes.query,
    evidence: {
      reproduction: {
        startUrl: 'https://app.test/session/' + probes.encodedGithub + '?token=' + probes.query,
        selector: '[data-test="' + probes.jwt + '"]',
        action: 'Continue as ' + probes.email + ' using ' + probes.provider
      },
      action: { kind: 'safe-candidate', text: 'Continue as ' + probes.email }
    }
  });
  const legacyReplayRaw = await fs.readFile(path.join(dir, legacyReplay), 'utf8');
  for (const probe of [probes.github, probes.provider, probes.jwt, probes.email, probes.query]) {
    assert.equal(legacyReplayRaw.includes(probe), false, 'raw probe found in alternate replay source');
  }
  assert.match(legacyReplayRaw, /REDACTED/);

  let screenshotCalled = false;
  const fakePage = {
    evaluate: async () => ({
      url: 'https://app.test/profile?token=' + probes.query,
      title: 'Welcome',
      text: 'Signed in as ' + probes.email,
      formFields: [],
      links: []
    }),
    screenshot: async () => { screenshotCalled = true; }
  };
  const screenshot = await saveScreenshot(fakePage, dir, 'sensitive-page');
  assert.equal(screenshot, null);
  assert.equal(screenshotCalled, false);
});

test('regression memory persistence also omits synthetic route and action probes', async () => {
  const probes = makeProbeSet();
  const dir = await temporaryDirectory('witness-memory-sanitize-');
  const memoryPath = path.join(dir, 'memory.json');
  const sentinel = { gate: { status: 'PASS' }, risk: { riskBand: 'LOW', riskScore: 0 } };
  const result = {
    runId: 'synthetic-memory-run',
    mode: 'full',
    repository: { git: { head: 'a'.repeat(40) } },
    pages: [{
      persona: 'guest',
      url: 'https://app.test/account?email=' + probes.email,
      state: 'neutral',
      transitions: [{
        from: 'https://app.test/session/' + probes.encodedGithub + '?token=' + probes.query,
        action: { kind: 'safe-candidate', text: 'Continue ' + probes.email, href: 'https://app.test/next?token=' + probes.provider },
        status: 'observed',
        after: { url: 'https://app.test/next?state=' + probes.query, state: 'neutral' }
      }]
    }],
    findings: [],
    summary: { confirmedFindings: 0, blocked: [] },
    deepBehavioral: { behaviorDigest: 'synthetic-behavior-digest' },
    sentinel
  };

  await updateBehaviorMemory(memoryPath, {
    result,
    stateModel: { states: [], transitions: [], summary: { states: 0, transitions: 0 } },
    sentinel
  });

  const memoryRaw = await fs.readFile(memoryPath, 'utf8');
  for (const probe of [probes.github, probes.provider, probes.email, probes.query]) {
    assert.equal(memoryRaw.includes(probe), false, 'raw probe found in regression memory');
  }
  assert.equal(JSON.parse(memoryRaw).schema, 'witness-memory.v1');
});


test('critical-workflow proof sanitizes source and route/action metadata before signing and persistence', async () => {
  const probes = makeProbeSet();
  const dir = await temporaryDirectory('witness-proof-sanitize-');
  const result = {
    runId: 'synthetic-critical-proof',
    repository: { git: { head: 'b'.repeat(40) } },
    authorization: { origin: 'https://app.test' },
    pages: [{
      persona: 'guest',
      url: 'https://app.test/catalog?session=' + probes.query,
      state: 'neutral',
      transitions: [{
        from: 'https://app.test/catalog?session=' + probes.query,
        action: {
          kind: 'link-navigation',
          text: 'Continue as ' + probes.email,
          href: 'https://app.test/orders/' + probes.encodedGithub + '?token=' + probes.provider
        },
        status: 'observed',
        after: { url: 'https://app.test/orders?next=' + probes.query, state: 'neutral' }
      }]
    }],
    findings: []
  };
  const workflowConfig = {
    workflows: [{
      id: 'guest-catalog',
      label: 'Guest catalog',
      steps: [{
        id: 'catalog-step',
        label: 'Continue as ' + probes.email,
        persona: 'guest',
        route: '/catalog?session=' + probes.query,
        expectedStates: ['neutral'],
        action: { text: 'Continue as ' + probes.email }
      }]
    }]
  };
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const proof = buildCriticalWorkflowProof({ result, workflowConfig, generatedAt: '2026-10-10T00:00:00.000Z' });
  const signed = signCriticalWorkflowProof(proof, { privateKey, kid: 'sanitizer-proof-key' });
  const saved = await writeCriticalWorkflowProof(path.join(dir, 'critical-workflow-proof.json'), signed);
  const raw = await fs.readFile(saved, 'utf8');

  for (const probe of [probes.github, probes.provider, probes.jwt, probes.email, probes.query, probes.encodedGithub]) {
    assert.equal(raw.includes(probe), false, 'raw probe found in critical-workflow proof');
  }
  const checked = verifyCriticalWorkflowProof(signed, { publicKeys: { 'sanitizer-proof-key': publicKey } });
  assert.equal(checked.valid, true);
  assert.equal(checked.authenticated, true);

  await assert.rejects(
    writeCriticalWorkflowProof(path.join(dir, 'unsafe-proof.json'), {
      ...signed,
      workflow: [{ id: 'unsafe', label: probes.email }]
    }),
    /unsanitized payload data/
  );
});
