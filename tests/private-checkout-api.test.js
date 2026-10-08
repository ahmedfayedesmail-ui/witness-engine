import test from 'node:test';
import assert from 'node:assert/strict';

import startHandler from '../api/checkout/private/start.js';
import setupHandler from '../api/checkout/private/setup.js';
import callbackHandler from '../api/checkout/private/callback.js';

function responseCapture() {
  const state = {statusCode: 200, headers: {}, payload: null, ended: false};
  return {
    state,
    setHeader(name, value) { state.headers[name] = value; },
    status(code) { state.statusCode = code; return this; },
    json(payload) { state.payload = payload; return this; },
    end() { state.ended = true; return this; }
  };
}

test('private checkout endpoints fail closed when explicit customer enablement is absent', async () => {
  const saved = {...process.env};
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('WITNESS_')) delete process.env[key];
  }

  try {
    const cases = [
      ['start', startHandler, {method:'POST', body:JSON.stringify({})}],
      ['setup', setupHandler, {method:'GET', url:'/api/checkout/private/setup'}],
      ['callback', callbackHandler, {method:'GET', url:'/api/checkout/private/callback'}]
    ];
    for (const [name, handler, req] of cases) {
      const res = responseCapture();
      await handler(req, res);
      assert.equal(res.state.statusCode, 503, name + ' must fail closed');
      assert.equal(res.state.payload?.ok, false);
      assert.equal(res.state.payload?.error, 'PRIVATE_CHECKOUT_DISABLED');
    }
  } finally {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('WITNESS_')) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
});

test('private checkout endpoints reject unsupported methods before configuration access', async () => {
  for (const [name, handler] of [
    ['start', startHandler],
    ['setup', setupHandler],
    ['callback', callbackHandler]
  ]) {
    const res = responseCapture();
    await handler({method: name === 'start' ? 'GET' : 'POST', url:'/api/checkout/private/' + name}, res);
    assert.equal(res.state.statusCode, 405, name + ' must reject unsupported methods');
  }
});
