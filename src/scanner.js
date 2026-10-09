import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createEvidenceStore } from './evidence.js';
import { buildBehaviorGraph } from './graph.js';
import { detectPageIssues } from './detectors.js';
import { choosePersonas, prioritizeActions } from './planner.js';
import { inspectRepository, getChangedFiles } from './repository.js';
import { collectActionInventory, selectSafeActions, settlePage, withNavigationRecovery } from './exploration.js';
import { detectContradictions } from './contradictions.js';
import { detectBehaviorInvariants } from './invariants.js';
import { contractObservation } from './behavior.js';
import { normalizeReproduction, saveScreenshot, writeReplayScript } from './reproduction.js';
import { compareToBaseline } from './baseline.js';
import { exploreJourneys } from './journey.js';
import { buildCoverage } from './coverage.js';
import { buildSarif } from './sarif.js';
import { defaultSafetyPolicy } from './policy.js';
import { assertScanTarget } from './target-guard.js';
import { installNavigationBoundary } from './navigation-boundary.js';
import { buildChromiumHostResolverRules, chromiumDnsLaunchArgs } from './browser-dns.js';
import { discoverWebRoutes } from './discovery.js';
import { buildStateModel, compareStateModels } from './state-model.js';
import { buildApplicationSentinel } from './sentinel.js';
import { updateBehaviorMemory } from './memory.js';
import { defaultContracts, evaluateContracts } from './contracts.js';
import { checkApplies, loadBusinessTruthContractsObject, runBusinessTruthChecks } from './business-truth.js';
import { ensurePlaywrightChromium } from './browser-setup.js';
import { analyzePersonaCollisions } from './persona-collision.js';
import { authorizeFeatures, requiredFeaturesForScan } from './entitlements.js';
import { printLicenseExpiryWarning } from './license-support.js';
import { behaviorDigest, buildBehaviorTimelineFromScan, deriveSequenceEdges } from './deep-behavioral.js';
import { planCounterfactualExploration } from './counterfactual-planner.js';
import { loadEvidencePublisherSigner } from './evidence-signing.js';

function absUrl(base, href){try{return new URL(href,base).href.split('#')[0];}catch{return null;}}
function sameOrigin(a,b){try{return new URL(a).origin===new URL(b).origin;}catch{return false;}}
function focusMatch(value,focus){if(!focus)return true; return String(value||'').toLowerCase().includes(String(focus).toLowerCase());}
function uniqueBy(items,keyFn){return [...new Map(items.map(v=>[keyFn(v),v])).values()];}
function isHttp(value){try{return ['http:','https:'].includes(new URL(value).protocol);}catch{return false;}}
function safeError(e){return String(e?.message||e||'unknown error').slice(0,1200);}
function safeNetworkEndpoint(value){try{const u=new URL(String(value));return {endpoint:(u.protocol+'//'+u.host+u.pathname).slice(0,1200),queryPresent:Boolean(u.search),fragmentPresent:Boolean(u.hash)};}catch{return {endpoint:String(value).split('?')[0].split('#')[0].slice(0,1200),queryPresent:String(value).includes('?'),fragmentPresent:String(value).includes('#')};}}

export function buildDeepBehaviorScanSurface(result = {}){
  const timeline = buildBehaviorTimelineFromScan(result);
  const sequenceEdges = deriveSequenceEdges(timeline);
  const behaviorFingerprint = behaviorDigest(timeline);
  const counterfactualPlan = planCounterfactualExploration({
    events: timeline,
    environment: 'unknown',
    maxBranches: 24,
    maxDepth: 4,
    maxInterventionsPerBranch: 1
  });
  const sourceCounts = timeline.reduce((counts,event) => {
    counts[event.source] = (counts[event.source] || 0) + 1;
    return counts;
  }, {});
  return {
    schema: 'witness-deep-behavior-scan.v1',
    timeline,
    sequenceEdges,
    behaviorDigest: behaviorFingerprint,
    summary: { events: timeline.length, sequenceEdges: sequenceEdges.length, sourceCounts },
    counterfactualPlan,
    counterfactualReady: {
      interventionRequired: true,
      executionNotRun: true,
      failClosed: true
    }
  };
}

async function loadPlaywright(){
  try {
    const playwright = await import('playwright');
    const setup = await ensurePlaywrightChromium({playwright, quiet:true, install:true});
    if (setup.browserReady) return playwright;
  } catch {}
  // Active target scans fail closed without Playwright because the safety boundary
  // relies on request routing, Service Worker blocking and WebSocket routing.
  // The native CDP runtime remains available to setup/diagnostic surfaces only.
  return null;
}

function seedRoutes({url,repository,changedFiles,mode,focus}){
  const candidates=[url];
  for(const raw of repository?.routes||[]){
    const next=absUrl(url,raw);
    if(next && sameOrigin(url,next) && focusMatch(next,focus)) candidates.push(next);
  }
  if(mode==='change' && changedFiles.length){
    const changedText=changedFiles.join(' ').toLowerCase();
    const prioritized=candidates.filter(v=>changedText.includes(new URL(v).pathname.toLowerCase().replaceAll('/','')) || changedText.includes(new URL(v).pathname.toLowerCase()));
    return uniqueBy([...prioritized,...candidates],v=>v);
  }
  return uniqueBy(candidates,v=>v);
}

