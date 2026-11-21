import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEventObservation,EVENT_OBSERVATION_SCHEMA} from '../src/event-observation.js';

test('event observation preserves correlation metadata without raw customer/event secrets',()=>{
  const obs=normalizeEventObservation({
    broker:'synthetic-kafka',
    topic:'payments.transfer.reviewed',
    eventType:'TransferReviewed',
    messageId:'msg-synthetic-001',
    traceId:'trace-synthetic-001',
    headers:{authorization:'SYNTHETIC-EVENT-TOKEN',customer_id:'CUST-SYN-001',source:'risk-service'},
    payload:{account_number:'SYNTHETIC-ACCOUNT-0003',status:'REVIEW_REQUIRED'}
  });
  const serialized=JSON.stringify(obs);
  assert.equal(obs.schema,EVENT_OBSERVATION_SCHEMA);
  assert.equal(obs.payload.present,true);
  assert.equal(obs.payload.sha256.length,64);
  assert.equal(serialized.includes('SYNTHETIC-EVENT-TOKEN'),false);
  assert.equal(serialized.includes('CUST-SYN-001'),false);
  assert.equal(serialized.includes('SYNTHETIC-ACCOUNT-0003'),false);
});

test('event observation requires explicit broker/topic/type/message identity',()=>{
  assert.throws(()=>normalizeEventObservation({topic:'t',eventType:'E',messageId:'m'}),/broker/);
  assert.throws(()=>normalizeEventObservation({broker:'b',eventType:'E',messageId:'m'}),/topic/);
  assert.throws(()=>normalizeEventObservation({broker:'b',topic:'t',messageId:'m'}),/eventType/);
  assert.throws(()=>normalizeEventObservation({broker:'b',topic:'t',eventType:'E'}),/messageId/);
});
