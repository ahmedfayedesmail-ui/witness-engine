#!/usr/bin/env node
import { buildInvestigation } from '../src/investigation.js';
import { scanApplication } from '../src/scanner.js';
import { buildReport } from '../src/report.js';
import { verifyEvidenceBundle } from '../src/evidence.js';
import { listPersonas } from '../src/personas.js';
import { generateChallenge, verifyTargetOwnership, issueRemoteAuthorization, writeAuthorization, readAuthorization, createLocalAuthorization } from '../src/authorization.js';
import { startDashboard } from '../src/dashboard.js';
import { probeTarget } from '../src/target-probe.js';
import { doctor } from '../src/doctor.js';
import { setupBrowser } from '../src/browser-setup.js';
import { evaluateReleaseEnforcement, releaseEnforcementExitCode } from '../src/release-enforcement.js';
import { loadReleaseDecisionSigner, readReleaseDecisionProof, verifyReleaseDecisionProof } from '../src/release-decision-proof.js';
import { inferContractCandidates, writeContractCandidates, loadContracts } from '../src/contracts.js';
import { generateBusinessTruthDrafts, writeBusinessTruthDrafts, promoteBusinessTruthDrafts } from '../src/business-truth-drafts.js';
import { analyzePersonaCollisions } from '../src/persona-collision.js';
import { buildBehavioralArchaeologyFromMemory } from '../src/deep-behavioral.js';
import { authorizeFeatures, authorizeAddOn, authorizeDeepCapability } from '../src/entitlements.js';
import { readLicenseFile, loadLicensePublicKeys, resolveRepositoryUrl, assertValidLicense, LICENSE_EXIT_CODE, WitnessLicenseError } from '../src/license.js';
import { getGitRevisionHistory } from '../src/repository.js';
import { planHistoricalReplay } from '../src/historical-replay-planner.js';
import { buildDeepBehaviorCaseFromFiles } from '../src/deep-behavior-case.js';
import { compareHistoricalReplay } from '../src/historical-replay-comparison.js';
import { createLicenseSupportAuditTuple, WITNESS_SUPPORT_EMAIL } from '../src/license-support.js';
import { publishPublicProofFromBundle, readPublicProof, verifyPublicProof, writePublicProof } from '../src/public-proof-feed.js';
import { loadEvidencePublisherPublicKeys } from '../src/evidence-signing.js';
import { buildCriticalWorkflowProof, publishCriticalWorkflowProof, readCriticalWorkflowProof, verifyCriticalWorkflowProof, writeCriticalWorkflowProof } from '../src/critical-workflow-proof.js';
import { verifyRealWorldExecutionRecord } from '../src/real-world-corpus.js';
import { createSafeLiveActivationSummary, loadLiveBillingConfig, assertNoLiveSecretsReturned } from '../services/billing/live-activation-gate.js';
import { buildFirstRunOnboarding } from '../src/onboarding.js';
import { buildProtectionEngineProof, signProtectionEngineProof, verifyProtectionEngineProof } from '../src/protection-engine.js';
import { buildValueProof, VALUE_PROOF_SCHEMA } from '../src/value-proof.js';
import { buildBehavioralImpactMap } from '../src/behavioral-impact-map.js';
import { buildTestPrioritization } from '../src/test-prioritization.js';
import { buildApplicationCard, buildProofEngagement, verifyApplicationCard, verifyProofEngagement, APPLICATION_CARD_SCHEMA, PROOF_ENGAGEMENT_SCHEMA } from '../src/proof-engagement.js';
import { buildProofFriction, verifyProofFriction, PROOF_FRICTION_SCHEMA } from '../src/proof-friction.js';
import { buildProofIntake, verifyCriticalWorkflowsArtifact } from '../src/proof-intake.js';
import { prepareProofExecution, assertAuthenticatedProofEvidence, buildProofExecutionRecord, serializeProofExecutionRecord } from '../src/proof-execution.js';
import { buildRealWorldRepeatabilityAssessment, verifyRealWorldRepeatabilityAssessment, REAL_WORLD_REPEATABILITY_SCHEMA } from '../src/real-world-repeatability.js';
import {buildProofReport,buildProofReportFromExecution,verifyProofReport,PROOF_REPORT_SCHEMA} from '../src/proof-report.js';
import { getCommercialPlan } from '../src/commercial-config.js';
import { scanApi } from '../src/api-scan.js';
import { createConfiguredAuthority } from '../services/license-authority/runtime.js';
import { loadOwnerPublicKeys } from '../src/owner-authorization.js';
import { createResendLicenseDeliveryProvider } from '../services/billing/resend-delivery.js';
import { createProofPack, writeProofPack, readProofPack, verifyProofPack } from '../src/proof-pack.js';
import fs from 'node:fs/promises';
import path from 'node:path';

