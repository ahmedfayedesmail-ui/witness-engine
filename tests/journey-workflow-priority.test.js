import test from 'node:test';
import assert from 'node:assert/strict';
import { preferredActionsForRoute } from '../src/journey.js';

const config = {
  schema:'witness-critical-workflows.v1',
  version:1,
  workflows:[{
    id:'guest-journey',
    label:'Guest journey',
    steps:[
      {id:'step-1',label:'Dismiss banner',persona:'guest',route:'/#/',action:{text:'Dismiss',match:'contains',kind:'safe-candidate'}},
      {id:'step-2',label:'Dismiss cookie message',persona:'guest',route:'/#/',action:{text:'Me want it!',match:'contains',kind:'safe-candidate'}},
      {id:'step-3',label:'Open drawer',persona:'guest',route:'/#/',action:{text:'menu',match:'contains',kind:'safe-candidate'}},
      {id:'step-4',label:'About Us',persona:'guest',route:'/#/',action:{text:'About Us',match:'contains',kind:'link-navigation'}},
      {id:'step-5',label:'Return to catalog',persona:'guest',route:'/#/about',action:{text:'OWASP Juice Shop',match:'contains',kind:'safe-candidate'}}
    ]
  }]
};

test('preferredActionsForRoute advances past workflow actions already observed on the same route', () => {
  const completed = [
    {persona:'guest',from:'http://app.test/#/',status:'observed',action:{text:'visibility_off Dismiss',kind:'safe-candidate'}}
  ];
  const remaining = preferredActionsForRoute(config,'guest','http://app.test/#/',completed);
  assert.deepEqual(remaining.map(action=>action.text),['Me want it!','menu','About Us']);
});

test('preferredActionsForRoute retains a later duplicate only until that occurrence is observed', () => {
  const repeated = {
    workflows:[{
      id:'repeat',
      steps:[
        {id:'one',persona:'guest',route:'/#/',action:{text:'menu',match:'contains',kind:'safe-candidate'}},
        {id:'two',persona:'guest',route:'/#/',action:{text:'menu',match:'contains',kind:'safe-candidate'}}
      ]
    }]
  };
  const first = preferredActionsForRoute(repeated,'guest','http://app.test/#/');
  assert.equal(first.length,2);
  const afterOne = preferredActionsForRoute(repeated,'guest','http://app.test/#/',[
    {persona:'guest',from:'http://app.test/#/',status:'observed',action:{text:'menu',kind:'safe-candidate'}}
  ]);
  assert.equal(afterOne.length,1);
  assert.equal(afterOne[0].text,'menu');
});

test('preferredActionsForRoute does not carry completed actions into a different route', () => {
  const completed = [
    {persona:'guest',from:'http://app.test/#/',status:'observed',action:{text:'About Us',kind:'link-navigation'}}
  ];
  const remaining = preferredActionsForRoute(config,'guest','http://app.test/#/about',completed);
  assert.deepEqual(remaining.map(action=>action.text),['OWASP Juice Shop']);
});
