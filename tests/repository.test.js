import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { inspectRepository, inferArchitectureEvidence } from '../src/repository.js';
import { fileURLToPath } from 'node:url';
import { classifyAction, selectSafeActions, isNavigationAllowed, navigationOrigin, snapshotPage } from '../src/exploration.js';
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

test('human authentication and anti-bot gates are never selected as safe actions', () => {
  assert.equal(classifyAction('Enter verification code'), 'blocked-human-gate');
  assert.equal(classifyAction("I'm not a robot"), 'blocked-human-gate');
  assert.equal(classifyAction('Complete CAPTCHA'), 'blocked-human-gate');
  assert.equal(classifyAction('Use authenticator app'), 'blocked-human-gate');
  const actions = selectSafeActions([
    {index:0,locatorIndex:0,visible:true,tag:'button',text:'Continue',aria:'Enter verification code'},
    {index:1,locatorIndex:1,visible:true,tag:'button',text:'I am human',aria:"I'm not a robot"},
    {index:2,locatorIndex:2,visible:true,tag:'button',text:'Verify you are human',aria:'Continue'},
    {index:3,locatorIndex:3,visible:true,tag:'a',text:'Next',aria:'',href:'/next'}
  ], 12);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].href, '/next');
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

test('architecture evidence infers Angular and Express only from explicit manifest signals', () => {
  const evidence = inferArchitectureEvidence({
    dependencies: {
      '@angular/core': '20.0.0',
      '@angular/cli': '20.0.0',
      express: '5.1.0'
    },
    engines: {node: '>=24'}
  });
  assert.equal(evidence.frontendArchitecture.status, 'INFERRED');
  assert.equal(evidence.frontendArchitecture.value, 'Angular');
  assert.equal(evidence.backendArchitecture.value, 'Express');
  assert.equal(evidence.runtime.status, 'OBSERVED');
  assert.equal(evidence.runtime.value, 'Node.js');
  assert.match(evidence.backendArchitecture.signals[0], /package\.json dependency express/);
});

test('architecture evidence infers React/NestJS and PostgreSQL from explicit signals', () => {
  const evidence = inferArchitectureEvidence({
    dependencies: {
      react: '19.0.0',
      '@nestjs/core': '11.0.0',
      pg: '8.16.0'
    },
    workspaces: ['apps/*']
  });
  assert.equal(evidence.frontendArchitecture.value, 'React');
  assert.equal(evidence.backendArchitecture.value, 'NestJS');
  assert.deepEqual(evidence.dataLayer.value, ['PostgreSQL']);
  assert.equal(evidence.repositoryShape.value, 'npm/yarn/pnpm workspaces');
});

test('architecture evidence remains UNKNOWN when repository manifest provides no technical signal', () => {
  const evidence = inferArchitectureEvidence(null);
  assert.equal(evidence.frontendArchitecture.status, 'UNKNOWN');
  assert.equal(evidence.backendArchitecture.status, 'UNKNOWN');
  assert.equal(evidence.runtime.status, 'UNKNOWN');
  assert.equal(evidence.dataLayer.status, 'UNKNOWN');
  assert.equal(evidence.repositoryShape.status, 'UNKNOWN');
});


test('architecture evidence combines root backend and nested frontend package manifests', () => {
  const evidence = inferArchitectureEvidence([
    {
      path:'package.json',
      manifest:{
        engines:{node:'22 - 26'},
        dependencies:{express:'4.22.1',sequelize:'6.37.3'}
      }
    },
    {
      path:'frontend/package.json',
      manifest:{
        dependencies:{'@angular/core':'22.0.1','@angular/cli':'22.0.1',rxjs:'7.8.2'}
      }
    }
  ]);
  assert.equal(evidence.frontendArchitecture.value,'Angular');
  assert.equal(evidence.frontendArchitecture.signals[0],'frontend/package.json dependency @angular/core');
  assert.equal(evidence.backendArchitecture.value,'Express');
  assert.equal(evidence.backendArchitecture.signals[0],'package.json dependency express');
  assert.equal(evidence.runtime.value,'Node.js');
  assert.equal(evidence.runtime.signals[0],'package.json engines.node=22 - 26');
  assert.equal(evidence.bundler.value,'Angular CLI');
  assert.equal(evidence.repositoryShape.value,'multi-package repository');
  assert.deepEqual(evidence.source.manifests,['frontend/package.json','package.json']);
});

test('architecture evidence detects SQLite only from an explicit sqlite dependency', () => {
  const evidence = inferArchitectureEvidence({
    dependencies: { sqlite3: '5.1.7' }
  });
  assert.deepEqual(evidence.dataLayer.value,['SQLite']);
  assert.equal(evidence.dataLayer.status,'INFERRED');
  assert.equal(evidence.dataLayer.signals[0],'package.json dependency sqlite3');
});


test('safe action selection blocks cross-origin navigation by default', () => {
  const items = [
    {index:0,locatorIndex:0,visible:true,tag:'a',text:'External',aria:'',href:'https://example.com/other'},
    {index:1,locatorIndex:1,visible:true,tag:'a',text:'Internal',aria:'',href:'/internal'}
  ];
  const actions = selectSafeActions(items, 12, {currentUrl:'https://app.test/'});
  assert.equal(actions.length,1);
  assert.equal(actions[0].href,'/internal');
  assert.equal(isNavigationAllowed('https://example.com/other','https://app.test/'),false);
  assert.equal(isNavigationAllowed('https://example.com/other','https://app.test/',['https://example.com']),true);
});

test('navigation allowlist normalizes origins and fails closed for malformed entries', () => {
  assert.equal(navigationOrigin('/x?ok=1','https://app.test/'),'https://app.test');
  assert.equal(navigationOrigin('javascript:alert(1)','https://app.test/'),null);
  assert.equal(isNavigationAllowed('/x','https://app.test/',['not a url']),true);
});


test('snapshotPage retries transient execution-context teardown caused by navigation', async () => {
  let calls=0;
  const page={
    waitForTimeout:async()=>{},
    evaluate:async()=>{
      calls+=1;
      if(calls===1) throw new Error('Execution context was destroyed, most likely because of a navigation');
      return {
        url:'https://app.test/next',title:'Next',text:'ready',textHash:'1',state:'neutral',
        viewport:{width:1280,height:720},interactiveCount:0,formCount:0,focusedElement:null,
        localStorageKeys:[],documentLanguage:'en',documentDirection:'ltr',
        documentOverflow:{scrollWidth:1280,clientWidth:1280,overflowX:0}
      };
    }
  };
  const snapshot=await snapshotPage(page);
  assert.equal(calls,2);
  assert.equal(snapshot.url,'https://app.test/next');
});
