import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore } from '../src/evidence.js';
import { startDashboard } from '../src/dashboard.js';
import crypto from 'node:crypto';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { createLicenseSigningBytes, resolveRepositoryUrl } from '../src/license.js';


async function createDashboardLicense() {
  const {privateKey, publicKey}=crypto.generateKeyPairSync('ed25519');
  const repoUrl=await resolveRepositoryUrl(process.cwd());
  const now=Date.now();
  const envelope={schema:'witness-license.v1',kid:'dashboard-test',payload:{licenseId:'lic_dashboard_test',customerId:'customer_dashboard_test',plan:'enterprise-shield',repoUrl,issuedAt:new Date(now-60_000).toISOString(),notBefore:new Date(now-60_000).toISOString(),expiresAt:new Date(now+86_400_000).toISOString(),features:[...PLAN_FEATURES['enterprise-shield']],status:'active'},signature:''};
  envelope.signature=crypto.sign(null,createLicenseSigningBytes(envelope),privateKey).toString('base64url');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-license-'));
  const licenseFile=path.join(dir,'license.json');
  const publicKeyFile=path.join(dir,'public.pem');
  await fs.writeFile(licenseFile,JSON.stringify(envelope,null,2),{mode:0o600});
  await fs.writeFile(publicKeyFile,publicKey.export({type:'spki',format:'pem'}),{mode:0o600});
  return {dir,licenseFile,publicKeyFile};
}


test('control plane serves dashboard and health endpoint',async()=>{
  const license=await createDashboardLicense();
  const {server}=await startDashboard({host:'127.0.0.1',port:0,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  console.log('Server started on port', port);
  const healthResp = await fetch(`http://127.0.0.1:${port}/api/health`);
  const health = await healthResp.json();
  console.log('Health response:', health);
  assert.equal(health.ok,true); assert.equal(health.product,'WITNESS');
  const page=await fetch(`http://127.0.0.1:${port}/`).then(r=>r.text());
  assert.match(page,/WITNESS Control Plane/);
  server.close();
  await fs.rm(license.dir,{recursive:true,force:true});
});


test('evidence dashboard lists and verifies existing run artifacts without mutation',async()=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-'));
  const license=await createDashboardLicense();
  const runDir=path.join(workspace,'runs','demo-run-1');
  const store=await createEvidenceStore(runDir,{runId:'run-demo-1',startUrl:'http://example.test'});
  await store.append('scan.started',{mode:'full'});
  await store.append('finding.confirmed',{code:'JOURNEY-001'});
  const resultJson=JSON.stringify({
    schema:'witness-scan.v5',runId:'run-demo-1',mode:'full',
    authorization:{authorized:true,target:{origin:'http://example.test'}},
    personas:['guest'],summary:{
      pagesVisited:2,statesObserved:3,actionsInventoried:4,safeActionsExecuted:1,
      confirmedFindings:1,businessTruthChecks:0,businessTruthContradictions:0,
      high:0,medium:1,low:0,blocked:[]
    },findings:[{
      code:'JOURNEY-001',severity:'medium',confidence:'confirmed',
      title:'Safe navigation does not cleanly support user re-entry',
      page:'/dashboard',persona:'guest',evidence:{marker:true}
    }]
  },null,2);
  await fs.writeFile(path.join(runDir,'result.json'),resultJson);
  await store.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});
  await fs.writeFile(path.join(runDir,'report.html'),'<h1>report</h1>');

  const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  try{
    const page=await fetch(`http://127.0.0.1:${port}/evidence`).then(r=>r.text());
    assert.match(page,/WITNESS Evidence Dashboard/);

    const runs=await fetch(`http://127.0.0.1:${port}/api/evidence/runs`).then(r=>r.json());
    assert.equal(runs.length,1);
    assert.equal(runs[0].runId,'run-demo-1');
    assert.equal(runs[0].summary.confirmedFindings,1);

    const detail=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1`).then(r=>r.json());
    assert.equal(detail.result.runId,'run-demo-1');
    assert.ok(detail.artifacts.includes('evidence.jsonl'));

    const timeline=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/timeline`).then(r=>r.json());
    assert.equal(timeline.length,2);
    assert.equal(timeline[1].type,'finding.confirmed');

    const verify=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/verify`).then(r=>r.json());
    assert.equal(verify.valid,true);
    assert.equal(verify.entries.length,2);

    const artifact=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/artifact?name=result.json`);
    assert.equal(artifact.status,200);
    assert.match(await artifact.text(),/JOURNEY-001/);

    const traversal=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/artifact?name=..%2Fresult.json`);
    assert.equal(traversal.status,400);
  } finally {
    server.close();
    await fs.rm(license.dir,{recursive:true,force:true});
    await fs.rm(workspace,{recursive:true,force:true});
  }
});


test('evidence dashboard shows empty state when no runs exist',async()=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-empty-'));
  const runsDir=path.join(workspace,'runs');
  await fs.mkdir(runsDir, { recursive: true });
  const license=await createDashboardLicense();
  const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  try{
    const page=await fetch(`http://127.0.0.1:${port}/evidence`).then(r=>r.text());
    assert.match(page,/WITNESS Evidence Dashboard/);
    // Check for the empty state message with link
    assert.match(page,/No local runs found. <a href="\/get-started">Run your first scan to see evidence here.<\/a>/);
    // Also check the API returns empty runs
    const runs=await fetch(`http://127.0.0.1:${port}/api/evidence/runs`).then(r=>r.json());
    assert.deepEqual(runs,[]);
  } finally {
    server.close();
    await fs.rm(license.dir,{recursive:true,force:true});
    await fs.rm(workspace,{recursive:true,force:true});
  }
});

