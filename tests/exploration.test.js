import test from 'node:test';
import assert from 'node:assert/strict';
import { settlePage } from '../src/exploration.js';

function fakePage(snapshots) {
  let index = 0;
  return {
    evaluate: async () => snapshots[Math.min(index++, snapshots.length - 1)],
    waitForTimeout: async (ms) => new Promise(resolve => setTimeout(resolve, ms))
  };
}

const base = {
  url:'https://app.test/checkout',
  title:'Checkout',
  textHash:'a',
  state:'neutral',
  interactiveCount:2,
  formCount:1,
  documentLanguage:'en',
  documentDirection:'ltr',
  documentOverflow:{scrollWidth:1000,clientWidth:1000}
};

test('settlePage returns once observable state is stable', async () => {
  const page = fakePage([base, {...base, textHash:'b',state:'success'}, {...base,textHash:'b',state:'success'}]);
  const out = await settlePage(page,{maxWaitMs:1000,intervalMs:1,stableSamples:2});
  assert.equal(out.snapshot.textHash,'b');
  assert.equal(out.settlement.stable,true);
  assert.equal(out.settlement.attempts,2);
});

test('settlePage records bounded uncertainty when state never stabilizes', async () => {
  let tick = 0;
  const page = {
    evaluate: async () => ({...base,textHash:String.fromCharCode(97 + tick++)}),
    waitForTimeout: async (ms) => new Promise(resolve => setTimeout(resolve, ms))
  };
  const out = await settlePage(page,{maxWaitMs:5,intervalMs:2,stableSamples:2});
  assert.equal(out.settlement.stable,false);
  assert.equal(out.settlement.schema,'witness-page-settlement.v1');
});


test('safe-action selection blocks cross-origin, non-web and unsafe form navigation', async () => {
  const {selectSafeActions, classifyAction}=await import('../src/exploration.js');
  const inventory=[
    {text:'Open dashboard',tag:'a',href:'/dashboard',visible:true,disabled:false,type:'',formMethod:null,formAction:null},
    {text:'Open docs',tag:'a',href:'https://docs.example.test/',visible:true,disabled:false,type:'',formMethod:null,formAction:null},
    {text:'Run script',tag:'a',href:'javascript:alert(1)',visible:true,disabled:false,type:'',formMethod:null,formAction:null},
    {text:'Continue',tag:'button',href:'',visible:true,disabled:false,type:'submit',formMethod:'post',formAction:'/continue'},
    {text:'Continue via GET',tag:'button',href:'',visible:true,disabled:false,type:'submit',formMethod:'get',formAction:'/next'}
  ];
  const selected=selectSafeActions(inventory,12,{baseUrl:'https://app.example.test/'});
  assert.deepEqual(selected.map(item => item.text),['Open dashboard','Continue via GET']);
  assert.equal(classifyAction('Continue','button',{type:'submit',formMethod:'post'}),'review-required');
});

test('safe-action selection can explicitly allow an additional navigation origin', async () => {
  const {selectSafeActions}=await import('../src/exploration.js');
  const inventory=[
    {text:'Open API',tag:'a',href:'https://api.example.test/status',visible:true,disabled:false,type:'',formMethod:null,formAction:null},
    {text:'Open foreign',tag:'a',href:'https://foreign.example.test/',visible:true,disabled:false,type:'',formMethod:null,formAction:null}
  ];
  const selected=selectSafeActions(inventory,12,{
    baseUrl:'https://app.example.test/',
    allowedOrigins:['https://api.example.test']
  });
  assert.deepEqual(selected.map(item => item.text),['Open API']);
});
