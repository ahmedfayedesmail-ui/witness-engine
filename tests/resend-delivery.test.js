import test from 'node:test';
import assert from 'node:assert/strict';

import { createResendLicenseDeliveryProvider, RESEND_LICENSE_DELIVERY_CONTRACT } from '../services/billing/resend-delivery.js';

test('Resend delivery sends the signed license as a Base64 attachment with a deterministic idempotency key', async () => {
  const calls = [];
  const provider = createResendLicenseDeliveryProvider({
    apiKey: 're_test_secret',
    from: 'WITNESS Engine <licensing@witness-engine.com>',
    fetchImpl: async (url, options) => {
      calls.push({url, options});
      return {
        ok: true,
        status: 200,
        async json() {
          return {id: 'email_123'};
        }
      };
    }
  });

  const result = await provider.send({
    deliveryId: 'witness-license:activation_001:evt_001',
    to: 'customer@example.com',
    subject: 'Your WITNESS Pro license',
    text: 'Your signed license is attached.',
    attachments: [{
      filename: 'witness-license.json',
      contentType: 'application/json',
      content: '{"schema":"witness-license.v1"}\n'
    }]
  });

  assert.equal(provider.contract, RESEND_LICENSE_DELIVERY_CONTRACT);
  assert.deepEqual(result, {status: 'sent', messageId: 'email_123'});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer re_test_secret');
  assert.equal(calls[0].options.headers['Idempotency-Key'], 'witness-license:activation_001:evt_001');

  const payload = JSON.parse(calls[0].options.body);
  assert.deepEqual(payload.to, ['customer@example.com']);
  assert.equal(payload.from, 'WITNESS Engine <licensing@witness-engine.com>');
  assert.equal(payload.attachments[0].filename, 'witness-license.json');
  assert.equal(
    Buffer.from(payload.attachments[0].content, 'base64').toString('utf8'),
    '{"schema":"witness-license.v1"}\n'
  );
});

test('Resend delivery accepts the alternate data.id response shape', async () => {
  const provider = createResendLicenseDeliveryProvider({
    apiKey: 're_test_secret',
    from: 'licensing@witness-engine.com',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {data: {id: 'email_456'}};
      }
    })
  });

  const result = await provider.send({
    deliveryId: 'delivery_456',
    to: 'customer@example.com',
    subject: 'subject',
    text: 'text'
  });

  assert.equal(result.messageId, 'email_456');
});

test('Resend rejects non-HTTPS endpoints and missing credentials', () => {
  assert.throws(
    () => createResendLicenseDeliveryProvider({
      apiKey: '',
      from: 'licensing@witness-engine.com'
    }),
    error => error.code === 'RESEND_INPUT_INVALID'
  );

  assert.throws(
    () => createResendLicenseDeliveryProvider({
      apiKey: 're_test_secret',
      from: 'licensing@witness-engine.com',
      baseUrl: 'http://api.resend.com'
    }),
    error => error.code === 'RESEND_BASE_URL_INSECURE'
  );
});

test('Resend refuses control characters in the sender and subject', async () => {
  assert.throws(
    () => createResendLicenseDeliveryProvider({
      apiKey: 're_test_secret',
      from: 'WITNESS\r\nBcc: attacker@example.com <licensing@witness-engine.com>',
      fetchImpl: async () => { throw new Error('must not send'); }
    }),
    error => error.code === 'RESEND_INPUT_INVALID' && /control characters/.test(error.message)
  );
  let sent = false;
  const provider = createResendLicenseDeliveryProvider({
    apiKey: 're_test_secret',
    from: 'WITNESS Engine <licensing@witness-engine.com>',
    fetchImpl: async () => { sent = true; return {ok: true, json: async () => ({id: 'x'})}; }
  });
  await assert.rejects(
    provider.send({deliveryId: 'd1', to: 'customer@example.com', subject: 'License\nBcc: attacker@example.com', text: 'body\nwith lines is fine'}),
    error => error.code === 'RESEND_INPUT_INVALID'
  );
  assert.equal(sent, false);
  // Multi-line body text is still allowed.
  await provider.send({deliveryId: 'd2', to: 'customer@example.com', subject: 'Your WITNESS license', text: 'line one\nline two'});
  assert.equal(sent, true);
});

test('Resend delivery fails closed without leaking provider secrets', async () => {
  const provider = createResendLicenseDeliveryProvider({
    apiKey: 're_super_secret',
    from: 'licensing@witness-engine.com',
    fetchImpl: async () => ({
      ok: false,
      status: 422,
      async json() {
        return {error: {name: 'invalid_api_key', message: 'do not expose this'}};
      }
    })
  });

  await assert.rejects(
    provider.send({
      deliveryId: 'delivery_fail',
      to: 'customer@example.com',
      subject: 'subject',
      text: 'text'
    }),
    error => {
      assert.equal(error.code, 'RESEND_DELIVERY_REJECTED');
      assert.equal(JSON.stringify(error.details).includes('re_super_secret'), false);
      assert.equal(JSON.stringify(error.details).includes('do not expose this'), false);
      return true;
    }
  );
});

test('Resend timeout fails closed', async () => {
  const provider = createResendLicenseDeliveryProvider({
    apiKey: 're_test_secret',
    from: 'licensing@witness-engine.com',
    timeoutMs: 1000,
    fetchImpl: async (_url, options) => {
      await new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'})));
      });
    }
  });

  await assert.rejects(
    provider.send({
      deliveryId: 'delivery_timeout',
      to: 'customer@example.com',
      subject: 'subject',
      text: 'text'
    }),
    error => error.code === 'RESEND_DELIVERY_NETWORK_ERROR' && error.details.reason === 'timeout'
  );
});
