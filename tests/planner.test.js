import test from 'node:test';
import assert from 'node:assert/strict';
import { prioritizeActions } from '../src/planner.js';

test('workflow action priority preserves declared critical-step order', () => {
  const actions = [
    {text:'business_center About Us',aria:'Go to about us page',kind:'link-navigation',href:'#/about',selector:'a[href="#/about"]'},
    {text:'Me want it!',aria:'dismiss cookie message',kind:'safe-candidate',selector:'a.cookie-dismiss'}
  ];
  const preferredActions = [
    {text:'Me want it!',match:'contains',kind:'safe-candidate'},
    {text:'About Us',match:'contains',kind:'link-navigation'}
  ];
  const prioritized = prioritizeActions(actions,{preferredActions});
  assert.equal(prioritized[0].text,'Me want it!');
  assert.equal(prioritized[1].text,'business_center About Us');
});

test('unmatched preferred actions do not prevent ordinary safe-action ordering', () => {
  const actions = [
    {text:'About Us',kind:'link-navigation',href:'#/about'},
    {text:'Dismiss',kind:'safe-candidate'}
  ];
  const prioritized = prioritizeActions(actions,{preferredActions:[{text:'Missing target',match:'contains'}]});
  assert.equal(prioritized[0].text,'Dismiss');
});
