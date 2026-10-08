import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeRuntimeObservation,sanitizeEvidencePayload,sanitizeEvidenceText,RUNTIME_OBSERVATION_SCHEMA} from '../src/runtime-observation.js';

test('runtime observation normalizes HTTP/API evidence without retaining raw bodies', () => {
  const raw = {
    source:'http',
    service:'payments-api',
    correlationId:'trace-synthetic-01',
    request:{
      method:'post',
      url:'https://bank.example.test/api/transfers',
      headers:{authorization:'Bearer SYNTHETIC-SECRET',cookie:'session=SYNTHETIC-COOKIE'},
      body:{customer_id:'CUST-SYN-001',amount:12500}
    },
    response:{
      status:200,
      headers:{'set-cookie':'session=SYNTHETIC-COOKIE'},
      contentType:'application/json',
      body:{
        status:'REVIEW_REQUIRED',
        access_token:'SYNTHETIC-ACCESS-TOKEN',
        password:'SYNTHETIC-PASSWORD',
        account_number:'0000000000',
        balance:125000
      }
    }
  };

  const observation = normalizeRuntimeObservation(raw);
  const serialized = JSON.stringify(observation);

  assert.equal(observation.schema,RUNTIME_OBSERVATION_SCHEMA);
  assert.equal(observation.response.status,200);
  assert.equal(observation.response.body.present,true);
  assert.equal(observation.response.body.sha256.length,64);
  assert.equal(serialized.includes('SYNTHETIC-SECRET'),false);
  assert.equal(serialized.includes('SYNTHETIC-ACCESS-TOKEN'),false);
  assert.equal(serialized.includes('SYNTHETIC-PASSWORD'),false);
  assert.equal(serialized.includes('0000000000'),false);
});

test('sensitive headers are represented by deterministic hashes rather than plaintext', () => {
  const sanitized=sanitizeEvidencePayload({
    Authorization:'Bearer SYNTHETIC',
    account_number:'0000000000',
    business_state:'REVIEW_REQUIRED'
  });
  assert.equal(sanitized.Authorization.redacted,true);
  assert.equal(sanitized.Authorization.classification,'credential-or-secret');
  assert.equal(sanitized.account_number.redacted,true);
  assert.equal(sanitized.business_state,'REVIEW_REQUIRED');
});

test('unsupported observation sources fail closed', () => {
  assert.throws(
    () => normalizeRuntimeObservation({source:'database-dump'}),
    /Unsupported runtime observation source/
  );
});


test('runtime observation redacts sensitive query values, URL credentials and fragments', () => {
  const observation = normalizeRuntimeObservation({
    source:'http',
    request:{
      url:'https://user:SYNTHETIC-PASSWORD@example.test/callback?token=SYNTHETIC-TOKEN&email=person@example.test&safe=ok#SYNTHETIC-FRAGMENT'
    },
    response:{status:204}
  });

  const url = observation.request.url;
  assert.equal(url.includes('SYNTHETIC-PASSWORD'),false);
  assert.equal(url.includes('SYNTHETIC-TOKEN'),false);
  assert.equal(url.includes('person@example.test'),false);
  assert.equal(url.includes('SYNTHETIC-FRAGMENT'),false);
  assert.match(url,/token=%5BREDACTED%5D/);
  assert.match(url,/email=%5BREDACTED%5D/);
  assert.match(url,/safe=ok/);
});

test('runtime observation URL fallback redaction handles malformed URLs', () => {
  const observation = normalizeRuntimeObservation({
    source:'http',
    request:{url:'not-a-valid-url?token=SYNTHETIC-TOKEN&email=person@example.test#fragment'}
  });
  assert.equal(observation.request.url.includes('SYNTHETIC-TOKEN'),false);
  assert.equal(observation.request.url.includes('person@example.test'),false);
  assert.equal(observation.request.url.includes('#fragment'),false);
});


test('evidence text redacts embedded websocket/http credentials and sensitive query values', () => {
  const input = "WebSocket connection to 'wss://app.example.test/socket?token=SYNTHETIC-TOKEN&email=person@example.test' failed: Authorization: Bearer SYNTHETIC-BEARER";
  const output = sanitizeEvidenceText(input);
  assert.equal(output.includes('SYNTHETIC-TOKEN'), false);
  assert.equal(output.includes('person@example.test'), false);
  assert.equal(output.includes('SYNTHETIC-BEARER'), false);
  assert.match(output, /token=%5BREDACTED%5D/);
  assert.match(output, /email=%5BREDACTED%5D/);
  assert.match(output, /Bearer \[REDACTED\]/i);
});

test('evidence text redaction bounds error strings', () => {
  const output = sanitizeEvidenceText('x'.repeat(5000));
  assert.equal(output.length, 1200);
});


test('runtime observation redacts sensitive URL path segments', () => {
  const observation = normalizeRuntimeObservation({
    source:'http',
    request:{
      url:'https://app.example/reset/person@example.com/token/reset-token-SYNTHETIC123/eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.bb.cc'
    },
    response:{status:200}
  });
  const url = observation.request.url;
  assert.equal(url.includes('person@example.com'), false);
  assert.equal(url.includes('reset-token-SYNTHETIC123'), false);
  assert.equal(url.includes('eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.bb.cc'), false);
  assert.match(url, /\/\[REDACTED\]/);
});

test('runtime observation preserves ordinary non-sensitive URL path segments', () => {
  const observation = normalizeRuntimeObservation({
    source:'http',
    request:{url:'https://app.example/products/12345/details'},
    response:{status:200}
  });
  assert.match(observation.request.url, /\/products\/12345\/details/);
});
