import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import { createEvidenceStore } from '../src/evidence.js';
import crypto from 'node:crypto';

const execFileAsync=promisify(execFile);
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const CLI=path.join(ROOT,'bin','witness.js');

function appInput(){
  return {
    applicationId:'app-report-cli-001',
    name:'Report CLI Target',
    domain:'ecommerce',
    framework:'Static HTML + Vanilla JavaScript',
    frontendArchitecture:'client-side navigation',
    backendArchitecture:'read-only API-backed',
    repositoryShape:'single repository',
    authenticationModel:'manual-auth where required',
    personas:['guest'],
    criticalWorkflows:[{id:'checkout-review',name:'Checkout review',risk:'high'}],
    environment:{type:'staging',baseUrl:'https://staging.example.test'},
    authorization:{mode:'customer-authorized',authorizedBy:'security@example.test',scopeReference:'AUTH-REPORT-CLI-001'},
    allowedTestScope:{observations:['navigation','network-observation','evidence-capture'],notes:'No mutation.'},
    forbiddenActions:['purchase','refund','delete'],
    expectedCapabilities:['full-scan','replay','business-truth'],
    knownLimitations:[]
  };
}

test('proof report CLI builds and verifies a complete PoV report', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-report-cli-'));
  try {
    const input = path.join(dir, 'application-input.json');
    const card = path.join(dir, 'application-card.json');
    const engagementInput = path.join(dir, 'engagement-input.json');
    const engagement = path.join(dir, 'engagement.json');
    const bundle = path.join(dir, 'bundle');
    const valueInput = path.join(dir, 'value-input.json');
    const valueProof = path.join(dir, 'value-proof.json');
    const report = path.join(dir, 'report.json');
    const publicKeyFile = path.join(dir, 'evidence-public-key.pem');

    await fs.mkdir(bundle, { recursive: true });
    await fs.writeFile(input, JSON.stringify(appInput(), null, 2));
    await fs.writeFile(engagementInput, JSON.stringify({
      engagementId: 'pov-report-cli-001',
      criticalWorkflowId: 'checkout-review',
      objective: 'Determine whether WITNESS can reproduce a checkout review regression.',
      baseline: { investigationMinutes: 180, engineersInvolved: 2, reproducible: false, evidenceReference: 'baseline.md' },
      witnessRuns: [{ runId: 'run-report-cli-001', repositoryHead: 'abc123', bundleReference: 'run-001', resultStatus: 'FINDINGS_PRESENT' }],
      outcome: { status: 'PENDING', customerConfirmed: false, evidenceReferences: ['run-001/result.json'] },
      commercial: { plan: 'pro', priceUsd: 499, decision: 'PENDING' }
    }, null, 2));

    // Generate a key pair for evidence publisher signatures
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    await fs.writeFile(publicKeyFile, publicKey.export({ type: 'spki', format: 'pem' }));

    // Create the result.json file in the bundle
    const resultJson = {
      schema: 'witness-scan.v5',
      runId: 'run-report-cli-001',
      repository: { head: 'abc123' },
      summary: { confirmedFindings: 1, high: 0, medium: 1, low: 0, pagesVisited: 10, actionsInventoried: 20, safeActionsExecuted: 8, businessTruthChecks: 0, businessTruthContradictions: 0 }
    };
    await fs.writeFile(path.join(bundle, 'result.json'), JSON.stringify(resultJson, null, 2));

    // Create an evidence store with the generated signer
    const signer = {
      kid: 'test-key-1',
      sign: (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')
    };
    const store = await createEvidenceStore(bundle, { runId: 'run-report-cli-001' }, { publisherSigner: signer });
    // No entries to append; we just finalize with the result hash
    const resultBuf = await fs.readFile(path.join(bundle, 'result.json'));
    const resultHash = crypto.createHash('sha256').update(resultBuf).digest('hex');
    await store.finalize({ resultSha256: resultHash });

    await fs.writeFile(valueInput, JSON.stringify({
      customerConfirmed: false,
      outcomeType: 'regression-investigation',
      problemReference: 'INC-REPORT-CLI-1',
      baselineInvestigationMinutes: 180,
      witnessInvestigationMinutes: 45,
      engineeringHourlyRateUsd: 100
    }, null, 2));

    await execFileAsync(process.execPath, [CLI, 'proof', 'application', 'init', '--input', input, '--output', card], { cwd: ROOT });
    await execFileAsync(process.execPath, [CLI, 'proof', 'engagement', 'init', '--application-card', card, '--input', engagementInput, '--output', engagement], { cwd: ROOT });
    await execFileAsync(process.execPath, [CLI, 'value', 'proof', '--bundle', bundle, '--outcome', valueInput, '--plan', 'pro', '--output', valueProof, '--evidence-public-key', publicKeyFile], { cwd: ROOT });
    await execFileAsync(process.execPath, [CLI, 'proof', 'report', 'build', '--application-card', card, '--engagement', engagement, '--value-proof', valueProof, '--output', report], { cwd: ROOT });

    const verification = JSON.parse((await execFileAsync(process.execPath, [CLI, 'proof', 'report', 'verify', '--input', report], { cwd: ROOT })).stdout);
    assert.equal(verification.valid, true);
    const artifact = JSON.parse(await fs.readFile(report, 'utf8'));
    assert.equal(artifact.schema, 'witness-proof-report.v1');
    assert.equal(artifact.status, 'READY_FOR_REVIEW');
    assert.equal(artifact.valueProof.status, 'READY_FOR_CUSTOMER_REVIEW');
    assert.equal(artifact.commercial.priceUsd, 499);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('proof report CLI rejects tampering',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-report-cli-tamper-'));
  try{
    const input=path.join(dir,'application-input.json');
    const card=path.join(dir,'application-card.json');
    const engagementInput=path.join(dir,'engagement-input.json');
    const engagement=path.join(dir,'engagement.json');
    const report=path.join(dir,'report.json');

    await fs.writeFile(input,JSON.stringify(appInput()));
    await fs.writeFile(engagementInput,JSON.stringify({
      engagementId:'pov-report-cli-tamper',
      criticalWorkflowId:'checkout-review',
      objective:'Test report tampering detection.',
      baseline:{},
      witnessRuns:[{runId:'run-tamper',resultStatus:'FINDINGS_PRESENT'}],
      outcome:{status:'PENDING',customerConfirmed:false,evidenceReferences:[]},
      commercial:{plan:'pro',priceUsd:499,decision:'PENDING'}
    }));

    await execFileAsync(process.execPath,[CLI,'proof','application','init','--input',input,'--output',card],{cwd:ROOT});
    await execFileAsync(process.execPath,[CLI,'proof','engagement','init','--application-card',card,'--input',engagementInput,'--output',engagement],{cwd:ROOT});
    await execFileAsync(process.execPath,[CLI,'proof','report','build','--application-card',card,'--engagement',engagement,'--output',report],{cwd:ROOT});

    const parsed=JSON.parse(await fs.readFile(report,'utf8'));
    parsed.commercial.priceUsd=1;
    await fs.writeFile(report,JSON.stringify(parsed,null,2));

    await assert.rejects(
      execFileAsync(process.execPath,[CLI,'proof','report','verify','--input',report],{cwd:ROOT}),
      error=>error.code===11
    );
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});
