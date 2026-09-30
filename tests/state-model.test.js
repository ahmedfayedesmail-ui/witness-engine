import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStateModel, compareStateModels } from '../src/state-model.js';

test('state model records persona states and transitions', () => {
  const pages = [{
    url:'https://example.test/home', persona:'customer', title:'Home', text:'Welcome', textHash:'1',
    transitions:[{from:'https://example.test/home', action:{kind:'link-navigation',text:'Account'}, status:'observed',
      before:{url:'https://example.test/home',title:'Home',text:'Welcome',textHash:'1'},
      after:{url:'https://example.test/account',title:'Account',text:'Hello',textHash:'2'}}]
  }];
  const model=buildStateModel({pages});
  assert.equal(model.summary.states,2);
  assert.equal(model.summary.transitions,1);
  assert.equal(model.summary.personasObserved,1);
});

test('state model exposes divergent outcomes for repeated action signatures', () => {
  const base=(after)=>({url:'https://example.test/account',title:'Account',text:after,textHash:after});
  const pages=[{
    url:'https://example.test/home', persona:'customer', title:'Home', text:'Welcome', textHash:'h',
    transitions:[
      {from:'https://example.test/home',action:{kind:'safe-candidate',text:'Open'},status:'observed',before:{url:'https://example.test/home',text:'Welcome',textHash:'h'},after:base('one')},
      {from:'https://example.test/home',action:{kind:'safe-candidate',text:'Open'},status:'observed',before:{url:'https://example.test/home',text:'Welcome',textHash:'h'},after:base('two')}
    ]
  }];
  const model=buildStateModel({pages});
  assert.equal(model.summary.divergentActions,1);
});

test('state diff catches newly introduced divergence', () => {
  const oldModel={schema:'witness-state-model.v1',states:[],transitions:[],divergentActions:[]};
  const current={schema:'witness-state-model.v1',states:[],transitions:[],divergentActions:[{id:'divergence:abc'}]};
  const diff=compareStateModels(current,oldModel);
  assert.deepEqual(diff.newDivergences,['divergence:abc']);
});

test('state model safely records re-entry probes with no post-state', () => {
  const model = buildStateModel({pages:[{persona:'guest',url:'https://x.test/',title:'Home',text:'Home',textHash:'1',transitions:[{
    persona:'guest',from:'https://x.test/',type:'reentry-probe',status:'target-missing',action:{kind:'link-navigation',text:'Dashboard',selector:'#dashboard'},before:{url:'https://x.test/',text:'Home',textHash:'1'},after:null
  }]}]});
  assert.equal(model.summary.transitions,1);
  assert.equal(model.transitions[0].toState,null);
});


test('state model records the initial page state even without transitions', () => {
  const model = buildStateModel({pages:[{persona:'customer',url:'https://x.test/',title:'Account',text:'Customer area authenticated',textHash:'99',locale:'en-EG',transitions:[]}]});
  assert.equal(model.summary.states,1);
  assert.equal(model.summary.transitions,0);
  assert.equal(model.states[0].urlExample,'https://x.test/');
});