function help(){console.log(`
WITNESS Engine v0.9.1 — Application Truth & Business Evidence Control Plane

Usage:
  witness target challenge --url <url> [--method https-file|dns-txt] [--output <json>]
  witness target verify --url <url> (--challenge <challenge.json> | --token <token>) [--method https-file|dns-txt] [--output <grant.json>]
  witness target authorize-local --url <url> --repo <path> [--output <grant.json>]
  witness target probe --url <url> [--local|--allow-private-origin]
  witness auth --url <url> --persona <name> --grant <grant.json> --output <storage.json>
  witness api scan --url <base-url> --openapi <openapi.json> --grant <grant.json> --license <license.json> --license-public-key <public.pem> --output <dir>
  witness scan --url <url> --grant <grant.json> [options]
  witness verify --bundle <dir> [--evidence-public-key <pem|json>] [--require-evidence-signature]
  witness license verify --license <file> [--repo <path> | --repo-url <url>] [--public-key <pem|json>]
  witness contracts init --repo <path> --output <contracts.json>
  witness gate --result <result.json> [--fail-on-medium] [--min-route-coverage <0..1>] [--strict --license <file> --license-public-key <file>] [--decision-proof <file>] [--decision-signing-key <file> --decision-signing-key-id <kid>]
  witness gate (default) = Reporting Only; --strict is the Enterprise Shield blocking mode.
  witness collisions analyze --input <result.json> [--output <collisions.json>]
  witness archaeology --repo <path> --memory <memory.json> --license <file> --license-public-key <file> [--max-revisions <n>] [--output <archaeology.json>] [--replay-plan <plan.json>] [--max-replays <n>] [--max-history-distance <n>]
  witness archaeology compare --archaeology <archaeology.json> --execution <execution.json> [--replay-id <id>] [--output <comparison.json>]
  witness deep case --license <file> --license-public-key <file> --historical-window <window.json> --counterfactual-execution <execution.json> [--replay-evidence <replay.json>] [--invalid-state-evidence <invalid-state.json>] [--invariant <invariant.json>] [--initial-state <state.json>] [--repo <path>] [--repo-url <url>] [--output <case.json>]
  witness proof publish --bundle <witness-run-dir> --output <public-proof.json> [--evidence-public-key <pem|json>]
  witness proof workflow --bundle <witness-run-dir> --workflow <workflow-config.json> --evidence-public-key <pem|json> --evidence-signing-key <pem> --evidence-signing-key-id <kid> --output <critical-workflow-proof.json>
  witness proof repeatability --baseline-dir <run-dir> --repeat-dir <run-dir> --evidence-public-key <pem|json> --output <repeatability.json> [--max-pages <n>] [--max-actions <n>] [--personas <csv>] [--stable-finding-severity <high|critical>]
  witness proof workflow-verify --input <critical-workflow-proof.json> [--evidence-public-key <pem|json>]
  witness proof decision-verify --input <release-decision.json> [--decision-public-key <pem|json>]
  witness proof verify --input <public-proof.json> [--evidence-public-key <pem|json>]
  witness proof application init --input <application-card-input.json> --output <application-card.json>
  witness proof init --name <name> --domain <domain> --target-url <url> --environment <type> --grant <grant.json> --authorized-by <principal> --authorization-reference <ref> --workflow-name <name> --workflow-persona <persona> --workflow-route <route> [--workflow-action <text>] [--workflow-destination <route>] [--output-dir <dir>]
  witness proof execute --application-card <application-card.json> --engagement <engagement.json> --grant <grant.json> --workflow <critical-workflows.json> [--target-url <url>] [--repo <path>] [--repo-url <url>] [--license <file>] [--license-public-key <file>] [--output-dir <dir>] [--personas <csv>] [--profiles <profiles.json>] [--max-pages <n>] [--max-actions <n>] [--headed] --evidence-signing-key <pem> --evidence-signing-key-id <kid> --evidence-public-key <pem|json> [--evidence-class <class>] [--repeat-of-run-id <run-id>]
  witness proof execution-verify --input <witness-real-world-execution.v1.json>
  witness proof application verify --input <application-card.json>
  witness proof engagement init --application-card <application-card.json> --input <engagement-input.json> --output <engagement.json>
  witness proof engagement verify --input <engagement.json>
  witness proof friction build --engagement <engagement.json> --input <friction-input.json> --output <friction.json>
  witness proof friction verify --input <friction.json>
  witness proof report build --application-card <application-card.json> --engagement <engagement.json> [--value-proof <value-proof.json>] [--friction <friction.json>] [--summary <summary.json>] --output <proof-report.json>
  witness proof report verify --input <proof-report.json>
  witness proof pack create --evidence-dir <dir> [--output <dir>] [--additional-artifacts <json>]
  witness proof pack verify --pack <dir> [--require-signature]
  witness proof pack info --pack <dir>
  witness proof investigate --evidence-dir <dir> --question <text> [--baseline <file>] [--current-result <file>] [--changed-files <file>] [--evidence-public-key <pem|json>] [--causal-bridge <file>] [--critical-workflow-proof <file>] [--output <file>]
  witness protect --bundle <witness-run-dir> --workflow <workflow-config.json> --license <file> --license-public-key <file> --decision-signing-key <file> --decision-signing-key-id <kid> --decision-public-key <pem> [--repo <path> | --repo-url <url>] [--output <protection-proof.json>]
  witness billing live-preflight --confirm-live
  witness value proof --bundle <witness-run-dir> --outcome <value-proof-input.json> [--plan pro|enterprise-shield] [--price-usd <amount>] [--baseline <result.json>] [--output <value-proof.json>]
  witness doctor
  witness onboarding --url <url> [--repo <path>] [--grant <grant.json>] [--local]
  witness setup [--no-browser-install]
  witness personas
  witness serve [--host 127.0.0.1] [--port 4317]

Scan options:
  --url <url>                  Starting application URL
  --grant <file>               Explicit WITNESS authorization grant (required for deep scans)
  --license <file>              Signed WITNESS license (or use WITNESS_LICENSE_FILE)
  --license-public-key <file>   Ed25519 public key PEM or kid→PEM JSON file
  --decision-proof <file>        Signed witness-release-decision.v1 output path (strict gate only)
  --decision-signing-key <file>  Ed25519 decision publisher key PEM (or WITNESS_EVIDENCE_SIGNING_KEY_FILE)
  --decision-signing-key-id <kid> Signing key id (or WITNESS_EVIDENCE_SIGNING_KEY_ID)
  --repo <path>                Optional local repository to inspect
  --output <dir>               Evidence output directory (default: ./witness-run)
  --mode <full|focus|change>   Scan planning mode (default: full)
  --focus <area>               Route/area keyword for Focus Scan
  --base <ref>                 Git base ref for Change Scan (default: HEAD~1)
  --personas <csv>             Personas, e.g. auto,guest,customer,seller,admin,rtl
  --profiles <file>            JSON map of persona -> Playwright storageState path
  --baseline <result.json>     Compare this run with a previous WITNESS result
  --max-pages <n>              Same-origin page limit (default: 30)
  --max-actions <n>            Safe actions per page (default: 6)
  --explore                   Explore safe non-destructive actions automatically
  --headed                     Show the browser
  --memory <file>              Persistent application behavior memory file
  --contracts <file>            JSON behavioral contract file
  --truth <file>                JSON read-only Browser → API/State truth contract file
  --workflow <file>              JSON critical-workflow config used to prioritize configured safe actions
  --evidence-signing-key <file> Ed25519 evidence publisher signing key (runtime/operator configuration)
  --evidence-signing-key-id <kid> Evidence publisher signing key id
  --sarif <file>               Copy SARIF findings to a chosen path
  --local                      Explicitly allow local/private dev targets; alias for --allow-private-origin; still requires a local grant
  --strict                     Enterprise Shield enforcement mode; requires a signed strict-release-gate entitlement
  --allow-private-origin       Explicitly allow local/private dev targets; still requires a local grant
  --allow-navigation-origin <origin>  Explicitly allow a cross-origin document/navigation origin
  --allow-network-origin <origin>     Explicitly allow a cross-origin fetch/XHR/WebSocket origin

Security:
  URLs are not treated as permission. Deep scans require an origin-scoped, time-limited authorization grant.
  WITNESS never fabricates authentication and never asks for passwords. Destructive actions remain denied by default.
`);}
function arg(name,fallback=undefined){const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;}
function args(name){const values=[];for(let i=0;i<process.argv.length-1;i+=1){if(process.argv[i]===name && process.argv[i+1]) values.push(process.argv[i+1]);}return values;}
async function main(){
  const command=process.argv[2];
  if(!command||command==='--help'||command==='-h'){help();return 0;}
  if(command==='personas'){console.log(JSON.stringify(listPersonas(),null,2));return 0;}
  if(command==='doctor'){console.log(JSON.stringify(await doctor(),null,2));return 0;}
  if(command==='onboarding'){
    const url=arg('--url',null);
    const repoPath=arg('--repo',process.cwd());
    const grantFile=arg('--grant',null);
    const local=process.argv.includes('--local')||process.argv.includes('--allow-private-origin');
    if(!url) throw new Error('onboarding requires --url <url>');
    const result=await buildFirstRunOnboarding({
      url,
      repoPath,
      grantFile,
      grantPath:grantFile || './witness-grant.json',
      local
    });
    console.log(JSON.stringify(result,null,2));
    return 0;
  }
  if(command==='setup'){
    const result=await setupBrowser({install:!process.argv.includes('--no-browser-install')});
    console.log(JSON.stringify(result,null,2));
    return result.selectedRuntime==='unavailable'?12:0;
  }
  if(command==='serve'){
    const host=arg('--host','127.0.0.1'); const port=Number(arg('--port','4317'));
    let ownerControl = null;
    if (process.env.WITNESS_AUTHORITY_DATABASE_URL && process.env.WITNESS_AUTHORITY_KEY_FILE && process.env.WITNESS_AUTHORITY_KEY_ID) {
      const runtime = await createConfiguredAuthority();
      const ownerPublicKeys = await loadOwnerPublicKeys({kid: process.env.WITNESS_OWNER_AUTH_KEY_ID || 'owner-default'});
      let deliveryProvider = null;
      if (
        String(process.env.WITNESS_EMAIL_PROVIDER || '').toLowerCase() === 'resend' &&
        process.env.WITNESS_RESEND_API_KEY &&
        process.env.WITNESS_LICENSE_EMAIL_FROM
      ) {
        deliveryProvider = createResendLicenseDeliveryProvider({
          apiKey: process.env.WITNESS_RESEND_API_KEY,
          from: process.env.WITNESS_LICENSE_EMAIL_FROM
        });
      }
      ownerControl = {authority: runtime.authority, ownerPublicKeys, deliveryProvider};
    }
    const s=await startDashboard({host,port,ownerControl});
    console.log(`WITNESS Control Plane: ${s.url}`);
    await new Promise(()=>{});
  }
  if(command==='target'){
    const action=process.argv[3];
    if(action==='challenge'){
      const url=arg('--url'); if(!url)throw new Error('Missing --url');
      const method=arg('--method','https-file'); const challenge=generateChallenge(url,{method,ttlHours:1});
      const output=arg('--output',null); if(output)await fs.writeFile(output,JSON.stringify(challenge,null,2),{mode:0o600});
      console.log(JSON.stringify(challenge,null,2)); return 0;
    }
    if(action==='verify'){
      const url=arg('--url'); const token=arg('--token',null); const challengeFile=arg('--challenge',null); if(!url||(!token&&!challengeFile))throw new Error('Missing --url and either --token or --challenge');
      const method=arg('--method','https-file'); const challenge=challengeFile?JSON.parse(await fs.readFile(challengeFile,'utf8')):null; const localMode=process.argv.includes('--local')||process.argv.includes('--allow-private-origin'); const verification=await verifyTargetOwnership(url,{method,token,challenge,allowPrivate:localMode});
      const grant=await issueRemoteAuthorization({url,verification,ttlHours:Number(arg('--ttl-hours','24'))});
      const output=arg('--output',null); if(output)await writeAuthorization(output,grant);
      console.log(JSON.stringify(grant,null,2)); return 0;
    }
    if(action==='probe') {
      const url=arg('--url'); if(!url)throw new Error('Missing --url');
      const localMode=process.argv.includes('--local')||process.argv.includes('--allow-private-origin'); const result=await probeTarget(url,{allowPrivate:localMode});
      console.log(JSON.stringify(result,null,2)); return result.ok?0:10;
    }
    if(action==='authorize-local'){
      const url=arg('--url'); const repo=arg('--repo'); if(!url||!repo)throw new Error('Missing --url or --repo');
      const grant=await createLocalAuthorization({url,repo,ttlHours:Number(arg('--ttl-hours','24'))});
      const output=arg('--output',null); if(output)await writeAuthorization(output,grant);
      console.log(JSON.stringify(grant,null,2)); return 0;
    }
    help(); return 2;
  }
  if(command==='auth'){
    const url=arg('--url'); const persona=arg('--persona','customer'); const grantFile=arg('--grant'); const output=arg('--output');
    if(!url||!grantFile||!output)throw new Error('auth requires --url --grant --output');
    const grant=await readAuthorization(grantFile);
    const { validateAuthorization }=await import('../src/authorization.js'); validateAuthorization(grant,{url,requiredScopes:['read','safe-exploration']});
    let playwright; try{playwright=await import('playwright');}catch{throw new Error('Playwright is not installed. Install it, then run this command again.');}
    const browser=await playwright.chromium.launch({headless:false});
    const context=await browser.newContext({viewport:{width:390,height:844}}); const page=await context.newPage();
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
    console.log(`WITNESS manual-auth: Log in as persona "${persona}" in the opened browser. When finished, return here and press Enter.`);
    process.stdin.resume(); await new Promise(resolve=>process.stdin.once('data',resolve));
    await context.storageState({path:output}); await browser.close(); await fs.chmod(output,0o600); console.log(JSON.stringify({saved:output,persona,credentials:'kept-local'})); return 0;
  }
  if(command==='scan'){
    const url=arg('--url'); if(!url)throw new Error('Missing --url');
    const output=arg('--output','./witness-run'); const maxPages=Number(arg('--max-pages','30')); const maxActionsPerPage=Number(arg('--max-actions','6'));
    const focus=arg('--focus',null), repo=arg('--repo',null), mode=arg('--mode','full'), changeBase=arg('--base','HEAD~1'), baseline=arg('--baseline',null), memoryFile=arg('--memory',null);
    const grantFile=arg('--grant',null); const allowPrivate=process.argv.includes('--local')||process.argv.includes('--allow-private-origin');
    const licenseFile=arg('--license',null); const licensePublicKeyFile=arg('--license-public-key',null);
    const profileFile=arg('--profiles',null); const personaArg=arg('--personas','auto'); const personas=personaArg.split(',').map(v=>v.trim()).filter(Boolean);
    const headed=process.argv.includes('--headed'); const allowSafeActions=process.argv.includes('--explore'); const strict=process.argv.includes('--strict');
    const allowedNavigationOrigins=args('--allow-navigation-origin');
    const allowedNetworkOrigins=args('--allow-network-origin');
    let personaProfiles={}; if(profileFile) personaProfiles=JSON.parse(await fs.readFile(profileFile,'utf8'));
    const grant=grantFile?await readAuthorization(grantFile):null;
    const contractsFile=arg('--contracts',null); const activeContracts=contractsFile?await loadContracts(contractsFile):null;
    const truthFile=arg('--truth',null);
    const businessTruth=truthFile ? JSON.parse(await fs.readFile(truthFile,'utf8')) : null;
    const workflowFile=arg('--workflow',null);
    const workflowConfig=workflowFile ? JSON.parse(await fs.readFile(workflowFile,'utf8')) : null;
    const evidenceSigningKeyFile=arg('--evidence-signing-key',null);
    const evidenceSigningKeyId=arg('--evidence-signing-key-id',null);
    const result=await scanApplication({url,output,repo,maxPages,focus,headed,mode,personas,allowSafeActions,maxActionsPerPage,changeBase,personaProfiles,baseline,authorization:grant,allowPrivate,memoryFile,contracts:activeContracts,businessTruth,workflowConfig,evidenceSigningKeyFile,evidenceSigningKeyId,licenseFile,licensePublicKeyFile,allowedNavigationOrigins,allowedNetworkOrigins});
    await buildReport(result,output);
    const sarifTarget=arg('--sarif',null); if(sarifTarget)await fs.copyFile(`${output}/results.sarif`,sarifTarget);
    console.log(JSON.stringify({schema:result.schema,runId:result.runId,summary:result.summary,coverage:result.coverage||null,sentinel:result.sentinel?{status:result.sentinel.gate?.status,riskBand:result.sentinel.risk?.riskBand,riskScore:result.sentinel.risk?.riskScore,unknowns:result.sentinel.unknowns?.length||0}:null,authorization:result.authorization||null,output,sarif:sarifTarget||`${output}/results.sarif`},null,2));
    if(result.summary.blocked?.length) return 12; if(process.argv.includes('--gate') || strict) { const gateResult = await evaluateReleaseEnforcement(result,{strict,failOnMedium:false,minRouteCoverage:null,licenseFile,publicKeyFile:licensePublicKeyFile,repoPath:repo || process.cwd()}); return releaseEnforcementExitCode(gateResult,{strict}); } if(result.summary.confirmedFindings>0)return 10; return 0;
  }
  if(command==='test'){
    const subaction=process.argv[3];
    if(subaction==='prioritize'){
      // Check for help
      if(process.argv.includes('--help') || process.argv.includes('-h')){
        console.log(`
Usage: witness test prioritize --changed-files <file> --baseline <file> --current-result <file> [options]

Options:
  --changed-files <file>   Required. Path to a file containing newline-separated list of changed file paths.
  --baseline <file>        Required. Path to a regression memory snapshot (v1) representing the pre-change state.
  --current-result <file>  Required. Path to a scan result representing the post-change state.
  --test-files <file>      Optional. Path to a file containing newline-separated list of test file paths to prioritize (defaults to all tests in tests/ directory).
  --output <file>          Optional. Output file path (default: ./test-prioritization.json).
        `);
        return 0;
      }

      const changedFilesFile=arg('--changed-files');
      if(!changedFilesFile)throw new Error('test prioritize requires --changed-files <file>');
      const changedFiles=await fs.readFile(changedFilesFile,'utf8').then(content=>content.trim().split('\n').filter(Boolean));
      const baselineFile=arg('--baseline');
      if(!baselineFile)throw new Error('test prioritize requires --baseline <regression-memory.json>');
      const baseline=JSON.parse(await fs.readFile(baselineFile,'utf8'));
      const currentResultFile=arg('--current-result');
      if(!currentResultFile)throw new Error('test prioritize requires --current-result <scan-result.json>');
      const currentResult=JSON.parse(await fs.readFile(currentResultFile,'utf8'));
      const testFilesFile=arg('--test-files');
      let testFiles = null;
      if(testFilesFile){
        testFiles=await fs.readFile(testFilesFile,'utf8').then(content=>content.trim().split('\n').filter(Boolean));
      }
      const outputFile=arg('--output','./test-prioritization.json');
      const prioritization=await buildTestPrioritization({
        changedFiles,
        baseline,
        currentResult,
        testFiles
      });
      await fs.writeFile(outputFile,JSON.stringify(prioritization,null,2)+'\n');
      console.log(JSON.stringify({success:true,output:outputFile,prioritization},null,2));
      return 0;
    }
    help(); return 2;
  }
  if(command==='api'){
    const action=process.argv[3];
    if(action==='scan'){
      const url=arg('--url');
      const openapi=arg('--openapi');
      const grant=arg('--grant');
      const license=arg('--license');
      const licensePublicKey=arg('--license-public-key',null);
      const repoPath=arg('--repo',process.cwd());
      const repoUrl=arg('--repo-url',null);
      const output=arg('--output','./runs/api-scan');
      const result=await scanApi({baseUrl:url,openApiFile:openapi,grantFile:grant,licenseFile:license,licensePublicKeyFile:licensePublicKey,repoPath,repoUrl,output});
      console.log(JSON.stringify({schema:result.schema,summary:result.summary,authorization:result.authorization,license:result.license,evidence:{output}},null,2));
      return result.summary.confirmedFindings>0 ? 10 : 0;
    }
    help(); return 2;
  }
  if(command==='license'){
    const action=process.argv[3];
    if(action==='verify'){
      const licenseFile=arg('--license');
      if(!licenseFile) throw new Error('license verify requires --license <file>');
      const license=await readLicenseFile(licenseFile);
      const publicKeyFile=arg('--public-key',null);
      const publicKeys=await loadLicensePublicKeys({filePath:publicKeyFile,kid:license?.kid});
      const repoUrl=arg('--repo-url',null) || await resolveRepositoryUrl(arg('--repo',process.cwd()));
      const rawFeatures=arg('--features',null);
      const requiredFeatures=rawFeatures ? rawFeatures.split(',').map(v=>v.trim()).filter(Boolean) : [];
      const result=assertValidLicense(license,{publicKeys,repoUrl,requiredFeatures,expectedPlan:arg('--plan',null)});
      if(!process.argv.includes('--quiet')) console.log(JSON.stringify(result,null,2));
      return 0;
    }
    help(); return 2;
  }
  if(command==='verify'){
    const bundle=arg('--bundle'); if(!bundle)throw new Error('Missing --bundle'); const publicKeyFile=arg('--evidence-public-key',null); const requireSignature=process.argv.includes('--require-evidence-signature'); const requireResultDigest=process.argv.includes('--require-result-digest'); const publicKeys=publicKeyFile?await (async()=>{const raw=(await fs.readFile(publicKeyFile,'utf8')).trim(); if(raw.startsWith('{')) return JSON.parse(raw); return raw;})():undefined; const result=await verifyEvidenceBundle(bundle,{publicKeys,requireSignature,requireResultDigest}); console.log(JSON.stringify(result,null,2)); return result.valid?0:11;
  }
  if(command==='contracts'){
    const action=process.argv[3];
    if(action==='init'){ const repo=arg('--repo'); const output=arg('--output','./witness-contracts.json'); if(!repo) throw new Error('contracts init requires --repo'); await authorizeFeatures({features:['auto-generation'],licenseFile:arg('--license',null),publicKeyFile:arg('--license-public-key',null),repoPath:repo}); const { inspectRepository }=await import('../src/repository.js'); const repository=await inspectRepository(repo); const candidates=inferContractCandidates({repository}); await writeContractCandidates(output,candidates.contracts); console.log(JSON.stringify({output,generated:candidates.contracts.map(c=>c.id)},null,2)); return 0; }
    help(); return 2;
  }
  if(command==='truth-drafts'){
    const action=process.argv[3];
    if(action==='init'){
      const repo=arg('--repo'); const output=arg('--output','./witness-business-truth-drafts.json');
      const resultFile=arg('--result',null); const contractsFile=arg('--contracts',null);
      if(!repo) throw new Error('truth-drafts init requires --repo');
      await authorizeFeatures({features:['auto-generation'],licenseFile:arg('--license',null),publicKeyFile:arg('--license-public-key',null),repoPath:repo});
      const { inspectRepository }=await import('../src/repository.js');
      const repository=await inspectRepository(repo);
      const result=resultFile?JSON.parse(await fs.readFile(resultFile,'utf8')):null;
      const contracts=contractsFile?await loadContracts(contractsFile):[];
      const drafts=generateBusinessTruthDrafts({repository,result,contracts});
      await writeBusinessTruthDrafts(output,drafts);
      console.log(JSON.stringify({output,schema:drafts.schema,summary:drafts.summary},null,2));
      return 0;
    }
    if(action==='promote'){
      const input=arg('--input'); const output=arg('--output','./witness-business-truth.json');
      const rawIds=arg('--ids',null); const ids=rawIds?rawIds.split(',').map(v=>v.trim()).filter(Boolean):null;
      if(!input) throw new Error('truth-drafts promote requires --input');
      const promoted=await promoteBusinessTruthDrafts(input,output,{ids});
      console.log(JSON.stringify({output,schema:promoted.schema,checks:promoted.checks.length,sourceDraftIds:promoted.promotion.sourceDraftIds},null,2));
      return 0;
    }
    help(); return 2;
  }
  if(command==='value'){
    const action=process.argv[3];
    if(action==='proof'){
      const bundle=arg('--bundle');
      const outcomeFile=arg('--outcome');
      const baselineFile=arg('--baseline',null);
      const output=arg('--output','./witness-value-proof.json');
      if(!bundle||!outcomeFile) throw new Error('value proof requires --bundle <witness-run-dir> and --outcome <value-proof-input.json>');
      const resolvedBundle=path.resolve(bundle);
      const manifest=JSON.parse(await fs.readFile(path.join(resolvedBundle,'manifest.json'),'utf8'));
      const evidencePublicKeys=await loadEvidencePublisherPublicKeys({filePath:arg('--evidence-public-key',null),kid:manifest.publisherSignature?.kid});
      const evidenceVerification=await verifyEvidenceBundle(resolvedBundle,{publicKeys:evidencePublicKeys,requireSignature:true,requireResultDigest:true});
      if(!evidenceVerification.valid||!evidenceVerification.authenticated) throw new Error('value proof requires an authenticated evidence bundle with an intact result.json.');
      const result=JSON.parse(await fs.readFile(path.join(resolvedBundle,'result.json'),'utf8'));
      const outcome=JSON.parse(await fs.readFile(path.resolve(outcomeFile),'utf8'));
      const baseline=baselineFile?JSON.parse(await fs.readFile(path.resolve(baselineFile),'utf8')):null;
      const plan=arg('--plan','pro');
      if(plan==='free') throw new Error('value proof is intended for paid plans; use --plan pro or --plan enterprise-shield.');
      const configuredPrice=arg('--price-usd',null);
      const monthlyPriceUsd=configuredPrice===null ? getCommercialPlan(plan).priceUsd : Number(configuredPrice);
      if(!Number.isFinite(monthlyPriceUsd)||monthlyPriceUsd<0) throw new Error('price must be a non-negative number');
      const proof=buildValueProof({result,baselineResult:baseline,customerOutcome:outcome,monthlyPriceUsd});
      await fs.writeFile(output,JSON.stringify(proof,null,2)+'\n',{mode:0o644});
      console.log(JSON.stringify({output,schema:VALUE_PROOF_SCHEMA,status:proof.status,runId:proof.evidence.runId,measurableValueUsd:proof.economics.measurableValueUsd,monthlyNetValueUsd:proof.economics.monthlyNetValueUsd,customerConfirmed:proof.status==='CUSTOMER_CONFIRMED',fingerprint:proof.fingerprint},null,2));
      return 0;
    }
    help(); return 2;
  }
  if(command==='deep'){
    const action=process.argv[3];
    if(action==='case'){
      const historicalWindowFile=arg('--historical-window',null);
      const counterfactualExecutionFile=arg('--counterfactual-execution',null);
      const repoPath=arg('--repo',process.cwd());
      const entitlement=await authorizeDeepCapability({
        licenseFile: arg('--license',null),
        publicKeyFile: arg('--license-public-key',null),
        repoPath,
        repoUrl: arg('--repo-url',null)
      });
      const commercialDepth=entitlement.plan==='enterprise-shield' ? 'full' : 'basic';
      const replayEvidenceFile=arg('--replay-evidence',null);
      const invalidStateEvidenceFile=arg('--invalid-state-evidence',null);
      const invariantFile=arg('--invariant',null);
      const initialStateFile=arg('--initial-state',null);
      const output=arg('--output','./witness-deep-behavior-case.json');
      if(!historicalWindowFile || !counterfactualExecutionFile){
        throw new Error('deep case requires --historical-window and --counterfactual-execution');
      }
      const result=await buildDeepBehaviorCaseFromFiles({
        historicalWindowFile,
        counterfactualExecutionFile,
        replayEvidenceFile,
        invalidStateEvidenceFile,
        invariantFile,
        initialStateFile,
        commercialDepth
      });
      await fs.writeFile(output,JSON.stringify(result,null,2)+'\n',{mode:0o644});
      console.log(JSON.stringify({
        output,
        schema:result.schema,
        status:result.status,
        execution:result.execution,
        causal:result.causal,
        causalClaim:result.causalClaim,
        evidenceRefs:result.evidenceRefs.length,
        fingerprint:result.fingerprint,
        nextAction:result.nextAction
      },null,2));
      return result.status==='blocked'?12:0;
    }
    help(); return 2;
  }
  if(command==='archaeology'){
    const action=process.argv[3];
    if(action==='compare'){
      const archaeologyPath=arg('--archaeology',null);
      const executionPath=arg('--execution',null);
      const replayId=arg('--replay-id',null);
      const output=arg('--output',null);
      if(!archaeologyPath||!executionPath) throw new Error('archaeology compare requires --archaeology and --execution');
      const archaeology=JSON.parse(await fs.readFile(archaeologyPath,'utf8'));
      const execution=JSON.parse(await fs.readFile(executionPath,'utf8'));
      const comparison=compareHistoricalReplay({archaeology,execution,replayId});
      if(output) await fs.writeFile(output,JSON.stringify(comparison,null,2),{mode:0o644});
      console.log(JSON.stringify({output:output||null,...comparison},null,2));
      return comparison.status==='blocked'||comparison.status==='insufficient-evidence'?12:0;
    }
    const repoPath=arg('--repo',process.cwd());
    await authorizeDeepCapability({
      licenseFile: arg('--license',null),
      publicKeyFile: arg('--license-public-key',null),
      repoPath,
      repoUrl: arg('--repo-url',null)
    });
    const memoryPath=arg('--memory',null);
    const maxRevisions=Number(arg('--max-revisions','50'));
    const output=arg('--output',null);
    const replayPlanOutput=arg('--replay-plan',null);
    const maxReplays=Number(arg('--max-replays','8'));
    const maxHistoryDistance=Number(arg('--max-history-distance','3'));
    if(!memoryPath) throw new Error('archaeology requires --memory <memory.json>');
    const memory=JSON.parse(await fs.readFile(memoryPath,'utf8'));
    if(memory?.schema!=='witness-memory.v1') throw new Error('archaeology requires a witness-memory.v1 file.');
    const gitHistory=await getGitRevisionHistory(repoPath,{maxRevisions});
    const archaeology=buildBehavioralArchaeologyFromMemory({memory,gitHistory});
    const replayPlan=replayPlanOutput
      ? planHistoricalReplay({archaeology,maxReplays,maxHistoryDistance})
      : null;
    if(output) await fs.writeFile(output,JSON.stringify(archaeology,null,2),{mode:0o644});
    if(replayPlanOutput) await fs.writeFile(replayPlanOutput,JSON.stringify(replayPlan,null,2),{mode:0o644});
    console.log(JSON.stringify({
      output:output||null,
      schema:archaeology.schema,
      historyLength:archaeology.history.length,
      knownBehaviorRevisions:archaeology.knownBehaviorRevisions.length,
      unknownBehaviorRevisions:archaeology.unknownBehaviorRevisions.length,
      firstKnownBadRevision:archaeology.firstKnownBadRevision,
      historicalCorrelation:archaeology.historicalCorrelation,
      replayPlan: replayPlan ? {
        output:replayPlanOutput,
        status:replayPlan.status,
        planId:replayPlan.planId||null,
        planned:replayPlan.summary.planned,
        eligible:replayPlan.summary.eligible,
        budgetExhausted:replayPlan.summary.budgetExhausted,
        exhaustiveWithinBounds:replayPlan.summary.exhaustiveWithinBounds,
        execution:replayPlan.execution,
        causal:replayPlan.causal
      } : null
    },null,2));
    return 0;
  }
  if(command==='collisions'){
    const action=process.argv[3];
    if(action && action!=='analyze') throw new Error('collisions supports only analyze.');
    const input=arg('--input'); const output=arg('--output','./persona-collisions.json');
    if(!input) throw new Error('collisions requires --input <result.json>');
    await authorizeFeatures({features:['multi-persona-collision'],licenseFile:arg('--license',null),publicKeyFile:arg('--license-public-key',null),repoPath:process.cwd()});
    const source=JSON.parse(await fs.readFile(input,'utf8'));
    const collisionSet=analyzePersonaCollisions({pages:source.pages||[],stateModel:source.stateModel||source});
    await fs.writeFile(output,JSON.stringify(collisionSet,null,2));
    console.log(JSON.stringify({output,schema:collisionSet.schema,summary:collisionSet.summary},null,2));
    return 0;
  }
  if(command==='protect'){
    const bundle=arg('--bundle');
    const workflowFile=arg('--workflow');
    const output=arg('--output','./witness-protection-proof.json');
    if(!bundle || !workflowFile) throw new Error('protect requires --bundle <witness-run-dir> and --workflow <workflow-config.json>');

    const resolvedBundle=path.resolve(bundle);
    const evidenceManifest=JSON.parse(await fs.readFile(path.join(resolvedBundle,'manifest.json'),'utf8'));
    const evidencePublicKeyFile=arg('--evidence-public-key',null);
    const evidencePublicKeys=evidencePublicKeyFile
      ? await loadEvidencePublisherPublicKeys({filePath:evidencePublicKeyFile,kid:evidenceManifest.publisherSignature?.kid})
      : await loadEvidencePublisherPublicKeys({kid:evidenceManifest.publisherSignature?.kid});
    const evidenceVerification=await verifyEvidenceBundle(resolvedBundle,{publicKeys:evidencePublicKeys,requireSignature:true,requireResultDigest:true});
    if(!evidenceVerification.valid||!evidenceVerification.authenticated){
      throw new Error('Protection Engine source evidence is not publisher-authenticated.');
    }

    const result=JSON.parse(await fs.readFile(path.join(resolvedBundle,'result.json'),'utf8'));
    const workflowConfig=JSON.parse(await fs.readFile(workflowFile,'utf8'));

    const licenseFile=arg('--license',null);
    const licensePublicKeyFile=arg('--license-public-key',null);
    const repoPath=arg('--repo',process.cwd());
    const repoUrl=arg('--repo-url',null);

    const entitlement=await authorizeAddOn({
      addOnId:'protection-engine',
      licenseFile,
      publicKeyFile:licensePublicKeyFile,
      repoPath,
      repoUrl
    });

    const releaseEnforcement=await evaluateReleaseEnforcement(result,{
      strict:true,
      licenseFile,
      publicKeyFile:licensePublicKeyFile,
      repoPath,
      repoUrl
    });

    const criticalWorkflowProof=buildCriticalWorkflowProof({
      result,
      workflowConfig,
      resultSha256:evidenceVerification.resultSha256
    });

    if(criticalWorkflowProof.source.runId !== String(result.runId || result.repository?.runId || '')) {
      throw new Error('Protection Engine workflow proof source does not match the scan result.');
    }

    const signer=await loadReleaseDecisionSigner({
      filePath:arg('--decision-signing-key',null),
      kid:arg('--decision-signing-key-id',null)
    });

    const signed=signProtectionEngineProof(
      buildProtectionEngineProof({
        result,
        evidenceVerification,
        releaseEnforcement,
        criticalWorkflowProof,
        entitlement
      }),
      {signer}
    );

    await fs.writeFile(output,JSON.stringify(signed,null,2)+'\n',{mode:0o644});
    const verification=verifyProtectionEngineProof(signed,{
      publicKeys:await (async()=>{
        const keyFile=arg('--decision-public-key',null);
        if(keyFile) return (await fs.readFile(keyFile,'utf8')).trim();
        throw new Error('protect requires --decision-public-key <pem> for immediate proof verification.');
      })()
    });

    console.log(JSON.stringify({
      output,
      schema:signed.schema,
      runId:signed.source.runId,
      decision:signed.decision,
      evidenceAuthenticated:signed.source.evidenceAuthenticated,
      releaseGate:signed.protection.releaseGate,
      criticalWorkflow:signed.protection.criticalWorkflow,
      verification
    },null,2));
    return signed.decision==='ALLOW_RELEASE' && verification.valid ? 0 : 10;
  }
  if(command==='billing'){
    const action=process.argv[3];
    if(action==='live-preflight'){
      if(!process.argv.includes('--confirm-live')) {
        throw new Error('billing live-preflight requires --confirm-live. This command only validates live deployment configuration; it does not create a charge.');
      }
      const config=loadLiveBillingConfig();
      const summary=assertNoLiveSecretsReturned(createSafeLiveActivationSummary(config));
      console.log(JSON.stringify({ok:true,contract:'witness-live-billing-activation.v1',summary},null,2));
      return 0;
    }
    help(); return 2;
  }
  if(command==='proof'){
    const action=process.argv[3];
    if(action==='execution-verify'){
      const input=arg('--input');
      if(!input) throw new Error('proof execution-verify requires --input <witness-real-world-execution.v1.json>');
      const record=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
      const valid=verifyRealWorldExecutionRecord(record);
      console.log(JSON.stringify({
        valid,
        schema:record.schema||null,
        expectedSchema:'witness-real-world-execution.v1',
        executionRecordIntegrity:valid,
        evidenceBundleVerificationRequiredSeparately:true
      },null,2));
      return valid?0:11;
    }
    if(action==='execute'){
      const applicationCardFile=arg('--application-card');
      const engagementFile=arg('--engagement');
      const grantFile=arg('--grant');
      const workflowFile=arg('--workflow');
      const outputDir=path.resolve(arg('--output-dir','./witness-proof-execution'));
      if(!applicationCardFile||!engagementFile||!grantFile||!workflowFile){
        throw new Error('proof execute requires --application-card, --engagement, --grant and --workflow');
      }
      const applicationCard=JSON.parse(await fs.readFile(path.resolve(applicationCardFile),'utf8'));
      const engagement=JSON.parse(await fs.readFile(path.resolve(engagementFile),'utf8'));
      const authorization=await readAuthorization(path.resolve(grantFile));
      const criticalWorkflows=JSON.parse(await fs.readFile(path.resolve(workflowFile),'utf8'));
      if(!verifyCriticalWorkflowsArtifact(criticalWorkflows)) throw new Error('workflow must be a valid witness-critical-workflows.v1 artifact.');
      const plan=prepareProofExecution({
        applicationCard,
        engagement,
        authorization,
        criticalWorkflows,
        targetUrl:arg('--target-url',null),
        outputDir
      });
      const evidencePublicKeyFile=arg('--evidence-public-key',null);
      const evidenceSigningKeyFile=arg('--evidence-signing-key',null);
      const evidenceSigningKeyId=arg('--evidence-signing-key-id',null);
      if(!evidenceSigningKeyFile || !evidenceSigningKeyId || !evidencePublicKeyFile){
        throw new Error('proof execute requires --evidence-signing-key, --evidence-signing-key-id and --evidence-public-key for authenticated proof evidence.');
      }
      const profilesFile=arg('--profiles',null);
      const personaProfiles=profilesFile?JSON.parse(await fs.readFile(path.resolve(profilesFile),'utf8')):{};
      const personasRaw=arg('--personas',null);
      const personas=(personasRaw?personasRaw.split(',').map(v=>v.trim()).filter(Boolean):applicationCard.personas).slice(0,32);
      const repoPath=arg('--repo',authorization.repo?.root || null);
      const result=await scanApplication({
        url:plan.targetUrl,
        output:outputDir,
        repo:repoPath,
        maxPages:Number(arg('--max-pages','30')),
        maxActionsPerPage:Number(arg('--max-actions','6')),
        headed:process.argv.includes('--headed'),
        personas,
        personaProfiles,
        allowSafeActions:true,
        authorization,
        allowPrivate:authorization.authorizationType==='local-repository',
        workflowConfig:criticalWorkflows,
        evidenceSigningKeyFile:arg('--evidence-signing-key',null),
        evidenceSigningKeyId:arg('--evidence-signing-key-id',null),
        licenseFile:arg('--license',null),
        licensePublicKeyFile:arg('--license-public-key',null),
        licenseRepoUrl:arg('--repo-url',null)
      });
      const evidencePublicKeys=await loadEvidencePublisherPublicKeys({
        filePath:evidencePublicKeyFile,
        kid:evidenceSigningKeyId
      });
      const evidenceVerification=await verifyEvidenceBundle(outputDir,{
        publicKeys:evidencePublicKeys,
        requireSignature:true,
        requireResultDigest:true
      });
      assertAuthenticatedProofEvidence(evidenceVerification);

      const { loadEvidencePublisherSigner } = await import('../src/evidence-signing.js');
      const workflowSigner=await loadEvidencePublisherSigner({
        filePath:evidenceSigningKeyFile,
        kid:evidenceSigningKeyId
      });
      if(!workflowSigner) throw new Error('proof execute could not load the evidence publisher signer for critical workflow proof.');
      const workflowProof=await publishCriticalWorkflowProof({
        bundleDir:outputDir,
        workflowConfig:criticalWorkflows,
        publicKeys:evidencePublicKeys,
        signer:workflowSigner
      });
      const workflowVerification=verifyCriticalWorkflowProof(workflowProof,{publicKeys:evidencePublicKeys});
      if(workflowVerification.valid!==true || workflowVerification.authenticated!==true){
        throw new Error('critical workflow proof signature verification failed.');
      }
      const workflowProofPath=path.join(outputDir,'witness-critical-workflow-proof.json');
      await writeCriticalWorkflowProof(workflowProofPath,workflowProof);
      workflowProof.reference=workflowProofPath;

      const record=buildProofExecutionRecord({
        plan,applicationCard,engagement,authorization,criticalWorkflows,result,
        evidenceClass:arg('--evidence-class','OWNER_CONTROLLED_VALIDATION'),
        repeatOfRunId:arg('--repeat-of-run-id',null),
        workflowProof
      });
      const recordPath=path.join(outputDir,'witness-real-world-execution.v1.json');
      await fs.writeFile(recordPath,serializeProofExecutionRecord(record),{mode:0o644});
      console.log(JSON.stringify({
        outputDir,
        executionRecord:recordPath,
        criticalWorkflowProof:workflowProofPath,
        schema:record.schema,
        fingerprint:record.fingerprint,
        runId:record.execution.runId,
        outcomeStatus:record.execution.outcomeStatus,
        repeatOfRunId:record.execution.repeatOfRunId,
        summary:record.execution.summary
      },null,2));
      return 0;
    }
    if(action==='init'){
      const result=await buildProofIntake({
        name:arg('--name'),
        domain:arg('--domain'),
        targetUrl:arg('--target-url'),
        environment:arg('--environment'),
        authorizationFile:arg('--grant'),
        authorizedBy:arg('--authorized-by'),
        authorizationReference:arg('--authorization-reference'),
        workflowName:arg('--workflow-name'),
        workflowPersona:arg('--workflow-persona'),
        workflowRoute:arg('--workflow-route'),
        workflowAction:arg('--workflow-action',null),
        workflowDestination:arg('--workflow-destination',null),
        objective:arg('--objective',null),
        outputDir:arg('--output-dir','./witness-proof-intake')
      });
      console.log(JSON.stringify(result,null,2));
      return 0;
    }
    if(action==='application'){
      const subaction=process.argv[4];
      if(subaction==='init'){
        const input=arg('--input');
        const output=arg('--output','./witness-application-card.json');
        if(!input) throw new Error('proof application init requires --input <application-card-input.json>');
        const source=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
        const card=buildApplicationCard(source);
        await fs.writeFile(output,JSON.stringify(card,null,2)+'\n',{mode:0o644});
        console.log(JSON.stringify({output,schema:card.schema,applicationId:card.applicationId,fingerprint:card.fingerprint},null,2));
        return 0;
      }
      if(subaction==='verify'){
        const input=arg('--input');
        if(!input) throw new Error('proof application verify requires --input <application-card.json>');
        const card=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
        const valid=verifyApplicationCard(card);
        console.log(JSON.stringify({valid,schema:card.schema||null,expectedSchema:APPLICATION_CARD_SCHEMA},null,2));
        return valid?0:11;
      }
      help(); return 2;
    }
    if(action==='report'){
      const subaction=process.argv[4];
      if(subaction==='from-execution'){
        const applicationCardFile=arg('--application-card');
        const engagementFile=arg('--engagement');
        const executionFile=arg('--execution');
        const valueProofFile=arg('--value-proof',null);
        const frictionFile=arg('--friction',null);
        const summaryFile=arg('--summary',null);
        const output=arg('--output','./witness-proof-report.json');
        if(!applicationCardFile||!engagementFile||!executionFile){
          throw new Error('proof report from-execution requires --application-card, --engagement and --execution');
        }
        const applicationCard=JSON.parse(await fs.readFile(path.resolve(applicationCardFile),'utf8'));
        const engagement=JSON.parse(await fs.readFile(path.resolve(engagementFile),'utf8'));
        const execution=JSON.parse(await fs.readFile(path.resolve(executionFile),'utf8'));
        const valueProof=valueProofFile?JSON.parse(await fs.readFile(path.resolve(valueProofFile),'utf8')):null;
        const friction=frictionFile?JSON.parse(await fs.readFile(path.resolve(frictionFile),'utf8')):null;
        const summary=summaryFile?JSON.parse(await fs.readFile(path.resolve(summaryFile),'utf8')):null;
        const report=buildProofReportFromExecution({applicationCard,engagement,execution,valueProof,friction,summary});
        await fs.writeFile(output,JSON.stringify(report,null,2)+String.fromCharCode(10),{mode:0o644});
        console.log(JSON.stringify({output,schema:report.schema,status:report.status,executionRunId:execution.execution.runId,fingerprint:report.fingerprint},null,2));
        return 0;
      }
      if(subaction==='build'){
        const applicationCardFile=arg('--application-card');
        const engagementFile=arg('--engagement');
        const valueProofFile=arg('--value-proof',null);
        const frictionFile=arg('--friction',null);
        const summaryFile=arg('--summary',null);
        const output=arg('--output','./witness-proof-report.json');
        if(!applicationCardFile||!engagementFile) throw new Error('proof report build requires --application-card and --engagement');
        const applicationCard=JSON.parse(await fs.readFile(path.resolve(applicationCardFile),'utf8'));
        const engagement=JSON.parse(await fs.readFile(path.resolve(engagementFile),'utf8'));
        const valueProof=valueProofFile?JSON.parse(await fs.readFile(path.resolve(valueProofFile),'utf8')):null;
        const friction=frictionFile?JSON.parse(await fs.readFile(path.resolve(frictionFile),'utf8')):null;
        const summary=summaryFile?JSON.parse(await fs.readFile(path.resolve(summaryFile),'utf8')):null;
        const report=buildProofReport({applicationCard,engagement,valueProof,friction,summary});
        await fs.writeFile(output,JSON.stringify(report,null,2)+'\n',{mode:0o644});
        console.log(JSON.stringify({output,schema:report.schema,status:report.status,engagementId:engagement.engagementId,fingerprint:report.fingerprint},null,2));
        return 0;
      }
      if(subaction==='verify'){
        const input=arg('--input');
        if(!input) throw new Error('proof report verify requires --input <proof-report.json>');
        const report=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
        const valid=verifyProofReport(report);
        console.log(JSON.stringify({valid,schema:report.schema||null,expectedSchema:PROOF_REPORT_SCHEMA},null,2));
        return valid?0:11;
      }
      help(); return 2;
    }
    if(action==='friction'){
      const subaction=process.argv[4];
      if(subaction==='build'){
        const engagementFile=arg('--engagement');
        const input=arg('--input');
        const output=arg('--output','./witness-proof-friction.json');
        if(!engagementFile||!input) throw new Error('proof friction build requires --engagement and --input');
        const engagement=JSON.parse(await fs.readFile(path.resolve(engagementFile),'utf8'));
        const source=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
        const artifact=buildProofFriction({engagement,...source});
        await fs.writeFile(output,JSON.stringify(artifact,null,2)+'\n',{mode:0o644});
        console.log(JSON.stringify({output,schema:artifact.schema,engagementId:artifact.engagementId,effortStatus:artifact.effortStatus,commercialReadiness:artifact.commercialReadiness,fingerprint:artifact.fingerprint},null,2));
        return 0;
      }
      if(subaction==='verify'){
        const input=arg('--input');
        if(!input) throw new Error('proof friction verify requires --input <friction.json>');
        const artifact=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
        const valid=verifyProofFriction(artifact);
        console.log(JSON.stringify({valid,schema:artifact.schema||null,expectedSchema:PROOF_FRICTION_SCHEMA},null,2));
        return valid?0:11;
      }
      help(); return 2;
    }
    if(action==='engagement'){
      const subaction=process.argv[4];
      if(subaction==='init'){
        const applicationCardFile=arg('--application-card');
        const input=arg('--input');
        const output=arg('--output','./witness-proof-engagement.json');
        if(!applicationCardFile||!input) throw new Error('proof engagement init requires --application-card and --input');
        const applicationCard=JSON.parse(await fs.readFile(path.resolve(applicationCardFile),'utf8'));
        const source=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
        const engagement=buildProofEngagement({...source,applicationCard});
        await fs.writeFile(output,JSON.stringify(engagement,null,2)+'\n',{mode:0o644});
        console.log(JSON.stringify({output,schema:engagement.schema,engagementId:engagement.engagementId,applicationId:engagement.applicationId,fingerprint:engagement.fingerprint},null,2));
        return 0;
      }
      if(subaction==='verify'){
        const input=arg('--input');
        if(!input) throw new Error('proof engagement verify requires --input <engagement.json>');
        const engagement=JSON.parse(await fs.readFile(path.resolve(input),'utf8'));
        const valid=verifyProofEngagement(engagement);
        console.log(JSON.stringify({valid,schema:engagement.schema||null,expectedSchema:PROOF_ENGAGEMENT_SCHEMA},null,2));
        return valid?0:11;
      }
      help(); return 2;
    }
    if(action==='repeatability'){
      const baselineDir=arg('--baseline-dir');
      const repeatDir=arg('--repeat-dir');
      const evidencePublicKeyFile=arg('--evidence-public-key');
      const output=arg('--output','./witness-real-world-repeatability.json');
      if(!baselineDir||!repeatDir||!evidencePublicKeyFile) throw new Error('proof repeatability requires --baseline-dir, --repeat-dir and --evidence-public-key');

      async function loadProofRun(dir){
        const resolved=path.resolve(dir);
        const record=JSON.parse(await fs.readFile(path.join(resolved,'witness-real-world-execution.v1.json'),'utf8'));
        const result=JSON.parse(await fs.readFile(path.join(resolved,'result.json'),'utf8'));
        const keyRaw=(await fs.readFile(path.resolve(evidencePublicKeyFile),'utf8')).trim();
        const evidencePublicKeys=keyRaw.startsWith('{')
          ? await loadEvidencePublisherPublicKeys({filePath:evidencePublicKeyFile,kid:record.evidence?.publisherSignature?.kid || null})
          : keyRaw;
        const evidence=await verifyEvidenceBundle(resolved,{publicKeys:evidencePublicKeys,requireSignature:true,requireResultDigest:true});
        if(!evidence.valid||!evidence.authenticated) throw new Error('proof repeatability requires independently verified authenticated evidence bundles.');
        return {record,result};
      }

      const baseline=await loadProofRun(baselineDir);
      const repeat=await loadProofRun(repeatDir);
      const personasRaw=arg('--personas',null);
      const personas=personasRaw ? personasRaw.split(',').map(value=>value.trim()).filter(Boolean) : [];
      if(!personas.length) throw new Error('proof repeatability requires --personas <csv>.');
      const controls={
        maxPages:Number(arg('--max-pages','30')),
        maxActionsPerPage:Number(arg('--max-actions','6')),
        personas
      };

      const assessment=buildRealWorldRepeatabilityAssessment({
        baselineRecord:baseline.record,
        repeatRecord:repeat.record,
        baselineResult:baseline.result,
        repeatResult:repeat.result,
        executionControls:controls,
        stableFindingSeverity:arg('--stable-finding-severity','high')
      });
      await fs.writeFile(output,JSON.stringify(assessment,null,2)+String.fromCharCode(10),{mode:0o644});
      const verified=verifyRealWorldRepeatabilityAssessment(assessment);
      console.log(JSON.stringify({
        output,
        schema:REAL_WORLD_REPEATABILITY_SCHEMA,
        status:assessment.status,
        baselineRunId:assessment.baselineRunId,
        repeatRunId:assessment.repeatRunId,
        stableFindingSetEqual:assessment.invariants.stableFindingSetEqual,
        exactMetrics:assessment.invariants.exactMetrics,
        allFindingSetEqual:assessment.invariants.allFindingSetEqual,
        variance:assessment.variance,
        fingerprint:assessment.fingerprint,
        verified
      },null,2));
      return verified&&['REPEATABLE','REPEATABLE_WITH_BOUNDED_VARIANCE'].includes(assessment.status)?0:10;
    }
    if(action==='publish'){
      const bundle=arg('--bundle');
      const output=arg('--output','./witness-public-proof.json');
      if(!bundle) throw new Error('proof publish requires --bundle <witness-run-dir>');
      const evidencePublicKeyFile=arg('--evidence-public-key',null);
      const publicKeys=evidencePublicKeyFile
        ? await (async()=>{
            const manifest=JSON.parse(await fs.readFile((await import('node:path')).join(bundle,'manifest.json'),'utf8'));
            return loadEvidencePublisherPublicKeys({filePath:evidencePublicKeyFile,kid:manifest.publisherSignature?.kid});
          })()
        : null;
      const proof=await publishPublicProofFromBundle(bundle,{publicKeys});
      await writePublicProof(output,proof);
      console.log(JSON.stringify({
        output,
        schema:proof.schema,
        runId:proof.source.runId,
        metrics:proof.metrics,
        publisherSignature:proof.publisherSignature
      },null,2));
      return 0;
    }
    if(action==='workflow'){
      const bundle=arg('--bundle');
      const workflowFile=arg('--workflow');
      const output=arg('--output','./witness-critical-workflow-proof.json');
      const evidencePublicKeyFile=arg('--evidence-public-key',null);
      const evidenceSigningKeyFile=arg('--evidence-signing-key',null);
      const evidenceSigningKeyId=arg('--evidence-signing-key-id',null);
      if(!bundle || !workflowFile) throw new Error('proof workflow requires --bundle <witness-run-dir> and --workflow <workflow-config.json>');
      if(!evidencePublicKeyFile || !evidenceSigningKeyFile || !evidenceSigningKeyId) throw new Error('proof workflow requires --evidence-public-key, --evidence-signing-key and --evidence-signing-key-id for an authenticated signed proof.');
      const workflowConfig=JSON.parse(await fs.readFile(workflowFile,'utf8'));
      const evidencePublicKeys=await loadEvidencePublisherPublicKeys({filePath:evidencePublicKeyFile,kid:evidenceSigningKeyId});
      const { loadEvidencePublisherSigner } = await import('../src/evidence-signing.js');
      const signer=await loadEvidencePublisherSigner({filePath:evidenceSigningKeyFile,kid:evidenceSigningKeyId});
      const proof=await publishCriticalWorkflowProof({bundleDir:bundle,workflowConfig,publicKeys:evidencePublicKeys,signer});
      await fs.writeFile(output,JSON.stringify(proof,null,2)+String.fromCharCode(10),{mode:0o644});
      console.log(JSON.stringify({output,schema:proof.schema,runId:proof.source.runId,observation:proof.observation,publisherSignature:proof.publisherSignature},null,2));
      return proof.observation.status==='PASS'?0:9;
    }
    if(action==='workflow-verify'){
      const input=arg('--input');
      if(!input) throw new Error('proof workflow-verify requires --input <critical-workflow-proof.json>');
      const proof=await readCriticalWorkflowProof(input);
      const evidencePublicKeyFile=arg('--evidence-public-key',null);
      const publicKeys=evidencePublicKeyFile
        ? await loadEvidencePublisherPublicKeys({filePath:evidencePublicKeyFile,kid:proof.publisherSignature?.kid})
        : await loadEvidencePublisherPublicKeys({kid:proof.publisherSignature?.kid});
      const verification=verifyCriticalWorkflowProof(proof,{publicKeys});
      console.log(JSON.stringify(verification,null,2));
      return verification.valid?0:11;
    }
    if(action==='verify'){
      const input=arg('--input');
      if(!input) throw new Error('proof verify requires --input <public-proof.json>');
      const evidencePublicKeyFile=arg('--evidence-public-key',null);
      const proof=await readPublicProof(input);
      const publicKeys=evidencePublicKeyFile
        ? await loadEvidencePublisherPublicKeys({filePath:evidencePublicKeyFile,kid:proof.publisherSignature?.kid})
        : await loadEvidencePublisherPublicKeys({kid:proof.publisherSignature?.kid});
      const verification=verifyPublicProof(proof,{publicKeys});
      console.log(JSON.stringify(verification,null,2));
      return verification.valid?0:11;
    }
    if(action==='decision-verify'){
      const input=arg('--input');
      if(!input) throw new Error('proof decision-verify requires --input <release-decision.json>');
      const decisionPublicKeyFile=arg('--decision-public-key',null);
      const proof=await readReleaseDecisionProof(input);
      if (!decisionPublicKeyFile) {
        throw new Error('proof decision-verify requires --decision-public-key <pem>');
      }
      const decisionPublicKey=await fs.readFile(decisionPublicKeyFile,'utf8');
      const verification=verifyReleaseDecisionProof(proof,{publicKeys:decisionPublicKey.trim()});
      console.log(JSON.stringify(verification,null,2));
      return verification.valid?0:11;
    }
    if(action==='investigate'){
      const evidenceDir=arg('--evidence-dir');
      if(!evidenceDir)throw new Error('proof investigate requires --evidence-dir <dir>');
      const question=arg('--question');
      if(!question)throw new Error('proof investigate requires --question <text>');
      const baselineFile=arg('--baseline');
      const currentResultFile=arg('--current-result');
      const workflowConfigFile=arg('--workflow-config');
      const changedFilesFile=arg('--changed-files');
      const evidencePublicKeyFile=arg('--evidence-public-key',null);
      const causalBridgeFile=arg('--causal-bridge',null);
      const criticalWorkflowProofFile=arg('--critical-workflow-proof',null);
      const outputFile=arg('--output')||'./investigation.json';

      // Verify evidence bundle
      const publicKeys = evidencePublicKeyFile
        ? await loadEvidencePublisherPublicKeys({filePath:evidencePublicKeyFile})
        : null;
      const evidenceResult=await verifyEvidenceBundle(evidenceDir,{publicKeys});
      if(!evidenceResult.valid||!evidenceResult.authenticated){
        throw new Error('proof investigate requires a valid and authenticated evidence bundle');
      }

      // Build behavioral impact map if baseline, current-result, and changed-files are provided
      let behavioralImpact=null;
      if(baselineFile&&currentResultFile&&changedFilesFile){
        const changedFiles=await fs.readFile(changedFilesFile,'utf8').then(content=>content.trim().split('\n').filter(Boolean));
        const baseline=JSON.parse(await fs.readFile(baselineFile,'utf8'));
        const currentResult=JSON.parse(await fs.readFile(currentResultFile,'utf8'));
        const workflowConfig=workflowConfigFile?JSON.parse(await fs.readFile(workflowConfigFile,'utf8')):null;
        const journeyConfig=null; // We don't have journey config file arg for simplicity; we could add --journey-config but we'll skip for now
        behavioralImpact=await buildBehavioralImpactMap({
          changedFiles,
          baseline,
          currentResult,
          workflowConfig,
          journeyConfig,
          evidenceDir:evidenceDir,
          publicKeys
        });
      }

      // Load causal bridge if provided
      let causalBridge=null;
      if(causalBridgeFile){
        try {
          const causalBridgeData=await fs.readFile(causalBridgeFile,'utf8');
          causalBridge=JSON.parse(causalBridgeData);
          // Light validation: ensure it has the expected structure for refutation
          if (causalBridge && typeof causalBridge === 'object' &&
              causalBridge.comparison && typeof causalBridge.comparison === 'object' &&
              typeof causalBridge.comparison.changedOutcome === 'boolean') {
            // Valid structure
          } else {
            // Invalid structure; treat as not provided
            causalBridge = null;
          }
        } catch (err) {
          throw new Error(`Failed to load causal bridge from ${causalBridgeFile}: ${err.message}`);
        }
      }

      // Load critical workflow proof if provided
      let criticalWorkflowProof=null;
      if(criticalWorkflowProofFile){
        try {
          const criticalWorkflowProofData=await fs.readFile(criticalWorkflowProofFile,'utf8');
          criticalWorkflowProof=JSON.parse(criticalWorkflowProofData);
          // Verify the critical workflow proof if public keys are available
          if (publicKeys !== null) {
            const verification = verifyCriticalWorkflowProof(criticalWorkflowProof, {publicKeys});
            if (!verification.valid || !verification.authenticated) {
              // Invalid or unauthenticated proof; treat as not provided
              criticalWorkflowProof = null;
            }
          }
          // If publicKeys is null, we cannot verify; we'll use it as is (but note: this may be insecure)
          // However, if no public keys are provided, we cannot verify any signature, so we treat it as unverified.
          // The user must trust it.
        } catch (err) {
          throw new Error(`Failed to load critical workflow proof from ${criticalWorkflowProofFile}: ${err.message}`);
        }
      }

      // Build investigation artifact
      const investigation=await buildInvestigation({
        question,
        evidenceBundle:evidenceResult,
        behavioralImpact,
        causalBridge,
        criticalWorkflowProof
      });

      // Output
      await fs.writeFile(outputFile,JSON.stringify(investigation,null,2)+'\n');
      console.log(JSON.stringify({success:true,output:outputFile,investigation},null,2));
      return 0;
    }
    if(action==='pack'){
      const subaction=process.argv[4];
      if(subaction==='create'){
        const evidenceDir=arg("--evidence-dir");
        if(!evidenceDir)throw new Error("Missing --evidence-dir");
        const outputDir=arg("--output")||path.join(evidenceDir,"proof-pack");
        let additionalArtifacts=null;
        const additionalArtifactsFile=arg("--additional-artifacts");
        if(additionalArtifactsFile){
          try{
            additionalArtifacts=JSON.parse(await fs.readFile(additionalArtifactsFile,"utf8"));
          }catch(err){
            throw new Error("Failed to parse --additional-artifacts JSON: "+err.message);
          }
        }
        const proofPack=await createProofPack(evidenceDir,{additionalArtifacts});
        await writeProofPack(proofPack,outputDir);
        console.log(JSON.stringify({success:true,outputDir,proofPack},null,2));
        return 0;
      }
      if(subaction==='verify'){
        const packDir=arg("--pack");
        if(!packDir)throw new Error("Missing --pack");
        const proofPack=await readProofPack(packDir);
        const requireSignature=process.argv.includes("--require-signature");
        const verification=await verifyProofPack(proofPack,{requireSignature});
        console.log(JSON.stringify(verification,null,2));
        return verification.valid?0:1;
      }
      if(subaction==='info'){
        const packDir=arg("--pack");
        if(!packDir)throw new Error("Missing --pack");
        const proofPack=await readProofPack(packDir);
        console.log(JSON.stringify(proofPack,null,2));
        return 0;
      }
    }

  }
  if(command==='behavior'){
    const subaction=process.argv[3];
    if(subaction==='impact'){
      // Check for help
      if(process.argv.includes('--help') || process.argv.includes('-h')){
        console.log(`
        Usage: witness behavior impact --changed-files <file> --baseline <file> --current-result <file> [options]

        Options:
          --changed-files <file>   Required. Path to a file containing newline-separated list of changed file paths.
          --baseline <file>        Required. Path to a regression memory snapshot (v1) representing the pre-change state.
          --current-result <file>  Required. Path to a scan result representing the post-change state.
          --workflow-config <file> Optional. Critical workflow configuration to assess workflow-specific impacts.
          --journey-config <file>  Optional. Journey configuration to assess journey-specific impacts.
          --evidence-dir <dir>     Optional. Path to an evidence bundle for validation (if available).
          --output <file>          Optional. Output file path (default: ./behavioral-impact-map.json).
        `);
        return 0;
      }

      const changedFilesFile=arg('--changed-files');
      if(!changedFilesFile)throw new Error('behavior impact requires --changed-files <file>');
      const changedFiles=await fs.readFile(changedFilesFile,'utf8').then(content=>content.trim().split('\n').filter(Boolean));
      const baselineFile=arg('--baseline');
      if(!baselineFile)throw new Error('behavior impact requires --baseline <regression-memory.json>');
      const baseline=JSON.parse(await fs.readFile(baselineFile,'utf8'));
      const currentResultFile=arg('--current-result');
      if(!currentResultFile)throw new Error('behavior impact requires --current-result <scan-result.json>');
      const currentResult=JSON.parse(await fs.readFile(currentResultFile,'utf8'));
      const workflowConfigFile=arg('--workflow-config');
      const workflowConfig=workflowConfigFile?JSON.parse(await fs.readFile(workflowConfigFile,'utf8')):null;
      const journeyConfigFile=arg('--journey-config');
      const journeyConfig=journeyConfigFile?JSON.parse(await fs.readFile(journeyConfigFile,'utf8')):null;
      const evidenceDir=arg('--evidence-dir');
      const outputFile=arg('--output','./behavioral-impact-map.json');
      const impactMap=await buildBehavioralImpactMap({
        changedFiles,
        baseline,
        currentResult,
        workflowConfig,
        journeyConfig,
        evidenceDir:evidenceDir||undefined
      });
      await fs.writeFile(outputFile,JSON.stringify(impactMap,null,2));
      console.log(JSON.stringify({success:true,outputFile,impactMap},null,2));
      return 0;
    }
    help(); return 2;
  }
  if(command==='gate'){
    const resultFile=arg('--result'); if(!resultFile)throw new Error('Missing --result');
    const result=JSON.parse(await fs.readFile(resultFile,'utf8'));
    const minRaw=arg('--min-route-coverage',null); const minRouteCoverage=minRaw===null?null:Number(minRaw);
    const strict=process.argv.includes('--strict');
    const decisionProofPath=arg('--decision-proof',null);
    const decisionSigner=decisionProofPath
      ? await loadReleaseDecisionSigner({
          filePath:arg('--decision-signing-key',null),
          kid:arg('--decision-signing-key-id',null)
        })
      : null;
    const enforcement=await evaluateReleaseEnforcement(result,{
      strict,
      failOnMedium:process.argv.includes('--fail-on-medium'),
      minRouteCoverage:Number.isFinite(minRouteCoverage)?minRouteCoverage:null,
      licenseFile:arg('--license',null),
      publicKeyFile:arg('--license-public-key',null),
      repoPath:arg('--repo',process.cwd()),
      repoUrl:arg('--repo-url',null),
      decisionProofFile:decisionProofPath,
      decisionSigner
    });
    console.log(JSON.stringify(enforcement,null,2));
    return releaseEnforcementExitCode(enforcement,{strict});
  }
  help(); return 2;
}
main().then(code=>process.exit(code)).catch(error=>{
  if (error instanceof WitnessLicenseError) {
    if (error.code === 'LICENSE_FEATURE_NOT_ENTITLED') {
      const missing = new Set(Array.isArray(error.details?.missingFeatures) ? error.details.missingFeatures : []);
      const subject = missing.has('strict-release-gate')
        ? 'Enterprise Strict Release Gate'
        : missing.has('evidence-dashboard') && missing.has('multi-persona-collision')
          ? 'The Evidence Dashboard/Collision detection'
          : missing.has('evidence-dashboard')
            ? 'The Evidence Dashboard'
            : 'Collision detection';
      console.error(`[WITNESS NOTICE]: ${subject} is exclusive to the Enterprise Shield plan. Upgrade your shield at witness-engine.com to unlock full visibility.`);
    } else {
      console.error(`[WITNESS ERROR]: License validation failure (Code ${LICENSE_EXIT_CODE}). For urgent manual override or technical support, contact the owner at ${WITNESS_SUPPORT_EMAIL}.`);
      console.error(`WITNESS LICENSE DETAIL [${error.code}]: ${error.message}`);
    }
    console.error(`WITNESS LICENSE AUDIT ${JSON.stringify(createLicenseSupportAuditTuple(error))}`);
    process.exit(LICENSE_EXIT_CODE);
  }
  console.error(`WITNESS ERROR: ${error.message}`);
  process.exit(2);
});