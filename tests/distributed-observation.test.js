import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDistributedTrace,correlateTrace,DISTRIBUTED_OBSERVATION_SCHEMA} from '../src/distributed-observation.js';

test('distributed observation correlates service hops without storing raw bodies',()=>{
  const obs=normalizeDistributedTrace({
    traceId:'trace-synthetic-bank-01',
    spans:[
      {spanId:'gateway',service:'gateway',operation:'POST /transfer',status:'OK',responseBody:{customer:'SECRET',balance:125000}},
      {spanId:'risk',parentSpanId:'gateway',service:'risk-service',operation:'POST /risk',status:'OK',requestBody:{account:'SECRET'}},
      {spanId:'ledger',parentSpanId:'risk',service:'ledger-service',operation:'POST /reserve',status:'OK'}
    ]
  });
  const serialized=JSON.stringify(obs);
  assert.equal(obs.schema,DISTRIBUTED_OBSERVATION_SCHEMA);
  assert.deepEqual(obs.services,['gateway','ledger-service','risk-service']);
  assert.equal(obs.spanCount,3);
  assert.equal(serialized.includes('SECRET'),false);
  assert.equal(obs.spans[0].responseBody.redacted,true);
  assert.equal(obs.spans[0].responseBody.sha256.length,64);
  assert.deepEqual(correlateTrace(obs.spans),{rootSpanIds:['gateway'],orphanSpanIds:[],connected:true});
});

test('orphan distributed spans fail closed as disconnected topology',()=>{
  const obs=normalizeDistributedTrace({traceId:'trace-02',spans:[{spanId:'child',parentSpanId:'missing',service:'svc'}]});
  assert.equal(correlateTrace(obs.spans).connected,false);
  assert.deepEqual(correlateTrace(obs.spans).orphanSpanIds,['child']);
});
