import test from 'node:test';
import assert from 'node:assert/strict';

import checkoutHandler from '../api/checkout.js';
import challengeHandler from '../api/checkout/challenge.js';
import verifyHandler from '../api/checkout/verify.js';
import licenseStatusHandler from '../api/license/status.js';
import licenseDownloadHandler from '../api/license/download.js';

function responseCapture() {
  const state = {statusCode: 200, headers: {}, payload: null};
  return {
    state,
    setHeader(name, value) { state.headers[name] = value; },
    status(code) { state.statusCode = code; return this; },
    json(payload) { state.payload = payload; return this; },
    send(payload) { state.payload = payload; return this; }
  };
}

const endpoints = [
  ['checkout', checkoutHandler],
  ['challenge', challengeHandler],
  ['verify', verifyHandler],
  ['license-status', licenseStatusHandler],
  ['license-download', licenseDownloadHandler]
];

test('public commercial endpoints remain disabled until the explicit live gate is configured', async () => {
  const saved = {...process.env};
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('WITNESS_')) delete process.env[key];
  }

  try {
    for (const [name, handler] of endpoints) {
      const res = responseCapture();
      await handler({method: 'POST', headers: {}, body: JSON.stringify({})}, res);
      assert.equal(res.state.statusCode, 503, name + ' must fail closed with 503');
      assert.equal(res.state.payload.ok, false);
      assert.equal(res.state.payload.error, 'LIVE_CONFIG_MISSING');
    }
  } finally {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('WITNESS_')) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
});
