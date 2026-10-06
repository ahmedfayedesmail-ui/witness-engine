import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { inspectRepository } from '../src/repository.js';
import { fileURLToPath } from 'node:url';
import { classifyAction, selectSafeActions } from '../src/exploration.js';
import { prioritizeActions } from '../src/planner.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('repository inspector recognizes role and backend surfaces', async () => {
  const result = await inspectRepository(projectRoot);
  assert.equal(result.schema, 'witness-repository.v1');
  assert.ok(result.scannedFiles > 0);
  assert.ok(result.roles.includes('admin') || result.roles.includes('customer'));
  assert.ok(Array.isArray(result.states));
  assert.ok(Array.isArray(result.candidateActions));
});

test('safe action classifier blocks destructive intent', () => {
  assert.equal(classifyAction('Delete account'), 'blocked-destructive');
  assert.equal(classifyAction('Open menu'), 'safe-candidate');
  assert.equal(classifyAction('Close Welcome Banner'), 'safe-candidate');
  assert.equal(classifyAction('Product details', 'a'), 'link-navigation');
});

test('safe action selection is bounded', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ index: i, locatorIndex: i, tag: 'a', text: `Page ${i}`, aria: '', href: `/p${i}` }));
  assert.equal(selectSafeActions(items, 5).length, 5);
});

test('safe action selection excludes hidden controls and keeps a stable navigation selector', () => {
  const items = [
    {index:0,locatorIndex:0,visible:false,tag:'a',text:'Hidden Login',aria:'Go to login page',href:'#/login'},
    {index:1,locatorIndex:1,visible:true,tag:'a',text:'Visible Login',aria:'Go to login page',href:'#/login'}
  ];
  const actions = selectSafeActions(items, 12);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].visible, true);
  assert.equal(actions[0].selector, 'a[href="#/login"]');
  assert.equal(selectSafeActions([{index:0,locatorIndex:0,visible:true,tag:'button',text:'visibility_off Dismiss',aria:'Close Welcome Banner'}], 1)[0].selector, '[aria-label="Close Welcome Banner"]');
});

test('safe action selection prioritizes interaction-unblocking controls over external links', () => {
  const items = [
    {index:0,locatorIndex:0,visible:true,tag:'a',text:'OWASP',aria:'',href:'https://owasp.org'},
    {index:1,locatorIndex:1,visible:true,tag:'a',text:'Accept',aria:'dismiss cookie message',href:''}
  ];
  const actions = selectSafeActions(items, 2);
  assert.equal(actions[0].aria, 'dismiss cookie message');
  assert.equal(actions[1].href, 'https://owasp.org');
});

test('journey prioritization keeps interaction-unblocking controls ahead of external links', () => {
  const actions = [
    {kind:'link-navigation',selector:'a[href="https://owasp.org"]',href:'https://owasp.org',text:'OWASP',aria:''},
    {kind:'link-navigation',selector:'a[href="#dismiss"]',href:'',text:'Me want it!',aria:'dismiss cookie message'},
    {kind:'safe-candidate',selector:'button',href:'',text:'Close Welcome Banner',aria:'Close Welcome Banner'}
  ];
  const ordered = prioritizeActions(actions);
  assert.equal(ordered[0].aria, 'Close Welcome Banner');
  assert.equal(ordered[1].aria, 'dismiss cookie message');
  assert.equal(ordered[2].href, 'https://owasp.org');
});
