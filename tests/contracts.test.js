import test from 'node:test';
import assert from 'node:assert/strict';
import { inferContractCandidates, evaluateContracts } from '../src/contracts.js';

test('contract inference proposes authorization and locale contracts from repository signals', () => {
  const repository={routes:['/admin','/checkout'],roles:['admin','seller'],files:[{tags:['localization']}]};
  const out=inferContractCandidates({repository});
  assert.ok(out.contracts.some(c=>c.id==='auth.protected-role-route'));
  assert.ok(out.contracts.some(c=>c.id==='ux.document-locale'));
  assert.ok(out.contracts.some(c=>c.id==='truth.no-payment-success-on-error'));
});

test('route-access contract reports privileged content exposed to unauthorized persona', () => {
  const contract={id:'admin-route',title:'No admin content',severity:'high',type:'route-access',when:{pathPattern:'/admin'},personas:['guest'],expectStates:['auth-required','forbidden']};
  const findings=evaluateContracts({contracts:[contract],page:{url:'https://example.test/admin',persona:'guest'},after:{url:'https://example.test/admin',state:'success',text:'Admin Dashboard'}});
  assert.equal(findings.length,1);
  assert.equal(findings[0].severity,'high');
});

test('document locale contract only fires when an actual mismatch is observed', () => {
  const contract={id:'locale',title:'Locale mismatch',severity:'medium',type:'document-locale',personas:['rtl']};
  assert.equal(evaluateContracts({contracts:[contract],page:{url:'https://example.test',persona:'rtl',locale:'ar-EG'},after:{url:'https://example.test',documentLanguage:'en-US'}}).length,1);
  assert.equal(evaluateContracts({contracts:[contract],page:{url:'https://example.test',persona:'rtl',locale:'ar-EG'},after:{url:'https://example.test',documentLanguage:'ar-EG'}}).length,0);
});
