import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { buildCustomerLicenseMessage } from '../src/license-delivery.js';
import { createResendLicenseDeliveryProvider } from '../services/billing/resend-delivery.js';

function license(overrides = {}) {
  return {
    schema: 'witness-license.v1',
    kid: 'delivery-test-key',
    payload: {
      licenseId: 'lic_delivery_001',
      customerId: 'customer_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/customer-app',
      issuedAt: '2026-10-07T06:00:00.000Z',
      notBefore: '2026-10-07T06:00:00.000Z',
      expiresAt: '2026-11-06T06:00:00.000Z',
      features: ['full-scan'],
      status: 'active'
    },
    signature: crypto.randomBytes(64).toString('base64url'),
    ...overrides
  };
}

test('customer license message is professional and keeps raw license JSON out of the visible email body', () => {
  const signed = license();
  const message = buildCustomerLicenseMessage({
    license: signed,
    customerEmail: 'Customer@Example.com'
  });

  assert.equal(message.contract, 'witness-customer-license-delivery.v1');
  assert.equal(message.to, 'customer@example.com');
  assert.equal(message.attachment.filename, 'witness-license.json');
  assert.match(message.subject, /Pro/);
  assert.match(message.text, /Your WITNESS Engine license is ready/);
  assert.match(message.html, /Your license is ready\./);
  assert.match(message.html, /Open Getting Started/);
  assert.match(message.text, /Getting started: https:\/\/witness-engine\.com\/get-started/);
  assert.doesNotMatch(message.text, /"signature"/);
  assert.doesNotMatch(message.html, /"signature"/);
  assert.doesNotMatch(message.html, /base64url/);
  assert.match(message.attachment.content, /"signature"/);
});

test('customer license message escapes customer-controlled repository text in HTML', () => {
  const signed = license({
    payload: {
      ...license().payload,
      repoUrl: 'https://github.com/example/<unsafe-app>'
    }
  });
  const message = buildCustomerLicenseMessage({
    license: signed,
    customerEmail: 'customer@example.com'
  });

  assert.doesNotMatch(message.html, /<unsafe-app>/);
  assert.match(message.html, /&lt;unsafe-app&gt;/);
});

test('Resend delivery sends HTML, attachment and deterministic idempotency key', async () => {
  let request = null;
  const provider = createResendLicenseDeliveryProvider({
    apiKey: 'resend-test-secret',
    from: 'WITNESS Engine <licensing@witness-engine.com>',
    fetchImpl: async (url, options) => {
      request = {url, options};
      return {
        ok: true,
        status: 200,
        async json() {
          return {id: 'resend_msg_001'};
        }
      };
    }
  });

  const message = buildCustomerLicenseMessage({
    license: license(),
    customerEmail: 'customer@example.com'
  });

  const result = await provider.send({
    deliveryId: 'witness-manual-license:lic_delivery_001',
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments: [message.attachment]
  });

  assert.equal(result.status, 'sent');
  assert.equal(result.messageId, 'resend_msg_001');
  assert.ok(request);
  assert.equal(request.options.headers['Idempotency-Key'], 'witness-manual-license:lic_delivery_001');

  const payload = JSON.parse(request.options.body);
  assert.equal(payload.from, 'WITNESS Engine <licensing@witness-engine.com>');
  assert.equal(payload.to[0], 'customer@example.com');
  assert.match(payload.html, /Your license is ready/);
  assert.equal(payload.attachments[0].filename, 'witness-license.json');
  assert.equal(payload.attachments[0].content_type, 'application/json');
});

test('customer license message includes a secure download action without exposing license JSON', () => {
  const message = buildCustomerLicenseMessage({
    license: license(),
    customerEmail: 'customer@example.com',
    downloadUrl: 'https://witness-engine.com/license-download#token=opaque-token'
  });

  assert.match(message.text, /Download your license: https:\/\/witness-engine\.com\/license-download#token=opaque-token/);
  assert.match(message.html, /Download License/);
  assert.match(message.html, /https:\/\/witness-engine\.com\/license-download#token=opaque-token/);
  assert.doesNotMatch(message.html, /"signature"/);
  assert.throws(() => buildCustomerLicenseMessage({
    license: license(),
    customerEmail: 'customer@example.com',
    downloadUrl: 'http://witness-engine.com/license-download'
  }));
});
