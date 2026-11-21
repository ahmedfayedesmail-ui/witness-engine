import fs from 'node:fs/promises';
import path from 'node:path';
import { classifyUiChange } from './ui-claims.js';
import { relatedFailedRequests } from './contradictions.js';

function pathOf(url='') { try { return new URL(url).pathname; } catch { return String(url || ''); } }
function matches(value, pattern) {
  if (!pattern) return true;
  try { return new RegExp(pattern, 'i').test(String(value || '')); } catch { return String(value || '').toLowerCase().includes(String(pattern).toLowerCase()); }
}
function asArray(value) { return value == null ? [] : Array.isArray(value) ? value : [value]; }
function finding(contract, page, evidence, confidence='confirmed') {
  return { code:`CONTRACT-${String(contract.id).replace(/[^a-z0-9_-]/gi,'-').toUpperCase()}`, severity:contract.severity || 'high', title:contract.title, page:page.url, persona:page.persona, confidence, contractType:contract.type || null, evidence:{contractId:contract.id,...evidence} };
}

export function inferContractCandidates({ repository=null }={}) {
  const candidates = [];
  const routes = repository?.routes || [];
  const roles = new Set(repository?.roles || []);
  const rolePatterns = [];
  if (roles.has('admin')) rolePatterns.push('admin');
  if (roles.has('seller') || roles.has('vendor')) rolePatterns.push('seller|vendor');
  if (roles.has('owner')) rolePatterns.push('owner');
  if (rolePatterns.length) {
    candidates.push({
      id:'auth.protected-role-route',
      title:'Unauthenticated or lower-privilege personas must not receive privileged role content',
      severity:'high',
      type:'route-access',
      when:{pathPattern:`/(?:${rolePatterns.join('|')})/`},
      personas:['guest','unauthorized','customer'],
      expectStates:['auth-required','forbidden']
    });
  }
  const localized = repository?.files?.some(f=>f.tags?.includes('localization'));
  if (localized) {
    candidates.push({id:'ux.document-locale',title:'The rendered document language must match the requested persona locale',severity:'medium',type:'document-locale',personas:['mobile','rtl','guest','customer','seller','admin','owner']});
  }
  if (routes.some(r=>/checkout|payment|order/i.test(r))) {
    candidates.push({id:'truth.no-payment-success-on-error',title:'Payment/commerce surfaces must not present success after failed network activity',severity:'high',type:'no-success-on-network-error',when:{pathPattern:'/checkout|/payment|/order'}});
  }
  return {schema:'witness-contract-candidates.v1',generatedFrom:{routes:routes.length,roles:[...roles].sort()},contracts:candidates};
}

export function defaultContracts({ repository=null }={}) {
  const inferred=inferContractCandidates({repository});
  return inferred.contracts;
}

export async function loadContracts(file) {
  const contracts=JSON.parse(await fs.readFile(path.resolve(file),'utf8'));
  if (contracts?.schema !== 'witness-contracts.v1') throw new Error('Unsupported WITNESS contract schema.');
  if (!Array.isArray(contracts.contracts)) throw new Error('Contract file must contain a contracts array.');
  return contracts.contracts;
}

export async function writeContractCandidates(file, candidates) {
  await fs.mkdir(path.dirname(path.resolve(file)), {recursive:true});
  await fs.writeFile(path.resolve(file), JSON.stringify({schema:'witness-contracts.v1',contracts:candidates}, null, 2), {mode:0o600});
}

export function evaluateContracts({ contracts=[], page, after=null, before=null, network=[] } = {}) {
  const findings=[];
  for (const contract of contracts) {
    const target=after || page;
    if (!target?.url) continue;
    if (contract.personas && !asArray(contract.personas).includes(page.persona)) continue;
    const pathname=pathOf(target.url);
    if (!matches(pathname, contract.when?.pathPattern)) continue;

    if (contract.type==='route-access') {
      const state=String(target.state || 'neutral');
      if (!asArray(contract.expectStates).includes(state)) findings.push(finding(contract,page,{actualState:state,expectedStates:contract.expectStates,pathname},'confirmed'));
    }

    if (contract.type==='document-locale') {
      const expected=String(page.locale || '').toLowerCase();
      const actual=String(target.documentLanguage || '').toLowerCase();
      if (expected && actual && !actual.startsWith(expected.slice(0,2))) findings.push(finding(contract,page,{expectedLocale:expected,actualDocumentLanguage:actual,direction:target.documentDirection || null},'confirmed'));
    }

    if (contract.type==='no-success-on-network-error') {
      const failed=relatedFailedRequests(network,target.url);
      const text=String(target.text || '');
      // Same reading as CONTRADICTION-001: negation-aware ("Payment unsuccessful" is not a success claim) and,
      // after an action, limited to the text the action changed. A page snapshot with no before is read whole.
      const uiClaim=classifyUiChange(before?.text,text,{extraSuccessCues:['paid']});
      if (failed.length && uiClaim.kind==='success') {
        findings.push(finding(contract,page,{failedRequests:failed.slice(0,12),visibleTextExcerpt:text.slice(0,1200),uiClaim},'confirmed'));
      }
    }

    if (contract.type==='visible-text') {
      const text=String(target.text || '');
      for (const value of asArray(contract.mustContain)) if (!text.toLowerCase().includes(String(value).toLowerCase())) findings.push(finding(contract,page,{assertion:'mustContain',value,excerpt:text.slice(0,1200)},'confirmed'));
      for (const value of asArray(contract.mustNotContain)) if (text.toLowerCase().includes(String(value).toLowerCase())) findings.push(finding(contract,page,{assertion:'mustNotContain',value,excerpt:text.slice(0,1200)},'confirmed'));
    }
  }
  return findings;
}