test('evidence dashboard displays behavioral impact map and causal evidence bridge artifacts with proper handling',async()=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-artifacts-'));
  const license=await createDashboardLicense();
  const runDir=path.join(workspace,'runs','demo-run-artifacts');
  const store=await createEvidenceStore(runDir,{runId:'run-demo-artifacts',startUrl:'http://example.test'});
  await store.append('scan.started',{mode:'full'});
  await store.append('finding.confirmed',{code:'JOURNEY-001'});

  // Create valid behavioral impact map and causal evidence bridge artifacts
  const behavioralImpact={schema:'witness-behavioral-impact-map.v1',runId:'run-demo-artifacts',impactScore:0.75,affectedPersonas:[{persona:'admin',impact:0.9},{persona:'guest',impact:0.6}],recommendations:[{action:'increase-authentication',priority:'high'}],metadata:{computedAt:new Date().toISOString()}};
  const causalBridge={schema:'witness-causal-evidence-bridge.v1',runId:'run-demo-artifacts',causalLinks:[{source:'JOURNEY-001',target:'BUSINESS-IMPACT-001',strength:0.8,description:'Confirmed finding leads to business impact via session hijacking'}],businessImpact:{potentialLoss:150000,likelihood:0.3,severity:'high'},confidence:'high'};
  await fs.writeFile(path.join(runDir,'behavioral-impact-map.json'),JSON.stringify(behavioralImpact,null,2));
  await fs.writeFile(path.join(runDir,'causal-evidence-bridge.json'),JSON.stringify(causalBridge,null,2));

  const resultJson=JSON.stringify({
    schema:'witness-scan.v5',runId:'run-demo-artifacts',mode:'full',
    authorization:{authorized:true,target:{origin:'http://example.test'}},
    personas:['guest'],summary:{
      pagesVisited:2,statesObserved:3,actionsInventoried:4,safeActionsExecuted:1,
      confirmedFindings:1,businessTruthChecks:0,businessTruthContradictions:0,
      high:0,medium:1,low:0,blocked:[]
    },findings:[{
      code:'JOURNEY-001',severity:'medium',confidence:'confirmed',
      title:'Safe navigation does not cleanly support user re-entry',
      page:'/dashboard',persona:'guest',evidence:{marker:true}
    }]
  },null,2);
  await fs.writeFile(path.join(runDir,'result.json'),resultJson);
  await store.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});
  await fs.writeFile(path.join(runDir,'report.html'),'<h1>report</h1>');

  const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  try{
    const page=await fetch(`http://127.0.0.1:${port}/evidence`).then(r=>r.text());
    assert.match(page,/WITNESS Evidence Dashboard/);

    const detail=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-artifacts`).then(r=>r.json());
    assert.equal(detail.result.runId,'run-demo-artifacts');
    assert.ok(detail.artifacts.includes('behavioral-impact-map.json'));
    assert.ok(detail.artifacts.includes('causal-evidence-bridge.json'));

    // Verify the dashboard renders the artifacts correctly
    const dashboardHTML=await fetch(`http://127.0.0.1:${port}/evidence?run=demo-run-artifacts`).then(r=>r.text());
    // Check that the behavioral impact map is displayed (escaped JSON)
    assert.match(dashboardHTML,/<h2>Behavioral Impact Map<\/h2><pre>{/); // JSON starts with { after the <pre> tag
    // Better: check for the schema property escaped
    assert.match(dashboardHTML,/&quot;schema&quot;\s*:\s*&quot;witness-behavioral-impact-map.v1&quot;/);
    assert.match(dashboardHTML,/&quot;impactScore&quot;\s*:\s*0\.75/);
    // Check that the causal evidence bridge is displayed
    assert.match(dashboardHTML,/<h2>Causal Evidence Bridge<\/h2><pre>/);
    assert.match(dashboardHTML,/&quot;schema&quot;\s*:\s*&quot;witness-causal-evidence-bridge.v1&quot;/);
    assert.match(dashboardHTML,/&quot;confidence&quot;\s*:\s*&quot;high&quot;/);

    // Test missing artifacts: remove one and ensure "Not recorded." appears
    await fs.rm(path.join(runDir,'behavioral-impact-map.json'));
    const dashboardHTML2=await fetch(`http://127.0.0.1:${port}/evidence?run=demo-run-artifacts`).then(r=>r.text());
    assert.match(dashboardHTML2,/<h2>Behavioral Impact Map<\/h2><p class="muted">Not recorded.<\/p>/);
    // The causal bridge should still be present
    assert.match(dashboardHTML2,/<h2>Causal Evidence Bridge<\/h2><pre>/);
    assert.match(dashboardHTML2,/&quot;schema&quot;\s*:\s*&quot;witness-causal-evidence-bridge.v1&quot;/);

    // Test malformed JSON: write invalid JSON and ensure "Not recorded."
    await fs.writeFile(path.join(runDir,'behavioral-impact-map.json'), '{ invalid json');
    const dashboardHTML3=await fetch(`http://127.0.0.1:${port}/evidence?run=demo-run-artifacts`).then(r=>r.text());
    assert.match(dashboardHTML3,/<h2>Behavioral Impact Map<\/h2><p class="muted">Not recorded.<\/p>/);
    // Causal bridge still valid
    assert.match(dashboardHTML3,/<h2>Causal Evidence Bridge<\/h2><pre>/);

    // Test HTML escaping: if artifact contains HTML, it should be escaped
    const malicious={schema:'witness-behavioral-impact-map.v1',impactScore:0.5,note:'<script>alert(1)</script>'};
    await fs.writeFile(path.join(runDir,'behavioral-impact-map.json'),JSON.stringify(malicious,null,2));
    const dashboardHTML4=await fetch(`http://127.0.0.1:${port}/evidence?run=demo-run-artifacts`).then(r=>r.text());
    assert.match(dashboardHTML4,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(dashboardHTML4,/<script>/);

    // Ensure existing dashboard sections still present
    assert.match(dashboardHTML4,/WITNESS Evidence Dashboard/);
    assert.match(dashboardHTML4,/Confirmed findings/);
    assert.match(dashboardHTML4,/Business Truth/);
    assert.match(dashboardHTML4,/Persona collisions/);
    assert.match(dashboardHTML4,/Sentinel & change impact/);
    assert.match(dashboardHTML4,/Evidence timeline/);
    assert.match(dashboardHTML4,/Integrity verification/);

    // Verify that artifacts are confined to the run directory (path traversal blocked)
    const traversal=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-artifacts/artifact?name=..%2Fetc%2Fpasswd`);
    assert.equal(traversal.status,400);
  } finally {
    server.close();
    await fs.rm(license.dir,{recursive:true,force:true});
    await fs.rm(workspace,{recursive:true,force:true});
  }
});
test('evidence dashboard shows correlation section when behavioral impact map present',async()=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-correlation-simple-'));
  const license=await createDashboardLicense();
  const runDir=path.join(workspace,'runs','demo-run-simple');
  const store=await createEvidenceStore(runDir,{runId:'run-demo-simple',startUrl:'http://example.test'});
  await store.append('scan.started',{mode:'full'});
  await store.append('finding.confirmed',{code:'JOURNEY-001'});

  const behavioralImpact={schema:'witness-behavioral-impact-map.v1',runId:'run-demo-simple',impactScore:0.5};
  await fs.writeFile(path.join(runDir,'behavioral-impact-map.json'),JSON.stringify(behavioralImpact,null,2));
  await fs.writeFile(path.join(runDir,'causal-evidence-bridge.json'),JSON.stringify({schema:'witness-causal-evidence-bridge.v1'},null,2));
  await fs.writeFile(path.join(runDir,'persona-collisions.json'),JSON.stringify({schema:'witness-persona-collisions.v1'},null,2));

  const resultJson=JSON.stringify({schema:'witness-scan.v5',runId:'run-demo-simple',mode:'full',authorization:{authorized:true,target:{origin:'http://example.test'}},personas:['guest'],summary:{pagesVisited:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:1,confirmedFindings:1,businessTruthChecks:0,businessTruthContradictions:0,high:0,medium:0,low:0,blocked:[]},findings:[{code:'JOURNEY-001',severity:'medium',confidence:'confirmed',title:'Test',page:'/',persona:'guest',evidence:{}}]});
  await fs.writeFile(path.join(runDir,'result.json'),resultJson);
  await store.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});
  await fs.writeFile(path.join(runDir,'report.html'),'<h1>report</h1>');

  const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  try{
    const dashboardHTML=await fetch(`http://127.0.0.1:${port}/evidence?run=demo-run-simple`).then(r=>r.text());
    assert.match(dashboardHTML,/<h2>Evidence Correlation<\/h2>/);
    assert.match(dashboardHTML,/run-demo-simple/);
  } finally {
    server.close();
    await fs.rm(license.dir,{recursive:true,force:true});
    await fs.rm(workspace,{recursive:true,force:true});
  }
});

