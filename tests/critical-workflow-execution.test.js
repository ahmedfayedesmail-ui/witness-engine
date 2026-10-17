import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {buildRegressionSnapshot,normalizeCriticalWorkflows,evaluateCriticalWorkflowRun} from '../src/regression-memory.js';
import {preferredActionsForRoute} from '../src/journey.js';
import {selectSafeActions} from '../src/exploration.js';
import {prioritizeActions} from '../src/planner.js';
import {buildCriticalWorkflowProof} from '../src/critical-workflow-proof.js';

function workflow(){
  return {
    schema:'witness-critical-workflows.v1',
    workflows:[{
      id:'catalog-reentry',
      label:'Catalog navigation and re-entry',
      steps:[{
        id:'open-shop',
        label:'Guest opens Categories',
        persona:'guest',
        route:'/',
        expectedStates:['neutral','auth-required'],
        action:{text:'Categories',match:'contains',kind:'link-navigation'},
        expectedDestination:'/#shop'
      }]
    }]
  };
}

function resultWithTransition({action='Categories',destination='/#shop',state='auth-required'}={}){
  return {
    runId:'run-execution-aware',
    repository:{git:{head:'abc123'}},
    authorization:{origin:'https://app.test'},
    pages:[{
      persona:'guest',
      url:'https://app.test/',
      state:'auth-required',
      text:'Home',
      transitions:[{
        action:{kind:'link-navigation',text:action},
        from:'https://app.test/',
        status:'observed',
        after:{url:'https://app.test'+destination,state,textHash:'state-1'}
      }]
    }]
  };
}

test('critical workflow normalization keeps optional action and destination hints deterministic',()=>{
  const normalized=normalizeCriticalWorkflows(workflow());
  assert.deepEqual(normalized[0].steps[0].action,{text:'Categories',match:'contains',kind:'link-navigation'});
  assert.equal(normalized[0].steps[0].expectedDestination,'/#shop');
});

test('workflow-aware prioritization selects only the configured safe action on the configured route',()=>{
  const actions=[
    {kind:'link-navigation',text:'Home',locatorIndex:0},
    {kind:'link-navigation',text:'Categories',locatorIndex:1},
    {kind:'safe-candidate',text:'Search',locatorIndex:2}
  ];
  const preferred=preferredActionsForRoute(workflow(),'guest','https://app.test/');
  assert.equal(preferred.length,1);
  const ordered=prioritizeActions(actions,{preferredActions:preferred});
  assert.equal(ordered[0].text,'Categories');

  const otherRoute=preferredActionsForRoute(workflow(),'guest','https://app.test/#shop');
  assert.equal(otherRoute.length,0);
});

test('workflow prioritization matches configured actions against accessible-name aliases',()=>{
  const config={
    schema:'witness-critical-workflows.v1',
    workflows:[{id:'details',steps:[{
      persona:'guest',route:'/',
      action:{text:'Open product details',match:'exact',kind:'safe-candidate'}
    }]}]
  };
  const actions=[
    {kind:'safe-candidate',text:'Contact',accessibleLabel:'Contact',locatorIndex:0},
    {kind:'safe-candidate',text:'Apple Juice',accessibleLabel:'Open product details',locatorIndex:1}
  ];
  const preferred=preferredActionsForRoute(config,'guest','https://app.test/');
  assert.equal(prioritizeActions(actions,{preferredActions:preferred})[0].locatorIndex,1);
});

test('workflow-preferred safe actions beyond the initial inventory window are not silently dropped',()=>{
  const inventory=Array.from({length:14},(_,index)=>({
    tag:'a',
    href:`/ordinary-${index}`,
    text:`Ordinary route ${index}`,
    visible:true,
    disabled:false,
    locatorIndex:index
  }));
  inventory.push({
    tag:'a',
    href:'/critical',
    text:'Critical action',
    visible:true,
    disabled:false,
    locatorIndex:14
  });
  const safeActions=selectSafeActions(inventory,inventory.length);
  const ordered=prioritizeActions(safeActions,{preferredActions:[{text:'Critical action',match:'contains'}]});
  assert.equal(ordered[0].text,'Critical action');
  assert.equal(ordered.some(action=>action.locatorIndex===14),true);
});

test('critical workflow observation requires the configured action and destination when supplied',()=>{
  const proofResult=resultWithTransition();
  const observation=evaluateCriticalWorkflowRun(
    {
      ...JSON.parse(JSON.stringify(proofResult)),
      routes:[{key:'guest|/',persona:'guest',route:'/',states:['auth-required']}],
      transitions:[{
        key:'guest|/|link-navigation|categories',
        persona:'guest',
        route:'/',
        action:'link-navigation|categories',
        outcomes:[{state:'auth-required',destination:'/#shop',status:'observed',type:'interaction'}]
      }]
    },
    workflow()
  );
  assert.equal(observation.status,'PASS');
  assert.equal(observation.steps[0].status,'EXPECTED');
  assert.deepEqual(observation.steps[0].observedDestinations,['/#shop']);

  const missingAction=evaluateCriticalWorkflowRun(
    {
      routes:[{key:'guest|/',persona:'guest',route:'/',states:['auth-required']}],
      transitions:[{
        key:'guest|/|link-navigation|home',
        persona:'guest',
        route:'/',
        action:'link-navigation|home',
        outcomes:[{state:'auth-required',destination:'/',status:'observed',type:'interaction'}]
      }]
    },
    workflow()
  );
  assert.equal(missingAction.status,'REVIEW');
  assert.equal(missingAction.steps[0].status,'DEVIATION');
});

