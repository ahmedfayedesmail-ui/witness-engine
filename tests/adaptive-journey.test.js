import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreJourneys } from '../src/journey.js';

function createMockPage(inventory, {url='https://app.test/', textHash='state-a', text='Initial page'}={}) {
  let current = {
    url,
    title:'Fixture',
    text,
    textHash,
    state:'neutral',
    viewport:{width:1280,height:800},
    interactiveCount:inventory.length,
    formCount:0,
    documentLanguage:'en',
    documentDirection:'ltr',
    documentOverflow:{scrollWidth:1280,clientWidth:1280,overflowX:0}
  };
  let clicks=0;

  return {
    url:()=>current.url,
    evaluate:async()=>({...current,viewport:{...current.viewport},documentOverflow:{...current.documentOverflow}}),
    waitForTimeout:async()=>{},
    locator(selector) {
      if(selector==='a[href],button,[role="button"]') {
        return { evaluateAll:async()=>inventory.map(item=>({...item})) };
      }
      return {
        first(){return this;},
        async click(){
          clicks+=1;
          current={
            ...current,
            text:'Menu expanded',
            textHash:'state-b',
            state:'neutral'
          };
        }
      };
    },
    goBack:async()=>{},
    clickCount:()=>clicks
  };
}

test('journey emits a selected adaptive decision and its verified state-change outcome', async()=>{
  const inventory=[{
    index:0,locatorIndex:0,tag:'button',text:'Open menu',
    visible:true,disabled:false
  }];
  const page=createMockPage(inventory);
  const events=[];
  const journey=await exploreJourneys({
    page,
    startUrl:'https://app.test/',
    authorizedOrigin:'https://app.test',
    authorizationScopeRef:'scope-test-01',
    persona:'guest',
    runId:'journey-integration-run',
    maxTransitions:1,
    evidenceAppend:async(type,payload)=>events.push({type,payload})
  });

  assert.equal(page.clickCount(),1);
  assert.equal(journey.journeys.length,1);
  assert.equal(journey.decisions[0].schema,'witness-adaptive-decision.v1');
  assert.ok(journey.decisions[0].selectedCandidateId);
  assert.equal(journey.journeys[0].adaptiveDecisionId,journey.decisions[0].decisionId);
  assert.equal(journey.outcomes.length,1);
  assert.equal(journey.outcomes[0].schema,'witness-adaptive-outcome.v1');
  assert.equal(journey.outcomes[0].outcomeStatus,'state-change-observed');
  assert.equal(journey.outcomes[0].hypothesisAnswered,true);
  assert.ok(events.some(event=>event.type==='planner.decision'&&event.payload.decisionId===journey.decisions[0].decisionId));
  assert.ok(events.some(event=>event.type==='planner.outcome'&&event.payload.outcomeId===journey.outcomes[0].outcomeId));
  assert.equal(journey.decisions.at(-1).stopReasonCode,'transition-budget-exhausted');
});

test('journey records blocked destructive actions and never clicks them', async()=>{
  const inventory=[{
    index:0,locatorIndex:0,tag:'button',text:'Delete account',
    visible:true,disabled:false
  }];
  const page=createMockPage(inventory);
  const events=[];
  const journey=await exploreJourneys({
    page,
    startUrl:'https://app.test/',
    authorizedOrigin:'https://app.test',
    persona:'guest',
    runId:'journey-blocked-run',
    maxTransitions:2,
    evidenceAppend:async(type,payload)=>events.push({type,payload})
  });

  assert.equal(page.clickCount(),0);
  assert.equal(journey.journeys.length,0);
  assert.equal(journey.decisions.length,1);
  assert.equal(journey.decisions[0].stopReasonCode,'no-permitted-candidates');
  const blocked=journey.decisions[0].candidates.find(candidate=>candidate.policyDecision.reasonCode==='destructive-intent');
  assert.ok(blocked);
  assert.equal(blocked.policyDecision.decision,'BLOCK');
  assert.ok(events.some(event=>event.type==='planner.decision'));
});

test('journey records cross-origin navigation as blocked and does not execute it', async()=>{
  const inventory=[{
    index:0,locatorIndex:0,tag:'a',text:'Learn more',
    href:'https://outside.test/landing',visible:true,disabled:false
  }];
  const page=createMockPage(inventory);
  const events=[];
  const journey=await exploreJourneys({
    page,
    startUrl:'https://app.test/',
    authorizedOrigin:'https://app.test',
    persona:'guest',
    runId:'journey-origin-boundary-run',
    maxTransitions:2,
    evidenceAppend:async(type,payload)=>events.push({type,payload})
  });

  assert.equal(page.clickCount(),0);
  assert.equal(journey.journeys.length,0);
  assert.equal(journey.decisions.length,1);
  assert.equal(journey.decisions[0].stopReasonCode,'no-permitted-candidates');
  const blocked=journey.decisions[0].candidates.find(candidate=>candidate.policyDecision.reasonCode==='cross-origin-navigation-not-authorized');
  assert.ok(blocked);
  assert.equal(blocked.policyDecision.decision,'BLOCK');
  assert.ok(events.some(event=>event.type==='planner.decision'));
});
