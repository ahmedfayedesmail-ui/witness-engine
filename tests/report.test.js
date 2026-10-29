import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildReport } from '../src/report.js';

test('behavioral audit report exposes executive verdict, evidence scope and reproducibility', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-report-'));
  const result={
    schema:'witness-scan.v5',
    runId:'audit-test-1',
    mode:'full',
    startUrl:'https://example.test',
    browserRuntime:'playwright',
    personas:['guest'],
    authorization:{authorized:true},
    license:{plan:'Pro'},
    summary:{
      personasExecuted:1,
      pagesVisited:3,
      statesObserved:2,
      actionsInventoried:4,
      safeActionsExecuted:5,
      confirmedFindings:1,
      businessTruthChecks:2,
      businessTruthContradictions:0
    },
    repository:{root:'/repo',scannedFiles:10,routes:['/'],api:[],roles:[],states:[]},
    findings:[{
      code:'BEHAVIOR-001',
      severity:'medium',
      confidence:'observed',
      title:'Observed behavior changed',
      page:'https://example.test/checkout',
      persona:'guest',
      evidence:{screenshot:'screenshots/one.png',reproduction:{replay:['Open checkout','Submit form']}}
    }],
    businessTruth:[],
    baseline:{status:'REVIEW'},
    coverage:{schema:'witness-coverage.v1'},
    memory:{timeline:{entries:[]}},
    sentinel:{gate:{status:'REVIEW'},risk:{riskBand:'medium',riskScore:40},unknowns:[]},
    graph:{nodes:[],edges:[]},
    contracts:[]
  };

  const html=await buildReport(result,dir);
  const written=await fs.readFile(path.join(dir,'report.html'),'utf8');

  assert.equal(html,written);
  assert.match(html,/Behavioral Audit/);
  assert.match(html,/Executive Verdict/);
  assert.match(html, /REVIEW/);
  assert.match(html,/Evidence at a glance/);
  assert.match(html,/Scope &amp; authorization/);
  assert.match(html,/BEHAVIOR-001/);
  assert.match(html,/Independent verification/);
  assert.match(html,/manifest\.json/);
  assert.match(html,/screenshots\/one\.png/);

  await fs.rm(dir,{recursive:true,force:true});
});

test('behavioral audit report returns PASS only when no confirmed findings or contradictions are present', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-report-pass-'));
  const result={
    schema:'witness-scan.v5',
    runId:'audit-test-pass',
    mode:'focus',
    summary:{pagesVisited:1,confirmedFindings:0,businessTruthContradictions:0},
    personas:[],
    findings:[],
    coverage:null,
    graph:{nodes:[],edges:[]},
    contracts:[]
  };
  const html=await buildReport(result,dir);
  assert.match(html, /PASS/);
  await fs.rm(dir,{recursive:true,force:true});
});

test('report shows business-truth scope warnings, escaped', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-report-scope-'));
  const result={
    schema:'witness-scan.v5',runId:'scope-warning-1',mode:'full',startUrl:'https://example.test',personas:['guest'],
    authorization:{authorized:true},summary:{businessTruthChecks:1,businessTruthContradictions:0},findings:[],
    businessTruth:[],graph:{nodes:[],edges:[]},contracts:[],
    businessTruthWarnings:[{code:'BUSINESS-TRUTH-SCOPE-UNBOUNDED',checkId:'<x>',message:'Business-truth check "<x>" has no when.pathPattern.'}]
  };
  const html=await buildReport(result,dir);
  assert.match(html,/Scope warning:/);
  assert.match(html,/check &quot;&lt;x&gt;&quot; has no when\.pathPattern/);
  assert.doesNotMatch(html,/check "<x>"/);

  const quiet=await buildReport({...result,runId:'scope-warning-2',businessTruthWarnings:[]},dir);
  assert.doesNotMatch(quiet,/Scope warning:/);
});

test('business-truth checks are listed one per row with verdict, state read, explanation and evidence', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-report-claims-'));
  try{
    const html=await buildReport({runId:'claims-1',summary:{businessTruthChecks:2,businessTruthContradictions:1},
      findings:[{code:'BUSINESS-TRUTH-001',severity:'medium',confidence:'confirmed',title:'Price',page:'https://shop.test/',persona:'guest',evidence:{checkId:'price',screenshot:'evidence/p.png',replayScript:'replay/BUSINESS-TRUTH-001-guest-abc.mjs'}}],
      businessTruth:[
        {checkId:'price',verdict:'CONTRADICTION',browser:{url:'https://shop.test/'},api:{url:'https://shop.test/api/p/1',status:200},state:{assertions:[{path:'data.price',expected:{equals:0.49},observed:1.99,ok:false}]},outcome:{class:'confirmed-contradiction',explanation:'The page claimed success, but the read showed data.price was 1.99.'}},
        {checkId:'shown',verdict:'INCONCLUSIVE',inconclusiveReason:'browser_claim_not_observed',browser:{url:'https://shop.test/'},api:{status:200},state:{assertions:[]},outcome:{class:'inconclusive',explanation:'Nothing to verify: <the page> did not show the claim.'}}
      ]},dir);
    assert.equal((html.match(/<tr class="claim">/g)||[]).length,2);
    assert.match(html,/data\.price: observed 1\.99, expected 0\.49 \(differs\)/);
    assert.match(html,/href="replay\/BUSINESS-TRUTH-001-guest-abc\.mjs">Replay</);
    assert.match(html,/confirmed-contradiction/);
    assert.match(html,/Nothing to verify: &lt;the page&gt; did not show the claim\./);
    assert.match(html,/<th scope="col">Verdict<\/th>/);
    // Without business-truth observations there is no table.
    assert.doesNotMatch(await buildReport({runId:'none',summary:{},businessTruth:[]},dir),/<table class="claims">/);
  }finally{ await fs.rm(dir,{recursive:true,force:true}); }
});