export function buildSeededRoutes({url,repository,changedFiles=[],mode='full',focus=null,discoveredRoutes=[]}={}){
  const routes=[...seedRoutes({url,repository,changedFiles,mode,focus}),...(discoveredRoutes||[])];
  return uniqueBy(routes.filter(v=>v===url || focusMatch(v,focus)),v=>v);
}

export async function runInitialBusinessTruthChecks({page,browserSnapshot,persona,checks=[]}={}){
  const initialChecks=(Array.isArray(checks)?checks:[]).filter(check=>!check?.when?.actionTextPattern);
  if(initialChecks.length===0) return {observations:[],findings:[]};
  return runBusinessTruthChecks({
    page,
    browserSnapshot,
    after:browserSnapshot,
    action:null,
    persona,
    checks:initialChecks
  });
}

function extendBoundaryForBusinessTruth(boundary,{checks=[],browserSnapshot=null,after=null,action=null,persona=null}={}){
  if(!boundary?.networkOrigins) return;
  const sourcePage=after || browserSnapshot || {};
  for(const check of Array.isArray(checks)?checks:[]){
    if(!checkApplies(check,{page:{...sourcePage,persona},after,action})) continue;
    const observation=check?.api?.observation || {};
    if(String(observation.mode || 'same-origin').toLowerCase()!=='cross-origin') continue;
    const allowed=Array.isArray(observation.allowedOrigins) ? observation.allowedOrigins : (observation.allowedOrigins ? [observation.allowedOrigins] : []);
    for(const value of allowed){
      try{
        const origin=new URL(String(value)).origin;
        if(origin) boundary.networkOrigins.add(origin);
      }catch{}
    }
  }
}

