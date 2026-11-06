import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createObservationSequenceAllocator, sortObservedTransitionsBySequence } from './observation-metadata.js';
import { createEvidenceStore } from './evidence.js';
import { buildBehaviorGraph } from './graph.js';
import { detectPageIssues } from './detectors.js';
import { choosePersonas, fitAutoPersonasToPlan, prioritizeActions } from './planner.js';
import { inspectRepository, getChangedFiles } from './repository.js';
import { redactUrlsDeep } from './url-redaction.js';
import { getOperationDecision, installWriteGuard, parseDeclaredReads, parseWriteAllowlist } from './write-guard.js';
import { authorizeBackendRead, parseReadOnlyBackends } from './operation-safety.js';
import { InterventionLedger, isInterventionSignal, adjudicateTransition } from './interventions.js';
import { buildCapabilityProfile } from './capabilities.js';
import { classifyFinding, classifyObservation, summarizeOutcomes } from './outcomes.js';
import { classifyUiChange } from './ui-claims.js';
import { createRequestTracker, waitForReadiness, MAX_READINESS_TIMEOUT_MS } from './readiness.js';
import { adapterFor } from './operation-safety.js';
import { collectActionInventory, selectSafeActions, snapshotPage } from './exploration.js';
import { detectContradictions, mergeOverlappingFindings } from './contradictions.js';
import { detectBehaviorInvariants } from './invariants.js';
import { contractObservation } from './behavior.js';
import { findingDedupeKey, normalizeReproduction, saveScreenshot, writeReplayScript } from './reproduction.js';
import { compareToBaseline } from './baseline.js';
import { exploreJourneys } from './journey.js';
import { buildCoverage } from './coverage.js';
import { buildSarif } from './sarif.js';
import { defaultSafetyPolicy } from './policy.js';
import { assertScanTarget } from './target-guard.js';
import { discoverWebRoutes } from './discovery.js';
import { buildStateModel, compareStateModels } from './state-model.js';
import { buildApplicationSentinel } from './sentinel.js';
import { updateBehaviorMemory } from './memory.js';
import { defaultContracts, evaluateContracts } from './contracts.js';
import { businessTruthScopeWarnings, claimExpectations, loadBusinessTruthContractsObject, runBusinessTruthChecks } from './business-truth.js';
import { ensurePlaywrightChromium } from './browser-setup.js';
import { analyzePersonaCollisions } from './persona-collision.js';
import { authorizeFeatures, requiredFeaturesForScan, assertCommercialPolicy } from './entitlements.js';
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
  try {
    const { NativeChromiumRuntime, systemChromiumAvailable } = await import('./browser-native.js');
    if ((await systemChromiumAvailable()).available) return { chromium: { launch: async ({headless=true}={}) => new NativeChromiumRuntime({headless}).launch() }, __witnessNativeCdp: true };
  } catch {}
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

export async function runInitialBusinessTruthChecks({page,browserSnapshot,persona,checks=[],readOnlyBackends=[],onObserve=()=>{},readiness=null}={}){
  const initialChecks=(Array.isArray(checks)?checks:[]).filter(check=>!check?.when?.actionTextPattern);
  if(initialChecks.length===0) return {observations:[],findings:[]};
  return runBusinessTruthChecks({
    page,
    browserSnapshot,
    after:browserSnapshot,
    action:null,
    persona,
    checks:initialChecks,
    readOnlyBackends,
    onObserve,
    readiness
  });
}

// URLs named by the objects a console message logged (an HTTP client's error: url, config.url, request.url),
// resolved against the page. Empty when the runtime gives no arguments or they cannot be read in time.
async function consoleUrls(message,base){
  const args=typeof message?.args==='function'?message.args():[];
  if(!args.length) return [];
  const read=Promise.all(args.slice(0,4).map(a=>a.evaluate(v=>{ if(!v||typeof v!=='object') return []; return [v.url,v.config?.url,v.request?.url].filter(u=>typeof u==='string'&&u); }).catch(()=>[])));
  let timer; const timeout=new Promise(resolve=>{ timer=setTimeout(()=>resolve([]),1000); timer.unref?.(); });
  const found=(await Promise.race([read,timeout])).flat(); clearTimeout(timer);
  return found.map(u=>{ try{ return new URL(u,base).href; }catch{ return null; } }).filter(Boolean);
}

// Same rule as the release gate: only confirmed or reproduced findings are confirmed; the rest are for review.
const isConfirmedFinding=f=>['confirmed','reproduced'].includes(String(f?.confidence||'').toLowerCase());