function dialogWorkflow(){
  return {
    schema:'witness-critical-workflows.v1',
    workflows:[{
      id:'product-details-dialog',
      label:'Open a product details dialog',
      steps:[{
        id:'open-product-details',
        label:'Open product details',
        persona:'guest',
        route:'/',
        expectedStates:['neutral'],
        action:{text:'Apple Juice',match:'contains'},
        expectedOutcome:{type:'dialog',text:'Apple Juice',match:'contains'}
      }]
    }]
  };
}

function resultWithDialog({dialogs=[{role:'dialog',label:'Product details',text:'Apple Juice — product information'}],actions=[
  {tag:'button',role:'button',text:'Apple Juice',accessibleLabel:'Click for more information about the product',aria:'Click for more information about the product',visible:true,disabled:false}
]}={}){
  return {
    runId:'run-dialog-outcome',
    repository:{git:{head:'abc123'}},
    authorization:{origin:'https://app.test'},
    pages:[{
      persona:'guest',
      url:'https://app.test/',
      state:'neutral',
      text:'Storefront',
      actions,
      transitions:[{
        action:{kind:'safe-candidate',...(actions[0] || {text:'Apple Juice'})},
        from:'https://app.test/',
        status:'observed',
        after:{url:'https://app.test/',state:'neutral',text:'Storefront with product details',dialogs}
      }]
    }]
  };
}

test('critical workflows can verify in-place dialog outcomes without requiring a route change',()=>{
  const result=buildRegressionSnapshot(resultWithDialog());
  const observation=evaluateCriticalWorkflowRun(result,dialogWorkflow());
  assert.equal(observation.status,'PASS');
  assert.equal(observation.steps[0].status,'EXPECTED');
  assert.equal(observation.steps[0].actionAvailability.status,'PRESENT');
  assert.equal(observation.steps[0].expectedOutcome.type,'dialog');
  assert.equal(observation.steps[0].observedOutcome.observed,true);
  assert.deepEqual(observation.steps[0].observedOutcome.matchingDialogLabels,['Product details']);
});

test('critical workflow action matching accepts the observed accessible-name alias',()=>{
  const config=dialogWorkflow();
  config.workflows[0].steps[0].action.text='Click for more information about the product';
  const observation=evaluateCriticalWorkflowRun(buildRegressionSnapshot(resultWithDialog()),config);
  assert.equal(observation.status,'PASS');
  assert.equal(observation.steps[0].status,'EXPECTED');
  assert.equal(observation.steps[0].actionAvailability.status,'PRESENT');
});

test('critical workflow does not attribute another same-text control outcome to an accessible-name match',()=>{
  const actions=[
    {kind:'safe-candidate',text:'Open',accessibleLabel:'Open profile',aria:'Open profile',visible:true,disabled:false},
    {kind:'safe-candidate',text:'Open',accessibleLabel:'Open settings',aria:'Open settings',visible:true,disabled:false}
  ];
  const result=resultWithDialog({actions,dialogs:[]});
  result.pages[0].transitions=[
    {action:actions[0],from:'https://app.test/',status:'observed',after:{url:'https://app.test/',state:'neutral',dialogs:[{role:'dialog',label:'Profile',text:'Profile details'}]}},
    {action:actions[1],from:'https://app.test/',status:'observed',after:{url:'https://app.test/',state:'neutral',dialogs:[{role:'dialog',label:'Settings',text:'Settings details'}]}}
  ];
  const config=dialogWorkflow();
  config.workflows[0].steps[0].action={text:'Open settings',match:'exact'};
  config.workflows[0].steps[0].expectedOutcome={type:'dialog',text:'Profile',match:'exact'};
  const observation=evaluateCriticalWorkflowRun(buildRegressionSnapshot(result),config);
  assert.equal(observation.status,'REVIEW');
  assert.equal(observation.steps[0].observedOutcome.observed,false);
});

test('critical workflow reports missing configured controls and absent dialog postconditions explicitly',()=>{
  const result=buildRegressionSnapshot(resultWithDialog({actions:[],dialogs:[]}));
  const observation=evaluateCriticalWorkflowRun(result,dialogWorkflow());
  assert.equal(observation.status,'REVIEW');
  assert.equal(observation.steps[0].status,'DEVIATION');
  assert.equal(observation.steps[0].actionAvailability.status,'NOT_INVENTORIED');
  assert.equal(observation.steps[0].actionAvailability.matchingInventoryCount,0);
  assert.equal(observation.steps[0].observedOutcome.observed,false);
  assert.equal(observation.steps[0].observedOutcome.observedDialogCount,0);
});

test('critical workflow rejects unknown expected-outcome types rather than silently ignoring them',()=>{
  assert.throws(()=>normalizeCriticalWorkflows({
    ...dialogWorkflow(),
    workflows:[{
      ...dialogWorkflow().workflows[0],
      steps:[{...dialogWorkflow().workflows[0].steps[0],expectedOutcome:{type:'arbitrary-dom-script',text:'x'}}]
    }]
  }),/expectedOutcome type must be dialog/);
});

test('signed proof carries execution-aware workflow hints',()=>{
  const proof=buildCriticalWorkflowProof({
    result:{
      runId:'run-signed',
      repository:{git:{head:'abc'}},
      authorization:{origin:'https://app.test'},
      pages:[{
        persona:'guest',
        url:'https://app.test/',
        state:'auth-required',
        transitions:[]
      }],
      findings:[]
    },
    workflowConfig:workflow()
  });
  assert.deepEqual(proof.workflow[0].steps[0].action,{text:'Categories',match:'contains',kind:'link-navigation'});
  assert.equal(proof.workflow[0].steps[0].expectedDestination,'/#shop');
  assert.match(proof.policy.sha256,/^[a-f0-9]{64}$/);
  crypto.createHash('sha256').update(JSON.stringify(proof)).digest('hex');
});