export async function scanApplication({
  url, output, repo=null, maxPages=30, focus=null, headed=false, mode='full', personas=['guest'],
  allowSafeActions=false, maxActionsPerPage=6, changeBase='HEAD~1', personaProfiles={}, baseline=null, authorization=null, allowPrivate=false, discoveryOnly=false, memoryFile=null, contracts=null, businessTruth=null,
  workflowConfig=null,
  evidenceSigningKeyFile=null, evidenceSigningKeyId=null,
  licenseFile=null, licensePublicKeyFile=null, licenseRepoUrl=null, allowedNavigationOrigins=[], allowedNetworkOrigins=[]
}){
  if(!isHttp(url)) throw new Error('WITNESS supports http/https start URLs only.');
  await fs.mkdir(output,{recursive:true});
  const runId=crypto.randomUUID();
  let repository=null, changedFiles=[];
  if(repo){
    repository=await inspectRepository(repo);
    if(mode==='change') changedFiles=await getChangedFiles(repo,changeBase);
  }
  const personaMatrix=choosePersonas({requested:personas,repository});
  const activeContracts = Array.isArray(contracts) ? contracts : defaultContracts({repository});
  const activeBusinessTruth = Array.isArray(businessTruth) ? loadBusinessTruthContractsObject({schema:'witness-business-truth.v1',checks:businessTruth}) : (businessTruth?.checks ? loadBusinessTruthContractsObject(businessTruth) : []);
  const coreLicense = await authorizeFeatures({
    features: ['full-scan'],
    licenseFile,
    publicKeyFile: licensePublicKeyFile,
    repoPath: repo || process.cwd(),
    repoUrl: licenseRepoUrl
  });
  const requiredCommercialFeatures = requiredFeaturesForScan({
    plan: coreLicense.plan,
    personas: personaMatrix.map(p => p.id),
    businessTruth: activeBusinessTruth
  });
  const license = await authorizeFeatures({
    features: requiredCommercialFeatures,
    licenseFile,
    publicKeyFile: licensePublicKeyFile,
    repoPath: repo || process.cwd(),
    repoUrl: licenseRepoUrl
  });
  printLicenseExpiryWarning(license.expiresAt);
  const targetAuthorization=await assertScanTarget({url,authorization,repo,mode,allowPrivate,discoveryOnly:false});
  let webDiscovery={schema:'witness-web-discovery.v1',origin:new URL(url).origin,robotsFound:false,sitemapsChecked:[],routes:[]};
  try{webDiscovery=await discoverWebRoutes(url,{maxRoutes:250,allowPrivate:Boolean(allowPrivate || authorization?.authorizationType==='local-repository')});}catch(e){webDiscovery={...webDiscovery,error:safeError(e)};}
  const evidencePublisherSigner = evidenceSigningKeyFile || evidenceSigningKeyId
    ? await loadEvidencePublisherSigner({filePath:evidenceSigningKeyFile,kid:evidenceSigningKeyId})
    : null;
  const evidence=await createEvidenceStore(output,{runId,startUrl:url,focus,maxPages,mode,personas:personaMatrix.map(p=>p.id),allowSafeActions,maxActionsPerPage,authorization:targetAuthorization},{publisherSigner:evidencePublisherSigner});
  await evidence.append('license.verified',{plan:license.plan,features:license.features,expiresAt:license.expiresAt,kid:license.kid,requiredFeatures:requiredCommercialFeatures});

  if(repository){
    await fs.writeFile(path.join(output,'repository.json'),JSON.stringify(repository,null,2));
    await evidence.append('repository.inspected',{root:repository.root,scannedFiles:repository.scannedFiles,candidateRoutes:repository.routes.length,apiSurfaces:repository.api.length,roles:repository.roles,states:repository.states,git:repository.git});
    if(mode==='change'){
      await fs.writeFile(path.join(output,'changed-files.json'),JSON.stringify({base:changeBase,files:changedFiles},null,2));
      await evidence.append('repository.change-scan',{base:changeBase,files:changedFiles});
    }
  }
  await evidence.append('personas.selected',personaMatrix.map(p=>({id:p.id,label:p.label,locale:p.locale,viewport:p.viewport,profile:personaProfiles?.[p.id] ? 'provided' : 'not-provided'})));
  await fs.writeFile(path.join(output,'web-discovery.json'),JSON.stringify(webDiscovery,null,2));
  await evidence.append('web.discovery',webDiscovery);

  const playwright=await loadPlaywright();
  const browserRuntime = playwright?.__witnessNativeCdp ? 'native-cdp' : (playwright ? 'playwright' : 'unavailable');
  if(!playwright){
    const coverage=buildCoverage({repository,pages:[],personas:personaMatrix,mode,focus,changedFiles,startUrl:url});
    const stateModel=buildStateModel({pages:[],repository,changedFiles});
    const result={schema:'witness-scan.v5',runId,browserRuntime,mode:'static-only-blocked',focus,personas:personaMatrix.map(p=>p.id),authorization:targetAuthorization,license:{plan:license.plan,features:license.features,expiresAt:license.expiresAt,kid:license.kid,requiredFeatures:requiredCommercialFeatures},businessTruth:[],summary:{pagesVisited:0,routesDiscovered:repository?.routes.length||0,personasExecuted:0,statesObserved:0,actionsInventoried:0,safeActionsExecuted:0,businessTruthChecks:0,businessTruthContradictions:0,confirmedFindings:0,high:0,medium:0,low:0,blocked:['PLAYWRIGHT_NOT_INSTALLED']},repository,changedFiles,pages:[],findings:[],contracts:[],graph:{nodes:[],edges:[]},stateModel,stateDiff:null,coverage,policy:defaultSafetyPolicy()};
    result.sentinel=buildApplicationSentinel({result,stateModel,previousStateModel:null});
    result.deepBehavioral=buildDeepBehaviorScanSurface(result);
    await fs.writeFile(path.join(output,'deep-behavior.json'),JSON.stringify(result.deepBehavioral,null,2));
    await evidence.append('deep.behavior.timeline',result.deepBehavioral.summary);
    await evidence.append('run.blocked',result); await evidence.append('sentinel.evaluated',{status:result.sentinel.gate.status,riskBand:result.sentinel.risk.riskBand}); await evidence.finalize({status:'blocked',summary:result.summary});
    if(memoryFile){ try { result.memory=await updateBehaviorMemory(memoryFile,{result,stateModel,sentinel:result.sentinel}); } catch(e) { result.memory={enabled:false,error:safeError(e),file:memoryFile}; } }
    await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
    await fs.writeFile(path.join(output,'behavior.json'),JSON.stringify({schema:'witness-behavior.v2',runId,contracts:[],graph:result.graph,coverage,stateModel,stateDiff:null},null,2));
    await fs.writeFile(path.join(output,'state-model.json'),JSON.stringify(stateModel,null,2));
    await fs.writeFile(path.join(output,'persona-simulation.json'),JSON.stringify(result.sentinel.simulation,null,2));
    await fs.writeFile(path.join(output,'contracts-applied.json'),JSON.stringify({schema:'witness-contracts-applied.v1',contracts:activeContracts},null,2));
    await fs.writeFile(path.join(output,'business-truth-applied.json'),JSON.stringify({schema:'witness-business-truth.v1',checks:activeBusinessTruth},null,2));
    await fs.writeFile(path.join(output,'change-impact.json'),JSON.stringify(result.sentinel.risk,null,2));
    await fs.writeFile(path.join(output,'sentinel.json'),JSON.stringify(result.sentinel,null,2));
    await fs.writeFile(path.join(output,'coverage.json'),JSON.stringify(coverage,null,2));
    await fs.writeFile(path.join(output,'policy.json'),JSON.stringify(defaultSafetyPolicy(),null,2));
    await fs.writeFile(path.join(output,'results.sarif'),JSON.stringify(buildSarif(result),null,2));
    return result;
  }

  const pages=[], findings=[], observations=[];
  const blocked=[];
  const seededRoutes=buildSeededRoutes({url,repository,changedFiles,mode,focus,discoveredRoutes:webDiscovery.routes}).slice(0,maxPages*3);
  await evidence.append('discovery.seeded',{count:seededRoutes.length,urls:seededRoutes.slice(0,100)});
  if(workflowConfig){
    await evidence.append('workflow.execution-configured',{schema:'witness-critical-workflows.v1',workflowCount:Array.isArray(workflowConfig)?workflowConfig.length:(workflowConfig.workflows||[]).length});
  }

  for(const persona of personaMatrix){
    await evidence.append('persona.started',{id:persona.id,label:persona.label,locale:persona.locale,viewport:persona.viewport,profileProvided:Boolean(personaProfiles?.[persona.id])});
    const businessTruthNetworkOrigins=[];
    for(const check of activeBusinessTruth){
      const observation=check?.api?.observation || {};
      const allowed=Array.isArray(observation.allowedOrigins) ? observation.allowedOrigins : (observation.allowedOrigins ? [observation.allowedOrigins] : []);
      for(const value of allowed) businessTruthNetworkOrigins.push(value);
    }
    const browserResolverRules=await buildChromiumHostResolverRules([
      url,
      ...allowedNavigationOrigins,
      ...allowedNetworkOrigins,
      ...businessTruthNetworkOrigins
    ],{allowPrivate:Boolean(allowPrivate || authorization?.authorizationType==='local-repository')});
    const browser=await playwright.chromium.launch({
      headless:!headed,
      args:chromiumDnsLaunchArgs(browserResolverRules)
    });
    const contextOptions={viewport:persona.viewport,locale:persona.locale,serviceWorkers:'block',extraHTTPHeaders:{'Accept-Language':persona.locale}};
    const storageState=personaProfiles?.[persona.id];
    if(storageState){
      try{await fs.access(path.resolve(storageState)); contextOptions.storageState=path.resolve(storageState);}catch{blocked.push(`MISSING_PROFILE:${persona.id}`); await evidence.append('persona.profile-missing',{id:persona.id,path:storageState});}
    } else if(!['guest','mobile','rtl','desktop'].includes(persona.id)) {
      await evidence.append('persona.auth-not-provided',{id:persona.id,message:'No authentication profile was supplied; WITNESS will not fabricate one.'});
    }
    const context=await browser.newContext(contextOptions);
    const queue=[...seededRoutes];
    const seen=new Set();
    const routeBudget=mode==='focus'&&focus?Math.max(6,Math.ceil(maxPages/2)):maxPages;

    while(queue.length && seen.size<routeBudget){
      const current=queue.shift();
      if(!current || seen.has(current)) continue;
      if(mode==='focus' && focus && !focusMatch(current,focus) && current!==url) continue;
      seen.add(current);
      const page=await context.newPage();
      const pageErrors=[], consoleErrors=[], failedRequests=[], actionNetwork=[];
      const blockedNavigations=[];
      const blockedNetworks=[];
      const websockets=[];
      const navigationBoundary=await installNavigationBoundary({
        page,
        context,
        targetUrl:url,
        allowedOrigins:allowedNavigationOrigins,
        allowedNetworkOrigins:allowedNetworkOrigins.length ? allowedNetworkOrigins : allowedNavigationOrigins,
        onBlocked:async block=>{
          const item={url:safeNetworkEndpoint(block.url),origin:block.origin,method:block.method,frameUrl:block.frameUrl,reason:block.reason,resourceType:block.resourceType || null};
          if(String(block.reason || '').startsWith('navigation-')) blockedNavigations.push(item);
          else blockedNetworks.push(item);
        }
      });
      let absorbedBoundaryFailures = 0;
      const absorbBoundaryFailures = () => {
        const failures = navigationBoundary.callbackFailures || [];
        while (absorbedBoundaryFailures < failures.length) {
          const failure = failures[absorbedBoundaryFailures++];
          const reason = String(failure.reason || 'navigation-boundary-callback-failed');
          const item = {
            url: failure.origin || null,
            origin: failure.origin || null,
            method: null,
            frameUrl: null,
            reason,
            resourceType: failure.resourceType || null,
            diagnosticError: String(failure.error || 'diagnostic callback failed')
          };
          if (reason.startsWith('navigation-')) blockedNavigations.push(item);
          else blockedNetworks.push(item);
          blocked.push('NAVIGATION_BOUNDARY_DIAGNOSTIC_FAILED');
        }
      };
      const networkSeen=new Set();
      const addNetwork=(item,target=failedRequests)=>{const key=[item.method||'',item.url||'',item.status||'',item.error||''].join('|'); if(networkSeen.has(key))return; networkSeen.add(key); target.push(item);};
      page.on('pageerror',e=>pageErrors.push(safeError(e)));
      page.on('console',m=>{if(m.type()==='error') consoleErrors.push(String(m.text()).slice(0,1200));});
      page.on('request',req=>{if(['xhr','fetch','document'].includes(req.resourceType())) actionNetwork.push({url:req.url(),status:null,error:null,method:req.method(),resourceType:req.resourceType()});});
      page.on('requestfailed',req=>addNetwork({url:req.url(),status:null,error:req.failure()?.errorText||'requestfailed',method:req.method(),resourceType:req.resourceType()}));
      page.on('websocket',ws=>{
        const item={...safeNetworkEndpoint(ws.url()),events:{open:0,close:0,error:0},framesReceived:0,framesSent:0};
        websockets.push(item);
        try{ws.on('open',()=>{item.events.open++;});}catch{}
        try{ws.on('close',()=>{item.events.close++;});}catch{}
        try{ws.on('socketerror',()=>{item.events.error++;});}catch{}
        try{ws.on('framereceived',()=>{item.framesReceived++;});}catch{}
        try{ws.on('framesent',()=>{item.framesSent++;});}catch{}
      });
      page.on('response',response=>{
        const req=response.request();
        if(['xhr','fetch','document'].includes(req.resourceType())){
          const item={url:response.url(),status:response.status(),error:null,method:req.method(),resourceType:req.resourceType()};
          if(response.status()>=400) addNetwork(item,failedRequests);
          actionNetwork.push(item);
        }
      });

      const record={url:current,title:'',browserRuntime,viewport:persona.viewport,persona:persona.id,locale:persona.locale,links:[],forms:[],buttons:[],actions:[],transitions:[],initialBusinessTruth:[],documentOverflow:{},state:'neutral',pageErrors,consoleErrors,failedRequests,artifacts:[],auth:{},websockets,serviceWorkers:{available:false,controller:null,registrations:[]},pageSettlement:null,navigationBlocks:blockedNavigations,networkBlocks:blockedNetworks};
      try{
        await page.goto(current,{waitUntil:'domcontentloaded',timeout:45000});
        let settlement=await settlePage(page,{maxWaitMs:1500,intervalMs:150,stableSamples:2});
        let recovered=false;
        const observe=async operation=>{
          const result=await withNavigationRecovery(page,operation,{maxWaitMs:1800,intervalMs:100,stableSamples:2});
          if(result.recovered){
            recovered=true;
            settlement={
              snapshot:result.snapshot,
              settlement:result.settlement
            };
          }
          return result.value;
        };

        record.serviceWorkers=await observe(async()=>page.evaluate(async()=>{
          try{const registrations=await navigator.serviceWorker.getRegistrations();return {available:true,controller:navigator.serviceWorker.controller?.scriptURL || null,registrations:registrations.map(reg=>({scope:reg.scope,scriptUrl:reg.active?.scriptURL || null,state:reg.active?.state || null,controlled:reg.active?.scriptURL===navigator.serviceWorker.controller?.scriptURL && Boolean(reg.active?.scriptURL===navigator.serviceWorker.controller?.scriptURL && navigator.serviceWorker.controller)}))};}
          catch(error){return {available:false,controller:null,registrations:[],error:String(error?.message||error).slice(0,400)};}
        }));
        if(record.serviceWorkers.available){record.serviceWorkers.controller=record.serviceWorkers.controller ? safeNetworkEndpoint(record.serviceWorkers.controller).endpoint : null;record.serviceWorkers.registrations=record.serviceWorkers.registrations.map(reg=>({...reg,scope:safeNetworkEndpoint(reg.scope).endpoint,scriptUrl:reg.scriptUrl?safeNetworkEndpoint(reg.scriptUrl).endpoint:null}));}
        const initial=settlement.snapshot
        extendBoundaryForBusinessTruth(navigationBoundary,{checks:activeBusinessTruth,browserSnapshot:initial,persona:persona.id});
        record.pageSettlement=settlement.settlement;
        record.url=initial.url; record.title=initial.title; record.text=initial.text; record.textHash=initial.textHash; record.state=initial.state; record.viewport=initial.viewport; record.documentOverflow=initial.documentOverflow; record.documentLanguage=initial.documentLanguage; record.documentDirection=initial.documentDirection;
        record.links=await observe(()=>page.locator('a[href]').evaluateAll(nodes=>nodes.map(n=>({text:(n.textContent||'').trim().replace(/\s+/g,' ').slice(0,120),href:n.getAttribute('href')||''})).filter(x=>x.href)));
        record.forms=await observe(()=>page.locator('form').evaluateAll(forms=>forms.map((form,index)=>{const inputs=[...form.querySelectorAll('input,textarea,select')];const accessibleLabels=inputs.filter(el=>el.labels?.length||el.getAttribute('aria-label')||el.getAttribute('aria-labelledby')).length;return {index,action:form.getAttribute('action')||'',method:(form.getAttribute('method')||'get').toLowerCase(),inputs:inputs.length,accessibleLabels};})));
        record.actions=await observe(()=>collectActionInventory(page));
        record.buttons=record.actions
          .filter(action=>action.tag==='button'||action.role==='button')
          .map((action,index)=>({index,label:action.accessibleLabel,visible:action.visible}));
        if(recovered) record.pageSettlement=settlement.settlement;
        record.auth={required:initial.state==='auth-required',forbidden:initial.state==='forbidden',profileProvided:Boolean(contextOptions.storageState)};
        for(const link of record.links){const next=absUrl(current,link.href);if(next&&sameOrigin(url,next)&&!seen.has(next)&&focusMatch(next,focus))queue.push(next);}
        const pageFindings=detectPageIssues({...record,text:initial.text});
        const pageContractFindings=evaluateContracts({contracts:activeContracts,page:{...record,text:initial.text,state:initial.state,url:initial.url,documentLanguage:initial.documentLanguage,documentDirection:initial.documentDirection},network:failedRequests});
        const initialFindings=[...pageFindings,...pageContractFindings];
        findings.push(...initialFindings);
        await evidence.append('page.scanned',{page:{...record,snapshot:initial},findings:initialFindings,contractsApplied:activeContracts.map(c=>c.id)});
        if(activeBusinessTruth.length){
          const initialBusinessTruth=await runInitialBusinessTruthChecks({
            page,
            browserSnapshot:initial,
            persona:persona.id,
            checks:activeBusinessTruth
          });
          record.initialBusinessTruth=initialBusinessTruth.observations;
          for(const observation of initialBusinessTruth.observations){
            await evidence.append('business-truth.initial-observed',observation);
          }
          for(const finding of initialBusinessTruth.findings){
            const f={...finding,page:initial.url,persona:persona.id};
            f.evidence.reproduction=normalizeReproduction({
              url:initial.url,
              persona:persona.id,
              action:null,
              before:null,
              after:initial,
              selector:null
            });
            const screenshot=await saveScreenshot(
              page,
              output,
              persona.id + '-' + f.code + '-initial-' + (pages.length + 1)
            );
            if(screenshot){
              f.evidence.screenshot=screenshot;
              record.artifacts.push(screenshot);
            }
            try{f.evidence.replayScript=await writeReplayScript(output,f);}catch{}
            findings.push(f);
            await evidence.append('finding.confirmed',f);
          }
        }

        if(allowSafeActions){
          const journey = await exploreJourneys({
            page,
            startUrl: current,
            persona: persona.id,
            maxTransitions: maxActionsPerPage,
            evidenceAppend: (type,payload)=>evidence.append(type,payload),
            output,
            saveScreenshot,
            writeReplay: writeReplayScript,
            workflowConfig,
            allowedNavigationOrigins,
            onStep: async ({transition,before,after,action,status,actionUrl}) => {
              const visibleNetwork=uniqueBy(actionNetwork,v=>[v.method||'',v.url||'',v.status||'',v.error||''].join('|')).slice(0,40);
              const contradictions=detectContradictions({before,after,network:visibleNetwork});
              const invariants=detectBehaviorInvariants({page:actionUrl,before,after,action,network:visibleNetwork});
              const contractFindings=evaluateContracts({contracts:activeContracts,page:{...record,url:actionUrl,text:after.text,state:after.state,persona:persona.id,locale:persona.locale,documentLanguage:after.documentLanguage,documentDirection:after.documentDirection},after,network:visibleNetwork});
              const allBehaviorFindings=[...contradictions,...invariants,...contractFindings];
              let businessTruth={observations:[],findings:[]};
              if(activeBusinessTruth.length){
                extendBoundaryForBusinessTruth(navigationBoundary,{checks:activeBusinessTruth,after,action,persona:persona.id});
                businessTruth=await runBusinessTruthChecks({page,browserSnapshot:after,after,action,persona:persona.id,checks:activeBusinessTruth});
                for(const observation of businessTruth.observations){ await evidence.append('business-truth.observed',observation); }
                for(const finding of businessTruth.findings){
                  const f={...finding,page:actionUrl,persona:persona.id};
                  f.evidence.reproduction=normalizeReproduction({url:actionUrl,persona:persona.id,action:action.text||action.aria,before,after,selector:action.selector});
                  const screenshot=await saveScreenshot(page,output,`${persona.id}-${f.code}-${pages.length+1}-${record.transitions.length+1}`);
                  if(screenshot){f.evidence.screenshot=screenshot; record.artifacts.push(screenshot);}
                  try{f.evidence.replayScript=await writeReplayScript(output,f);}catch{}
                  allBehaviorFindings.push(f);
                  findings.push(f);
                  await evidence.append('finding.confirmed',f);
                }
              }
              const observation=contractObservation({before,after,network:visibleNetwork,action});
              observations.push({persona:persona.id,page:actionUrl,observation});
              const enriched={...transition,network:visibleNetwork,observation,findings:allBehaviorFindings,businessTruth:businessTruth.observations};
              record.transitions.push(enriched);
              for(const c of allBehaviorFindings){
                const evidencePayload={...c.evidence,reproduction:normalizeReproduction({url:actionUrl,persona:persona.id,action:action.text||action.aria,before,after,selector:action.selector}),action,network:visibleNetwork};
                const f={...c,page:actionUrl,persona:persona.id,evidence:evidencePayload};
                const screenshot=await saveScreenshot(page,output,`${persona.id}-${c.code}-${pages.length+1}-${record.transitions.length}`);
                if(screenshot){f.evidence.screenshot=screenshot; record.artifacts.push(screenshot);}
                try{f.evidence.replayScript=await writeReplayScript(output,f);}catch{}
                findings.push(f);
                await evidence.append('finding.confirmed',f);
              }
              actionNetwork.length=0;
              if(status==='observed' && sameOrigin(url,after.url) && after.url!==actionUrl && !seen.has(after.url) && focusMatch(after.url,focus)) queue.push(after.url);
            }
          });
          findings.push(...journey.findings);
          for(const transition of journey.journeys.filter(x=>x.type==='reentry-probe')) {
            record.transitions.push(transition);
          }
          if(page.url()!==current && sameOrigin(url,page.url()) && !seen.has(page.url()) && focusMatch(page.url(),focus)) queue.push(page.url());
        }
        if(pageFindings.some(f=>['high','medium'].includes(f.severity)) && record.artifacts.length===0){const screenshot=await saveScreenshot(page,output,`${persona.id}-page-${pages.length+1}`);if(screenshot)record.artifacts.push(screenshot);}
      }catch(e){
        absorbBoundaryFailures();
        const f={code:'NAV-001',severity:'high',title:'Navigation failed',page:current,persona:persona.id,evidence:{error:safeError(e)},confidence:'confirmed',reproduction:{startUrl:current,persona:persona.id}};
        if(!blockedNavigations.length) { findings.push(f); await evidence.append('page.failed',{page:current,finding:f}); }
      }
      absorbBoundaryFailures();
      if(blockedNavigations.length) await evidence.append('navigation.blocked',{page:current,blocks:[...blockedNavigations]});
      if(blockedNetworks.length) await evidence.append('network.blocked',{page:current,blocks:[...blockedNetworks]});
      pages.push(record); await navigationBoundary.dispose(); await page.close();
    }
    await browser.close(); await evidence.append('persona.completed',{id:persona.id,pages:seen.size,authProfileProvided:Boolean(storageState)});
  }

  const graph=buildBehaviorGraph(pages);
  for(const persona of personaMatrix) graph.nodes.push({id:`persona:${persona.id}`,kind:'persona',label:persona.label});
  for(const p of pages){
    graph.nodes.push({id:`persona:${p.persona}`,kind:'persona',label:p.persona});
    graph.edges.push({from:`persona:${p.persona}`,to:`route:${p.url}`,kind:'persona-explored'});
    for(const t of p.transitions){
      if(t.after?.textHash){
        const stateId=`state:${p.persona}:${p.url}:${t.after.textHash}`;
        graph.nodes.push({id:stateId,kind:'state',label:t.after.title||t.after.url});
        graph.edges.push({from:`route:${p.url}`,to:stateId,kind:'transition'});
      } else if(t.type==='reentry-probe') {
        const reentryId=`reentry:${p.persona}:${p.url}:${t.action?.label||t.action?.text||'probe'}`;
        graph.nodes.push({id:reentryId,kind:'reentry',label:t.action?.label||t.action?.text||'re-entry probe',status:t.reentryStatus||'unknown'});
        graph.edges.push({from:`route:${p.url}`,to:reentryId,kind:'reentry'});
      }
    }
  }
  const uniqueNodes=uniqueBy(graph.nodes,n=>n.id), uniqueEdges=uniqueBy(graph.edges,e=>`${e.from}|${e.to}|${e.kind}`);
  const uniqueFindings=uniqueBy(findings,f=>{
    const e=f?.evidence||{};
    const action=e.action||f?.action||{};
    return [f?.code||'unknown',f?.page||'',f?.persona||'',action.selector||action.href||action.text||'',e.destination||'',e.reentryStatus||''].join('|');
  });
  const routeNodes=uniqueNodes.filter(n=>n.kind==='route');
  const coverage=buildCoverage({repository,pages,personas:personaMatrix,mode,focus,changedFiles,startUrl:url});
  const stateModel=buildStateModel({pages,repository,changedFiles});
  const personaCollisions=analyzePersonaCollisions({pages,stateModel});
  const observedStateCount=stateModel.summary?.states || 0;
  let baselineJson=null, stateDiff=null;
  if(baseline){
    try { baselineJson=JSON.parse(await fs.readFile(baseline,'utf8')); stateDiff=compareStateModels(stateModel,baselineJson.stateModel); }
    catch {}
  }
  const businessTruthObservations=pages.flatMap(p=>[...(p.initialBusinessTruth||[]),...(p.transitions||[]).flatMap(t=>t.businessTruth||[])]);
  const result={schema:'witness-scan.v5',runId,browserRuntime,mode,focus,personas:personaMatrix.map(p=>p.id),repository,changedFiles,baseline:null,authorization:targetAuthorization,license:{plan:license.plan,features:license.features,expiresAt:license.expiresAt,kid:license.kid,requiredFeatures:requiredCommercialFeatures},businessTruth:businessTruthObservations,personaCollisions,
    summary:{pagesVisited:pages.length,routesDiscovered:routeNodes.length,personasExecuted:personaMatrix.length,statesObserved:observedStateCount,actionsInventoried:pages.reduce((n,p)=>n+p.actions.length,0),safeActionsExecuted:pages.reduce((n,p)=>n+p.transitions.length,0),contractsObserved:observations.length,businessTruthChecks:pages.reduce((n,p)=>n+(p.initialBusinessTruth?.length||0)+p.transitions.reduce((m,t)=>m+(t.businessTruth?.length||0),0),0),businessTruthContradictions:uniqueFindings.filter(f=>f.code==='BUSINESS-TRUTH-001').length,confirmedFindings:uniqueFindings.length,high:uniqueFindings.filter(f=>f.severity==='high').length,medium:uniqueFindings.filter(f=>f.severity==='medium').length,low:uniqueFindings.filter(f=>f.severity==='low').length,blocked:[...blocked]},
    pages,findings:uniqueFindings,contracts:observations,graph:{nodes:uniqueNodes,edges:uniqueEdges},stateModel,stateDiff,meta:{seededRoutes:seededRoutes.length,authProfilesProvided:personaMatrix.filter(p=>Boolean(personaProfiles?.[p.id])).length,workflowConfigApplied:Boolean(workflowConfig),safety:'destructive actions denied by policy',contractsApplied:activeContracts.map(c=>c.id)},coverage,policy:defaultSafetyPolicy()
  };
  if(baseline){try{result.baseline=await compareToBaseline(result,baseline);await fs.writeFile(path.join(output,'baseline-diff.json'),JSON.stringify(result.baseline,null,2));await evidence.append('baseline.compared',result.baseline);}catch(e){result.baseline={schema:'witness-baseline-diff.v1',error:safeError(e),path:baseline};await evidence.append('baseline.failed',result.baseline);}}
  result.deepBehavioral=buildDeepBehaviorScanSurface(result);
  await fs.writeFile(path.join(output,'deep-behavior.json'),JSON.stringify(result.deepBehavioral,null,2));
  await evidence.append('deep.behavior.timeline',result.deepBehavioral.summary);
  result.sentinel=buildApplicationSentinel({result,stateModel,previousStateModel:baselineJson?.stateModel||null});
  if(memoryFile){ try { result.memory=await updateBehaviorMemory(memoryFile,{result,stateModel,sentinel:result.sentinel}); } catch(e) { result.memory={enabled:false,error:safeError(e),file:memoryFile}; } }
  if (result.memory?.timeline) {
    await fs.writeFile(path.join(output,'regression-timeline.json'),JSON.stringify(result.memory.timeline,null,2));
  }
  await fs.writeFile(path.join(output,'persona-collisions.json'),JSON.stringify(personaCollisions,null,2));
  await evidence.append('persona.collision-candidates',personaCollisions.summary);
  await fs.writeFile(path.join(output,'behavior.json'),JSON.stringify({schema:'witness-behavior.v2',runId,contracts:observations,graph:result.graph,coverage,stateModel,stateDiff,personaCollisions,memory:result.memory||null},null,2));
  await fs.writeFile(path.join(output,'state-model.json'),JSON.stringify(stateModel,null,2));
  await fs.writeFile(path.join(output,'persona-simulation.json'),JSON.stringify(result.sentinel.simulation,null,2));
    await fs.writeFile(path.join(output,'contracts-applied.json'),JSON.stringify({schema:'witness-contracts-applied.v1',contracts:activeContracts},null,2));
    await fs.writeFile(path.join(output,'business-truth-applied.json'),JSON.stringify({schema:'witness-business-truth.v1',checks:activeBusinessTruth},null,2));
  await fs.writeFile(path.join(output,'change-impact.json'),JSON.stringify(result.sentinel.risk,null,2));
  await fs.writeFile(path.join(output,'sentinel.json'),JSON.stringify(result.sentinel,null,2));
  await fs.writeFile(path.join(output,'coverage.json'),JSON.stringify(coverage,null,2));
  await fs.writeFile(path.join(output,'policy.json'),JSON.stringify(defaultSafetyPolicy(),null,2));
  await fs.writeFile(path.join(output,'results.sarif'),JSON.stringify(buildSarif(result),null,2));
  await evidence.append('state.modelled',stateModel.summary);
  await evidence.append('sentinel.evaluated',{status:result.sentinel.gate.status,riskBand:result.sentinel.risk.riskBand,stateCount:stateModel.summary.states,divergentActions:stateModel.summary.divergentActions});
  await evidence.append('run.completed',{summary:result.summary,findingCount:uniqueFindings.length,baseline:result.baseline?.summary||null,gate:result.sentinel.gate.status});
  await evidence.finalize({status:'complete',summary:result.summary});
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
  return result;
}