test('evidence dashboard correlation section displays relationship information when present',async()=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-correlation-relationships-'));
  const license=await createDashboardLicense();
  const runDir=path.join(workspace,'runs','demo-run-relationships');
  const store=await createEvidenceStore(runDir,{runId:'run-demo-relationships',startUrl:'http://example.test'});
  await store.append('scan.started',{mode:'full'});
  await store.append('finding.confirmed',{code:'JOURNEY-001'});

  // Create behavioral impact map with relationships
  const behavioralImpact={
    schema:'witness-behavioral-impact-map.v1',
    runId:'run-demo-relationships',
    impactScore:0.75,
    impactClaims:[
      {
        type:'critical workflow regression',
        component:'login.workflow.step1',
        impact:'Login workflow step 1 shows timing anomaly',
        evidence:{},
        confidence:'confirmed',
        validationStatus:'passed',
        relationships:[
          {
            type:'supports',
            evidenceType:'critical-workflow-proof',
            evidenceHash:'0eaa32183cf1556ad580a45782b3973f39257502177ac1bb18fe00795ff3bf6e'
          }
        ]
      },
      {
        type:'signal impact: auth',
        component:'authentication flow',
        impact:'Auth signal change affecting authentication flow',
        evidence:{},
        confidence:'unknown',
        validationStatus:'pending',
        relationships:[]
      }
    ],
    summary:{
      totalClaims:2,
      confirmed:1,
      likely:0,
      unknown:1,
      validationPending:1
    },
    missingCoverage:[],
    recommendedTests:[],
    designPrinciples:[
      'evidence before inference',
      'authorization before deep inspection',
      'safe exploration before destructive action',
      'deterministic gate before optional AI interpretation'
    ]
  };

  await fs.writeFile(path.join(runDir,'behavioral-impact-map.json'),JSON.stringify(behavioralImpact,null,2));
  await fs.writeFile(path.join(runDir,'causal-evidence-bridge.json'),JSON.stringify({schema:'witness-causal-evidence-bridge.v1'},null,2));
  await fs.writeFile(path.join(runDir,'persona-collisions.json'),JSON.stringify({schema:'witness-persona-collisions.v1'},null,2));

  const resultJson=JSON.stringify({schema:'witness-scan.v5',runId:'run-demo-relationships',mode:'full',authorization:{authorized:true,target:{origin:'http://example.test'}},personas:['guest'],summary:{pagesVisited:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:1,confirmedFindings:1,businessTruthChecks:0,businessTruthContradictions:0,high:0,medium:0,low:0,blocked:[]},findings:[{code:'JOURNEY-001',severity:'medium',confidence:'confirmed',title:'Test',page:'/',persona:'guest',evidence:{}}]});
  await fs.writeFile(path.join(runDir,'result.json'),resultJson);
  await store.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});
  await fs.writeFile(path.join(runDir,'report.html'),'<h1>report</h1>');

  const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  try{
    const dashboardHTML=await fetch(`http://127.0.0.1:${port}/evidence?run=demo-run-relationships`).then(r=>r.text());
    assert.match(dashboardHTML,/<h2>Evidence Correlation<\/h2>/);

    // Check that relationship information is present in the correlation section
    // Look for the behavioralImpactRelationships object in the escJson output
    // Note: escJson escapes quotes as &quot; for safe HTML inclusion
    assert.match(dashboardHTML,/&quot;totalWithRelationships&quot;\s*:\s*1/);
    assert.match(dashboardHTML,/&quot;sampleRelationships&quot;/);
    assert.match(dashboardHTML,/&quot;component&quot;\s*:\s*&quot;login\.workflow\.step1&quot;/);
    assert.match(dashboardHTML,/&quot;type&quot;\s*:\s*&quot;supports&quot;/);
    assert.match(dashboardHTML,/&quot;evidenceType&quot;\s*:\s*&quot;critical-workflow-proof&quot;/);
    assert.match(dashboardHTML,/&quot;evidenceHash&quot;\s*:\s*&quot;0eaa32183cf1556ad580a45782b3973f39257502177ac1bb18fe00795ff3bf6e&quot;/);
  } finally {
    server.close();
    await fs.rm(license.dir,{recursive:true,force:true});
    await fs.rm(workspace,{recursive:true,force:true});
  }
});