export async function scanApplication({
  url, output, repo=null, maxPages=30, focus=null, headed=false, mode='full', personas=['guest'],
  allowSafeActions=false, maxActionsPerPage=6, changeBase='HEAD~1', personaProfiles={}, baseline=null, authorization=null, allowPrivate=false, discoveryOnly=false, memoryFile=null, contracts=null, businessTruth=null,
  workflowConfig=null,
  evidenceSigningKeyFile=null, evidenceSigningKeyId=null,
  licenseFile=null, licensePublicKeyFile=null, licenseRepoUrl=null,
  writeAllowlist=null,
  explorationScope='all',
  readinessTimeoutMs=6000,
  getPolicy='observe',
  // A replay opens one known page: no robots.txt or sitemap requests.
  discoverRoutes=true,
  replayOf=null
}){
  if(!['observe','declared-only'].includes(getPolicy)) throw new Error('getPolicy must be "observe" or "declared-only".');
  if(!isHttp(url)) throw new Error('WITNESS supports http/https start URLs only.');
  if(!Number.isFinite(Number(readinessTimeoutMs))||Number(readinessTimeoutMs)<0||Number(readinessTimeoutMs)>MAX_READINESS_TIMEOUT_MS) throw new Error('readinessTimeoutMs must be between 0 and '+MAX_READINESS_TIMEOUT_MS+'.');
  const writeAllowlistEntries=Array.isArray(writeAllowlist)?parseWriteAllowlist({schema:'witness-write-allowlist.v1',entries:writeAllowlist}):parseWriteAllowlist(writeAllowlist);
  const readOnlyBackends=writeAllowlist&&!Array.isArray(writeAllowlist)?parseReadOnlyBackends(writeAllowlist):[];
  const declaredReads=writeAllowlist&&!Array.isArray(writeAllowlist)?parseDeclaredReads(writeAllowlist):[];
  // Everything WITNESS itself blocks, re-issues or causes, so it is never read as the target's behaviour.
  const ledger=new InterventionLedger();
  const unresolved=[];
  // Success claims no independent observation confirmed or contradicted (a request is not proof of an outcome).
  const unverifiedClaims=[];
  // A GET counts as a declared read when WITNESS itself is making a business-truth read of it, or a declared backend authorizes it.
  const isDeclaredRead=(method,u)=>ledger.forRequest(method,u).some(i=>i.kind==='observation')||Boolean(authorizeBackendRead({method,url:u},readOnlyBackends)?.authorized);
  // Enforce-mode network write guard: summary recorded in the result and evidence.
  const writeGuard={mode:'enforce',getPolicy,blockedGets:0,unverifiedReads:0,declaredReads:declaredReads.map(d=>({path:d.path,reason:d.reason})),installed:false,allowedOrigin:new URL(url).origin,allowlist:writeAllowlistEntries.map(e=>({method:e.method,path:e.path,graphql:e.graphql,reason:e.reason})),protection:'partial',coverage:null,blockedWrites:0,blockedSockets:0,blockedRealtime:0,refusedRealms:0,allowedReadPosts:0,readOnlyRewrites:0,readOnlyRefused:0,readOnlyBackends:readOnlyBackends.map(b=>({adapter:b.adapter,origin:b.origin,functions:b.functions,tables:b.tables,reason:b.reason})),samples:[]};
  await fs.mkdir(output,{recursive:true});
  const runId=crypto.randomUUID();
  let repository=null, changedFiles=[];
  if(repo){
    repository=await inspectRepository(repo);
    if(mode==='change') changedFiles=await getChangedFiles(repo,changeBase);
  }
  let personaMatrix=choosePersonas({requested:personas,repository});
  const activeContracts = Array.isArray(contracts) ? contracts : defaultContracts({repository});
  const activeBusinessTruth = Array.isArray(businessTruth) ? loadBusinessTruthContractsObject({schema:'witness-business-truth.v1',checks:businessTruth}) : (businessTruth?.checks ? loadBusinessTruthContractsObject(businessTruth) : []);
  const businessTruthWarnings = businessTruthScopeWarnings(activeBusinessTruth);
  for (const warning of businessTruthWarnings) process.stderr.write(`WITNESS warning: ${warning.message}\n`);
  const coreLicense = await authorizeFeatures({
    features: ['full-scan'],
    licenseFile,
    publicKeyFile: licensePublicKeyFile,
    repoPath: repo || process.cwd(),
    repoUrl: licenseRepoUrl
  });
  // `auto` runs one persona on a plan without collision analysis instead of refusing the scan.
  const personaFit = fitAutoPersonasToPlan({requested: personas, personas: personaMatrix, features: coreLicense.features});
  if (personaFit.reduction) {
    personaMatrix = personaFit.personas;
    process.stderr.write(`WITNESS notice: --personas auto proposed ${personaFit.reduction.proposed.join(', ')}; this plan runs one persona without multi-persona collision analysis, so only "${personaFit.reduction.selected[0]}" runs. Name a persona with --personas to choose another.\n`);
  }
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
  // A saved session is a paid-plan capability; refused here, before the target is contacted.
  if (personaMatrix.some(p => Boolean(personaProfiles?.[p.id]))) assertCommercialPolicy(license, {operation: 'signed-in-persona'});
  const targetAuthorization=await assertScanTarget({url,authorization,repo,mode,allowPrivate,discoveryOnly:false});
  let webDiscovery={schema:'witness-web-discovery.v1',origin:new URL(url).origin,robotsFound:false,sitemapsChecked:[],routes:[]};
  if(!discoverRoutes) webDiscovery={...webDiscovery,skipped:'not-requested'};
  else try{webDiscovery=await discoverWebRoutes(url,{maxRoutes:250,allowPrivate:Boolean(allowPrivate || authorization?.authorizationType==='local-repository')});}catch(e){webDiscovery={...webDiscovery,error:safeError(e)};}
  const evidencePublisherSigner = evidenceSigningKeyFile || evidenceSigningKeyId
    ? await loadEvidencePublisherSigner({filePath:evidenceSigningKeyFile,kid:evidenceSigningKeyId})
    : null;
  const evidence=await createEvidenceStore(output,{runId,startUrl:url,focus,maxPages,mode,personas:personaMatrix.map(p=>p.id),allowSafeActions,maxActionsPerPage,authorization:targetAuthorization},{publisherSigner:evidencePublisherSigner});
  await evidence.append('license.verified',{plan:license.plan,features:license.features,expiresAt:license.expiresAt,kid:license.kid,trust:license.trust||null,unlicensedDev:license.unlicensedDev===true,requiredFeatures:requiredCommercialFeatures});

  if(repository){
    await fs.writeFile(path.join(output,'repository.json'),JSON.stringify(redactUrlsDeep(repository),null,2));
    await evidence.append('repository.inspected',{root:repository.root,scannedFiles:repository.scannedFiles,candidateRoutes:repository.routes.length,apiSurfaces:repository.api.length,roles:repository.roles,states:repository.states,git:repository.git});
    if(mode==='change'){
      await fs.writeFile(path.join(output,'changed-files.json'),JSON.stringify(redactUrlsDeep({base:changeBase,files:changedFiles}),null,2));
      await evidence.append('repository.change-scan',{base:changeBase,files:changedFiles});
    }
  }
  await evidence.append('personas.selected',personaMatrix.map(p=>({id:p.id,label:p.label,locale:p.locale,viewport:p.viewport,profile:personaProfiles?.[p.id] ? 'provided' : 'not-provided'})));
  if(personaFit.reduction) await evidence.append('personas.reduced',personaFit.reduction);
  await fs.writeFile(path.join(output,'web-discovery.json'),JSON.stringify(redactUrlsDeep(webDiscovery),null,2));
  await evidence.append('web.discovery',webDiscovery);

  const playwright=await loadPlaywright();
  const browserRuntime = playwright?.__witnessNativeCdp ? 'native-cdp' : (playwright ? 'playwright' : 'unavailable');
  const browserSandbox = (await import('./browser-native.js')).chromiumSandboxEnabled();
  const capabilities=buildCapabilityProfile({businessTruth:activeBusinessTruth,readOnlyBackends,writeAllowlist:writeAllowlistEntries,getPolicy,declaredReads:declaredReads.length,contracts:activeContracts.length,workflowConfig,allowSafeActions,explorationScope,repository:Boolean(repository),browserRuntime});
  await evidence.append('capabilities.profiled',{strategy:capabilities.strategy,checks:capabilities.checks.map(c=>({checkId:c.checkId,status:c.status,reason:c.reason}))});
  // The checks and safe-mode policy in the hash chain, so a replay reads them from verified evidence
  // (the *-applied.json files are not covered by the chain; result.json is bound to the signed manifest by its digest).
  if(replayOf) await evidence.append('replay.of',replayOf);
  await evidence.append('scan.configured',{schema:'witness-scan-configuration.v1',startUrl:url,maxPages,personas:personaMatrix.map(p=>p.id),allowSafeActions,getPolicy,readinessTimeoutMs:Number(readinessTimeoutMs),
    // Personas that ran with a saved session (names only, never the file): a replay of their findings needs one too.
    profiledPersonas:personaMatrix.filter(p=>Boolean(personaProfiles?.[p.id])).map(p=>p.id),
    writePolicy:{schema:'witness-write-allowlist.v1',entries:writeAllowlistEntries,readOnlyBackends,declaredReads},businessTruth:activeBusinessTruth});
  if(!playwright){
    const coverage=buildCoverage({repository,pages:[],personas:personaMatrix,mode,focus,changedFiles,startUrl:url});
    const stateModel=buildStateModel({pages:[],repository,changedFiles});
    const result={schema:'witness-scan.v5',runId,browserRuntime,browserSandbox,mode:'static-only-blocked',focus,personas:personaMatrix.map(p=>p.id),authorization:targetAuthorization,writeGuard,capabilities,investigation:{schema:'witness-investigation.v1',interventions:ledger.summary(),coverageLimitations:ledger.coverageLimitations(),unresolved,unverifiedClaims,unverifiedReads:ledger.unverifiedReads(),outcomes:summarizeOutcomes({unverifiedClaims})},license:{plan:license.plan,features:license.features,expiresAt:license.expiresAt,kid:license.kid,trust:license.trust||null,unlicensedDev:license.unlicensedDev===true,requiredFeatures:requiredCommercialFeatures},businessTruth:[],businessTruthWarnings,summary:{pagesVisited:0,routesDiscovered:repository?.routes.length||0,personasExecuted:0,statesObserved:0,actionsInventoried:0,safeActionsExecuted:0,businessTruthChecks:0,businessTruthContradictions:0,confirmedFindings:0,high:0,medium:0,low:0,blocked:['PLAYWRIGHT_NOT_INSTALLED']},repository,changedFiles,pages:[],findings:[],contracts:[],graph:{nodes:[],edges:[]},stateModel,stateDiff:null,coverage,policy:defaultSafetyPolicy()};
    result.sentinel=buildApplicationSentinel({result,stateModel,previousStateModel:null});
    result.deepBehavioral=buildDeepBehaviorScanSurface(result);
    await fs.writeFile(path.join(output,'deep-behavior.json'),JSON.stringify(redactUrlsDeep(result.deepBehavioral),null,2));
    await evidence.append('deep.behavior.timeline',result.deepBehavioral.summary);
    await evidence.append('run.blocked',result); await evidence.append('sentinel.evaluated',{status:result.sentinel.gate.status,riskBand:result.sentinel.risk.riskBand});
    if(memoryFile){ try { result.memory=await updateBehaviorMemory(memoryFile,redactUrlsDeep({result,stateModel,sentinel:result.sentinel})); } catch(e) { result.memory={enabled:false,error:safeError(e),file:memoryFile}; } }
    // result.json is written before the manifest is finalized, so the signed manifest carries its digest.
    const resultJson=JSON.stringify(redactUrlsDeep(result),null,2);
    await fs.writeFile(path.join(output,'result.json'),resultJson);
    await evidence.finalize({status:'blocked',summary:result.summary,resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});
    await fs.writeFile(path.join(output,'behavior.json'),JSON.stringify(redactUrlsDeep({schema:'witness-behavior.v2',runId,contracts:[],graph:result.graph,coverage,stateModel,stateDiff:null}),null,2));
    await fs.writeFile(path.join(output,'state-model.json'),JSON.stringify(redactUrlsDeep(stateModel),null,2));
    await fs.writeFile(path.join(output,'persona-simulation.json'),JSON.stringify(redactUrlsDeep(result.sentinel.simulation),null,2));
    await fs.writeFile(path.join(output,'contracts-applied.json'),JSON.stringify(redactUrlsDeep({schema:'witness-contracts-applied.v1',contracts:activeContracts}),null,2));
    await fs.writeFile(path.join(output,'business-truth-applied.json'),JSON.stringify(redactUrlsDeep({schema:'witness-business-truth.v1',checks:activeBusinessTruth}),null,2));
    await fs.writeFile(path.join(output,'change-impact.json'),JSON.stringify(redactUrlsDeep(result.sentinel.risk),null,2));
    await fs.writeFile(path.join(output,'sentinel.json'),JSON.stringify(redactUrlsDeep(result.sentinel),null,2));
    await fs.writeFile(path.join(output,'coverage.json'),JSON.stringify(redactUrlsDeep(coverage),null,2));
    await fs.writeFile(path.join(output,'policy.json'),JSON.stringify(redactUrlsDeep(defaultSafetyPolicy()),null,2));
    await fs.writeFile(path.join(output,'results.sarif'),JSON.stringify(redactUrlsDeep(buildSarif(result)),null,2));
    return redactUrlsDeep(result);
  }

  const pages=[], findings=[], observations=[];
  const blocked=[];
  const nextObservedSequence = createObservationSequenceAllocator();
  const seededRoutes=buildSeededRoutes({url,repository,changedFiles,mode,focus,discoveredRoutes:webDiscovery.routes}).slice(0,maxPages*3);
  await evidence.append('discovery.seeded',{count:seededRoutes.length,urls:seededRoutes.slice(0,100)});
  if(workflowConfig){
    await evidence.append('workflow.execution-configured',{schema:'witness-critical-workflows.v1',workflowCount:Array.isArray(workflowConfig)?workflowConfig.length:(workflowConfig.workflows||[]).length});
  }

  for(const persona of personaMatrix){
    await evidence.append('persona.started',{id:persona.id,label:persona.label,locale:persona.locale,viewport:persona.viewport,profileProvided:Boolean(personaProfiles?.[persona.id])});
    const browser=await playwright.chromium.launch({headless:!headed,chromiumSandbox:browserSandbox});
    const contextOptions={viewport:persona.viewport,locale:persona.locale,extraHTTPHeaders:{'Accept-Language':persona.locale},serviceWorkers:'block'};
    const storageState=personaProfiles?.[persona.id];
    if(storageState){
      try{await fs.access(path.resolve(storageState)); contextOptions.storageState=path.resolve(storageState);}catch{blocked.push(`MISSING_PROFILE:${persona.id}`); await evidence.append('persona.profile-missing',{id:persona.id,path:storageState});}
    } else if(!['guest','mobile','rtl','desktop'].includes(persona.id)) {
      await evidence.append('persona.auth-not-provided',{id:persona.id,message:'No authentication profile was supplied; WITNESS will not fabricate one.'});
    }
    const context=await browser.newContext(contextOptions);
    const blockedWriteKeys=new Set();
    const personaBlocked=[];
    let guard;
    try{
      guard=await installWriteGuard(context,{allowedOrigin:writeGuard.allowedOrigin,allowlist:writeAllowlistEntries,readOnlyBackends,getPolicy,declaredReads,isDeclaredRead,startUrl:url,
        onUnverifiedRead:(r)=>{ writeGuard.unverifiedReads+=1; ledger.record({kind:'unverified-read',channel:'http',method:r.method,url:r.url,reason:'unverified-read',persona:persona.id}); },
        onIntervention:(r)=>{
          const refused=r.reason==='read-only-execution-refused';
          if(refused) writeGuard.readOnlyRefused+=1; else writeGuard.readOnlyRewrites+=1;
          ledger.record({kind:refused?'refused':'rewritten',channel:'http',method:r.method,url:r.url,reason:r.reason,persona:persona.id,functionName:r.functionName,status:r.status});
        },
        onBlocked:(r)=>{
          ledger.record({kind:'blocked',channel:r.channel||'http',method:r.method,url:r.url,reason:r.reason,persona:persona.id,functionName:r.functionName||null});
          if(r.channel==='websocket') writeGuard.blockedSockets+=1;
          else if(r.channel==='realtime') writeGuard.blockedRealtime+=1;
          else if(r.channel==='realm') writeGuard.refusedRealms+=1;
          else if(['get-suspected-state-change','read-not-declared'].includes(r.reason)){ writeGuard.blockedGets+=1; blockedWriteKeys.add(r.method+'|'+r.url); }
          else { writeGuard.blockedWrites+=1; blockedWriteKeys.add(r.method+'|'+r.url); }
          const item={persona:persona.id,channel:r.channel||'http',method:r.method,url:r.url,resourceType:r.resourceType,reason:r.reason,...(r.redirectTo?{redirectTo:r.redirectTo}:{})};
          personaBlocked.push(item);if(writeGuard.samples.length<20)writeGuard.samples.push(item);
        },
        onAllowed:()=>{writeGuard.allowedReadPosts+=1;}});
      writeGuard.installed=true;
      if(!writeGuard.coverage){ writeGuard.coverage=guard.coverage; await evidence.append('network.write-guard',{mode:writeGuard.mode,protection:writeGuard.protection,allowedOrigin:writeGuard.allowedOrigin,allowlist:writeGuard.allowlist,coverage:guard.coverage}); }
    }catch(e){await browser.close();throw e;}
    const queue=[...seededRoutes];
    const seen=new Set();
    const notNavigated=new Set();
    const routeBudget=mode==='focus'&&focus?Math.max(6,Math.ceil(maxPages/2)):maxPages;

    while(queue.length && seen.size<routeBudget){
      const current=queue.shift();
      if(!current || seen.has(current) || notNavigated.has(current)) continue;
      if(mode==='focus' && focus && !focusMatch(current,focus) && current!==url) continue;
      // A queued link that names a state-changing action (/logout) is not opened: GET is not proof of a read.
      const navDecision=getOperationDecision({method:'GET',url:current,resourceType:'document'},{getPolicy,declaredReads,isDeclaredRead,allowedOrigin:writeGuard.allowedOrigin,startUrl:url});
      if(!navDecision.allowed){ notNavigated.add(current); writeGuard.blockedGets+=1; ledger.record({kind:'blocked',channel:'http',method:'GET',url:current,reason:navDecision.reason,persona:persona.id}); await evidence.append('page.not-navigated',{url:current,persona:persona.id,reason:navDecision.reason,action:navDecision.action||null}); continue; }
      seen.add(current);
      const page=await context.newPage();
      await guard.preparePage(page);
      // In-flight document, XHR and fetch requests, for readiness (attached before navigating).
      const tracker=createRequestTracker(page);
      const pageErrors=[], consoleErrors=[], failedRequests=[], actionNetwork=[];
      const networkSeen=new Set();
      const addNetwork=(item,target=failedRequests)=>{const key=[item.method||'',item.url||'',item.status||'',item.error||''].join('|'); if(networkSeen.has(key))return; networkSeen.add(key); target.push(item);};
      // An error the guard caused in the page (a refused worker or socket) is WITNESS's, not the application's.
      let interventionPageErrors=0;
      const recordBackendIdentity=(response)=>{ try{ const origin=new URL(response.url()).origin; const entry=capabilities.sources.readOnlyBackends.adapters.find(a=>a.origin===origin); if(!entry||entry.identityEvidence) return; const backend=readOnlyBackends.find(b=>b.origin===origin); const seen=adapterFor(backend)?.identityFromResponse?.(response.headers?.()||{}); if(seen) entry.identityEvidence={...seen,level:'self-reported'}; }catch{} };
      // Business-truth reads are WITNESS's own requests: recorded so they are never read as the target's traffic.
      const observeRead=({method,url})=>ledger.record({kind:'observation',channel:'http',method,url,reason:'business-truth-read',persona:persona.id});
      page.on('pageerror',e=>{const message=safeError(e); if(isInterventionSignal(message)){interventionPageErrors+=1; return;} pageErrors.push(message);});
      // A request the write guard aborted makes Chromium log net::ERR_BLOCKED_BY_CLIENT. That is WITNESS's own
      // doing, not an application error, so it is counted on the page record instead of becoming CONSOLE-001.
      let guardBlockedConsoleErrors=0;
      // An application that re-logs a request the guard aborted (console.error('ERROR', httpError)) names the
      // request only in the logged object. When that URL is one WITNESS blocked, the message is counted the same way.
      const pendingConsole=[];
      page.on('console',m=>{if(m.type()!=='error') return; const text=String(m.text()); if(isInterventionSignal(text)){guardBlockedConsoleErrors+=1; return;} pendingConsole.push({text:text.slice(0,1200),urls:consoleUrls(m,page.url())});});
      const settleConsole=async()=>{ while(pendingConsole.length){ const item=pendingConsole.shift(); const urls=await item.urls; if(urls.some(u=>ledger.blockedUrl(u))) guardBlockedConsoleErrors+=1; else consoleErrors.push(item.text); } };
      // Sec-Fetch-Site, where the runtime exposes request headers, tells relatedFailedRequests whether a read is first-party.
      const withFetchSite=(req,item)=>{ try{ Promise.resolve(req.allHeaders?.()).then(h=>{ if(h?.['sec-fetch-site']) item.fetchSite=h['sec-fetch-site']; }).catch(()=>{}); }catch{} return item; };
      page.on('request',req=>{if(['xhr','fetch','document'].includes(req.resourceType())) actionNetwork.push({url:req.url(),status:null,error:null,method:req.method(),resourceType:req.resourceType()});});
      page.on('requestfailed',req=>blockedWriteKeys.has(req.method()+'|'+req.url())||ledger.explains(req.method(),req.url())||addNetwork(withFetchSite(req,{url:req.url(),status:null,error:req.failure()?.errorText||'requestfailed',method:req.method(),resourceType:req.resourceType()})));
      page.on('response',response=>{
        const req=response.request();
        recordBackendIdentity(response);
        if(['xhr','fetch','document'].includes(req.resourceType())){
          const item=withFetchSite(req,{url:response.url(),status:response.status(),error:null,method:req.method(),resourceType:req.resourceType()});
          // A 405 from a declared read-only backend refusing a write is the guard's doing, not a failed request.
          if(response.status()>=400 && !ledger.explains(req.method(),req.url())) addNetwork(item,failedRequests);
          actionNetwork.push(item);
        }
      });

      const record={url:current,title:'',browserRuntime,viewport:persona.viewport,persona:persona.id,locale:persona.locale,links:[],forms:[],buttons:[],actions:[],transitions:[],initialBusinessTruth:[],documentOverflow:{},state:'neutral',pageErrors,consoleErrors,failedRequests,artifacts:[],auth:{}};
      try{
        await page.goto(current,{waitUntil:'domcontentloaded',timeout:45000});
        // Bounded readiness instead of a fixed sleep: until the applicable checks' claims show or the page settles.
        const readiness=await waitForReadiness(page,{tracker,timeoutMs:Number(readinessTimeoutMs),expectations:claimExpectations(activeBusinessTruth.filter(c=>!c?.when?.actionTextPattern),{url:page.url(),persona:persona.id})});
        await evidence.append('page.readiness',{url:page.url(),persona:persona.id,...readiness});
        const initial=await snapshotPage(page);
        record.readiness=readiness;
        record.url=initial.url; record.title=initial.title; record.text=initial.text; record.textHash=initial.textHash; record.state=initial.state; record.viewport=initial.viewport; record.documentOverflow=initial.documentOverflow; record.documentLanguage=initial.documentLanguage; record.documentDirection=initial.documentDirection;
        record.links=await page.locator('a[href]').evaluateAll(nodes=>nodes.map(n=>({text:(n.textContent||'').trim().replace(/\s+/g,' ').slice(0,120),href:n.getAttribute('href')||''})).filter(x=>x.href));
        record.forms=await page.locator('form').evaluateAll(forms=>forms.map((form,index)=>{const inputs=[...form.querySelectorAll('input,textarea,select')];const accessibleLabels=inputs.filter(el=>el.labels?.length||el.getAttribute('aria-label')||el.getAttribute('aria-labelledby')).length;return {index,action:form.getAttribute('action')||'',method:(form.getAttribute('method')||'get').toLowerCase(),inputs:inputs.length,accessibleLabels};}));
        record.buttons=await page.locator('button,[role="button"]').evaluateAll(nodes=>nodes.map((b,index)=>({index,label:(b.getAttribute('aria-label')||b.innerText||'').trim().slice(0,160)})));
        record.actions=await collectActionInventory(page);
        record.auth={required:initial.state==='auth-required',forbidden:initial.state==='forbidden',profileProvided:Boolean(contextOptions.storageState)};
        for(const link of record.links){const next=absUrl(current,link.href);if(next&&sameOrigin(url,next)&&!seen.has(next)&&focusMatch(next,focus))queue.push(next);}
        await settleConsole();
        const pageFindings=detectPageIssues({...record,text:initial.text});
        const pageContractFindings=evaluateContracts({contracts:activeContracts,page:{...record,text:initial.text,state:initial.state,url:initial.url,documentLanguage:initial.documentLanguage,documentDirection:initial.documentDirection},network:failedRequests});
        const initialFindings=[...pageFindings,...pageContractFindings];
        findings.push(...initialFindings);
        await evidence.append('page.scanned',{page:{...record,snapshot:initial},findings:initialFindings,contractsApplied:activeContracts.map(c=>c.id)});
        // A redirect off the authorized origin must not receive business-truth reads (which can
        // carry env-sourced headers) or safe-action clicks.
        const onAuthorizedOrigin=sameOrigin(url,initial.url);
        if(!onAuthorizedOrigin) await evidence.append('page.off-origin-skipped',{from:current,landedOrigin:(()=>{try{return new URL(initial.url).origin;}catch{return null;}})(),persona:persona.id});
        if(activeBusinessTruth.length&&onAuthorizedOrigin){
          const initialBusinessTruth=await runInitialBusinessTruthChecks({page,browserSnapshot:initial,persona:persona.id,checks:activeBusinessTruth,readOnlyBackends,onObserve:observeRead,readiness});
          record.initialBusinessTruth=initialBusinessTruth.observations;
          for(const observation of initialBusinessTruth.observations){
            await evidence.append('business-truth.initial-observed',observation);
          }
          for(const finding of initialBusinessTruth.findings){
            const f={...finding,page:initial.url,persona:persona.id};
            f.outcome=f.outcome||classifyFinding(f,{observation:initialBusinessTruth.observations.find(o=>o.checkId===f.evidence?.checkId)||null});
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

        if(allowSafeActions&&onAuthorizedOrigin){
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
            explorationScope,
            nextObservedSequence,
            onStep: async ({transition,before,after,action,status,actionUrl}) => {
              const visibleNetwork=ledger.annotate(uniqueBy(actionNetwork,v=>[v.method||'',v.url||'',v.status||'',v.error||''].join('|')).slice(0,40));
              const contradictions=detectContradictions({before,after,network:visibleNetwork});
              const invariants=detectBehaviorInvariants({page:actionUrl,before,after,action,network:visibleNetwork});
              const contractFindings=evaluateContracts({contracts:activeContracts,page:{...record,url:actionUrl,text:after.text,state:after.state,persona:persona.id,locale:persona.locale,documentLanguage:after.documentLanguage,documentDirection:after.documentDirection},after,before,network:visibleNetwork});
              const allBehaviorFindings=mergeOverlappingFindings(contradictions,invariants,contractFindings);
              let businessTruth={observations:[],findings:[]};
              if(activeBusinessTruth.length){
                // A claim that appears after the action settles (asynchronous UI) is waited for, within the same bound.
                const expectations=claimExpectations(activeBusinessTruth,{url:after?.url||actionUrl,persona:persona.id,action});
                let btAfter=after; let stepReadiness=null;
                if(expectations.length){ stepReadiness=await waitForReadiness(page,{tracker,timeoutMs:Number(readinessTimeoutMs),expectations}); if(stepReadiness.elapsedMs>0) btAfter=await snapshotPage(page); }
                businessTruth=await runBusinessTruthChecks({page,browserSnapshot:btAfter,after:btAfter,action,persona:persona.id,checks:activeBusinessTruth,readOnlyBackends,onObserve:observeRead,readiness:stepReadiness});
                for(const observation of businessTruth.observations){ await evidence.append('business-truth.observed',observation); }
                // Saved once, with the other transition findings below (screenshot, replay, evidence entry).
                allBehaviorFindings.push(...businessTruth.findings);
              }
              // Findings whose outcome WITNESS prevented are inconclusive, not confirmed; a claim nobody can check is recorded as unresolved.
              const adjudicated=adjudicateTransition({findings:allBehaviorFindings,network:visibleNetwork,before,after,action,persona:persona.id,page:actionUrl});
              allBehaviorFindings.splice(0,allBehaviorFindings.length,...adjudicated.findings);
              for(const f of allBehaviorFindings){
                const btObservation=f.evidence?.checkId?businessTruth.observations.find(o=>o.checkId===f.evidence.checkId):null;
                f.outcome=f.confidence==='confirmed'&&f.outcome?f.outcome:classifyFinding(f,{observation:btObservation});
                // A contradiction WITNESS itself caused is not evidence: the observation is re-labelled, not erased.
                if(btObservation&&f.confidence==='inconclusive'&&btObservation.verdict==='CONTRADICTION'){btObservation.outcome={...f.outcome,observedVerdict:btObservation.verdict}; await evidence.append('business-truth.adjudicated',{checkId:btObservation.checkId,outcome:btObservation.outcome});}
              }
              const claim=classifyUiChange(before?.text,after?.text);
              const decided=businessTruth.observations.some(o=>['CONTRADICTION','CONSISTENT'].includes(o.verdict)&&o.outcome?.class!=='inconclusive');
              const covered=allBehaviorFindings.some(f=>/^(TRUTH|CONTRADICTION|BUSINESS-TRUTH|BEHAVIOR|CONTRACT)-/.test(String(f.code||'')));
              if(claim.kind==='success'&&!decided&&!covered&&!adjudicated.unresolved){
                const item={kind:'claim-not-verified',persona:persona.id,page:actionUrl,action:{text:action.text||action.aria||null,selector:action.selector||null},uiClaim:{kind:claim.kind,scope:claim.scope,cues:claim.cues.slice(0,4)},
                  reason:capabilities.strategy==='ui-and-network-only'?'no-state-observation':businessTruth.observations.length?'state-not-decisive':'no-check-for-claim',
                  explanation:'The page claimed success, but no independent observation of the application state confirmed or contradicted it.',
                  needs:'Add a business-truth check for this route that reads the state the claim is about.'};
                unverifiedClaims.push(item); await evidence.append('investigation.unverified-claim',item);
              }
              if(adjudicated.unresolved){unresolved.push(adjudicated.unresolved); await evidence.append('investigation.unresolved',adjudicated.unresolved);}
              const observation=contractObservation({before,after,network:visibleNetwork,action});
              observations.push({persona:persona.id,page:actionUrl,observation});
              if(!transition.observedAt || typeof transition.observedSequence !== 'number'){
                throw new Error(`Journey transition missing observation metadata: ${JSON.stringify({action:action.text,persona:persona.id,page:actionUrl})}`);
              }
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
        // A navigation the guard itself refused (for example a redirect to a state-changing URL) is not a target failure.
        if(isInterventionSignal(safeError(e))) await evidence.append('page.navigation-blocked',{page:current,persona:persona.id,error:safeError(e)});
        else {
          const f={code:'NAV-001',severity:'high',title:'Navigation failed',page:current,persona:persona.id,evidence:{error:safeError(e)},confidence:'confirmed',reproduction:{startUrl:current,persona:persona.id}};
          findings.push(f); await evidence.append('page.failed',{page:current,finding:f});
        }
      }
      await settleConsole();
      record.guardBlockedConsoleErrors=guardBlockedConsoleErrors;
      record.interventionPageErrors=interventionPageErrors;
      pages.push(record); await page.close();
    }
    for (const pageRecord of pages) {
      if (pageRecord.transitions.length > 0) {
        pageRecord.transitions = sortObservedTransitionsBySequence(pageRecord.transitions);
      }
    }
    if(personaBlocked.length){
      const byChannel=(channel)=>personaBlocked.filter(item=>item.channel===channel).length;
      await evidence.append('network.writes-blocked',{persona:persona.id,count:personaBlocked.length,http:byChannel('http'),websocket:byChannel('websocket'),realm:byChannel('realm'),writes:personaBlocked.slice(0,50)});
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
  const uniqueFindings=uniqueBy(findings,findingDedupeKey);
  const routeNodes=uniqueNodes.filter(n=>n.kind==='route');
  const coverage=buildCoverage({repository,pages,personas:personaMatrix,mode,focus,changedFiles,startUrl:url});
  const stateModel=buildStateModel({pages,repository,changedFiles});
  const personaCollisions=analyzePersonaCollisions({pages,stateModel});
  const observedStateCount=stateModel.summary?.states || 0;
  let baselineJson=null, stateDiff=null;
  if(baseline){
    try { baselineJson=JSON.parse(await fs.readFile(baseline,'utf8')); stateDiff=compareStateModels(redactUrlsDeep(stateModel),baselineJson.stateModel); }
    catch {}
  }
  for(const f of uniqueFindings) if(!f.outcome) f.outcome=classifyFinding(f);
  const businessTruthObservations=pages.flatMap(p=>[...(p.initialBusinessTruth||[]),...(p.transitions||[]).flatMap(t=>t.businessTruth||[])]);
  const result={schema:'witness-scan.v5',runId,browserRuntime,browserSandbox,mode,focus,personas:personaMatrix.map(p=>p.id),repository,changedFiles,baseline:null,authorization:targetAuthorization,writeGuard,capabilities,investigation:{schema:'witness-investigation.v1',interventions:ledger.summary(),coverageLimitations:ledger.coverageLimitations(),unresolved,unverifiedClaims,unverifiedReads:ledger.unverifiedReads(),outcomes:summarizeOutcomes({unverifiedClaims})},license:{plan:license.plan,features:license.features,expiresAt:license.expiresAt,kid:license.kid,trust:license.trust||null,unlicensedDev:license.unlicensedDev===true,requiredFeatures:requiredCommercialFeatures},businessTruth:businessTruthObservations,businessTruthWarnings,personaCollisions,
    summary:{pagesVisited:pages.length,routesDiscovered:routeNodes.length,personasExecuted:personaMatrix.length,statesObserved:observedStateCount,actionsInventoried:pages.reduce((n,p)=>n+p.actions.length,0),safeActionsExecuted:pages.reduce((n,p)=>n+p.transitions.length,0),contractsObserved:observations.length,businessTruthChecks:pages.reduce((n,p)=>n+(p.initialBusinessTruth?.length||0)+p.transitions.reduce((m,t)=>m+(t.businessTruth?.length||0),0),0),businessTruthContradictions:uniqueFindings.filter(f=>f.code==='BUSINESS-TRUTH-001').length,confirmedFindings:uniqueFindings.filter(isConfirmedFinding).length,observedFindings:uniqueFindings.filter(f=>!isConfirmedFinding(f)).length,inconclusiveFindings:uniqueFindings.filter(f=>f.confidence==='inconclusive').length,unresolvedInvestigations:unresolved.length,high:uniqueFindings.filter(f=>f.severity==='high').length,medium:uniqueFindings.filter(f=>f.severity==='medium').length,low:uniqueFindings.filter(f=>f.severity==='low').length,blocked:[...blocked]},
    pages,findings:uniqueFindings,contracts:observations,graph:{nodes:uniqueNodes,edges:uniqueEdges},stateModel,stateDiff,meta:{seededRoutes:seededRoutes.length,...(personaFit.reduction?{personaSelection:personaFit.reduction}:{}),authProfilesProvided:personaMatrix.filter(p=>Boolean(personaProfiles?.[p.id])).length,workflowConfigApplied:Boolean(workflowConfig),safety:'destructive actions denied by policy',contractsApplied:activeContracts.map(c=>c.id)},coverage,policy:defaultSafetyPolicy()
  };
  if(baseline){try{result.baseline=await compareToBaseline(redactUrlsDeep(result),baseline);await fs.writeFile(path.join(output,'baseline-diff.json'),JSON.stringify(redactUrlsDeep(result.baseline),null,2));await evidence.append('baseline.compared',result.baseline);}catch(e){result.baseline={schema:'witness-baseline-diff.v1',error:safeError(e),path:baseline};await evidence.append('baseline.failed',result.baseline);}}
  for(const o of businessTruthObservations) if(!o.outcome) o.outcome=classifyObservation(o);
  result.investigation.outcomes=summarizeOutcomes({findings:uniqueFindings,observations:businessTruthObservations,unverifiedClaims});
  capabilities.blindSpots=[...new Set([...capabilities.blindSpots,...(writeGuard.coverage?.limitations||[]).map(String)])];
  result.deepBehavioral=buildDeepBehaviorScanSurface(result);
  await fs.writeFile(path.join(output,'deep-behavior.json'),JSON.stringify(redactUrlsDeep(result.deepBehavioral),null,2));
  await evidence.append('deep.behavior.timeline',result.deepBehavioral.summary);
  result.sentinel=buildApplicationSentinel({result,stateModel,previousStateModel:baselineJson?.stateModel||null});
  if(memoryFile){ try { result.memory=await updateBehaviorMemory(memoryFile,redactUrlsDeep({result,stateModel,sentinel:result.sentinel})); } catch(e) { result.memory={enabled:false,error:safeError(e),file:memoryFile}; } }
  if (result.memory?.timeline) {
    await fs.writeFile(path.join(output,'regression-timeline.json'),JSON.stringify(redactUrlsDeep(result.memory.timeline),null,2));
  }
  await fs.writeFile(path.join(output,'persona-collisions.json'),JSON.stringify(redactUrlsDeep(personaCollisions),null,2));
  await evidence.append('persona.collision-candidates',personaCollisions.summary);
  await fs.writeFile(path.join(output,'behavior.json'),JSON.stringify(redactUrlsDeep({schema:'witness-behavior.v2',runId,contracts:observations,graph:result.graph,coverage,stateModel,stateDiff,personaCollisions,memory:result.memory||null}),null,2));
  await fs.writeFile(path.join(output,'state-model.json'),JSON.stringify(redactUrlsDeep(stateModel),null,2));
  await fs.writeFile(path.join(output,'persona-simulation.json'),JSON.stringify(redactUrlsDeep(result.sentinel.simulation),null,2));
    await fs.writeFile(path.join(output,'contracts-applied.json'),JSON.stringify(redactUrlsDeep({schema:'witness-contracts-applied.v1',contracts:activeContracts}),null,2));
    await fs.writeFile(path.join(output,'business-truth-applied.json'),JSON.stringify(redactUrlsDeep({schema:'witness-business-truth.v1',checks:activeBusinessTruth}),null,2));
  await fs.writeFile(path.join(output,'change-impact.json'),JSON.stringify(redactUrlsDeep(result.sentinel.risk),null,2));
  await fs.writeFile(path.join(output,'sentinel.json'),JSON.stringify(redactUrlsDeep(result.sentinel),null,2));
  await fs.writeFile(path.join(output,'coverage.json'),JSON.stringify(redactUrlsDeep(coverage),null,2));
  await fs.writeFile(path.join(output,'capabilities.json'),JSON.stringify(redactUrlsDeep(capabilities),null,2));
  await fs.writeFile(path.join(output,'policy.json'),JSON.stringify(redactUrlsDeep(defaultSafetyPolicy()),null,2));
  await fs.writeFile(path.join(output,'results.sarif'),JSON.stringify(redactUrlsDeep(buildSarif(result)),null,2));
  await evidence.append('state.modelled',stateModel.summary);
  await evidence.append('sentinel.evaluated',{status:result.sentinel.gate.status,riskBand:result.sentinel.risk.riskBand,stateCount:stateModel.summary.states,divergentActions:stateModel.summary.divergentActions});
  await evidence.append('run.completed',{summary:result.summary,findingCount:uniqueFindings.length,baseline:result.baseline?.summary||null,gate:result.sentinel.gate.status});
  // result.json is written before the manifest is finalized, so the signed manifest carries its digest:
  // `witness verify` and `witness protect` refuse a result.json edited after the scan.
  const resultJson=JSON.stringify(redactUrlsDeep(result),null,2);
  await fs.writeFile(path.join(output,'result.json'),resultJson);
  await evidence.finalize({status:'complete',summary:result.summary,resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});
  return redactUrlsDeep(result);
}