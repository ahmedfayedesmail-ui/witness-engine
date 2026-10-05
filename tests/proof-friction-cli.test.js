import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const execFileAsync=promisify(execFile);
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const CLI=path.join(ROOT,'bin','witness.js');

function cardInput(){
  return {
    applicationId:'app-friction-cli-001',
    name:'Friction CLI Target',
    domain:'ecommerce',
    framework:'Static HTML',
    frontendArchitecture:'client navigation',
    backendArchitecture:'read-only API',
    repositoryShape:'single repository',
    authenticationModel:'manual auth',
    personas:['guest'],
    criticalWorkflows:[{id:'critical-1',name:'Critical workflow',risk:'high'}],
    environment:{type:'staging',baseUrl:'https://staging.example.test'},
    authorization:{mode:'customer-authorized',authorizedBy:'security@example.test',scopeReference:'AUTH-FRICTION-CLI-1'},
    allowedTestScope:{observations:['navigation','evidence-capture'],notes:'No mutation.'},
    forbiddenActions:['purchase','delete'],
    expectedCapabilities:['full-scan'],
    knownLimitations:[]
  };
}

test('proof friction CLI creates/verifies a bound artifact',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-friction-cli-'));
  try{
    const appInput=path.join(dir,'app.json');
    const card=path.join(dir,'card.json');
    const engagementInput=path.join(dir,'engagement-input.json');
    const engagement=path.join(dir,'engagement.json');
    const frictionInput=path.join(dir,'friction-input.json');
    const friction=path.join(dir,'friction.json');

    await fs.writeFile(appInput,JSON.stringify(cardInput(),null,2));
    await fs.writeFile(engagementInput,JSON.stringify({
      engagementId:'pov-friction-cli-001',
      criticalWorkflowId:'critical-1',
      objective:'Measure setup friction.',
      baseline:{},
      witnessRuns:[{runId:'run-cli',resultStatus:'FINDINGS_PRESENT'}],
      outcome:{status:'PENDING',customerConfirmed:false,evidenceReferences:[]},
      commercial:{plan:'pro',priceUsd:499,decision:'PENDING'}
    },null,2));
    await fs.writeFile(frictionInput,JSON.stringify({
      effortStatus:'BOUNDED',
      customerChangesRequired:false,
      witnessSetupElapsedSeconds:17,
      frictionEvents:[{
        id:'f1',
        source:'WITNESS',
        classification:'WITNESS_DEFECT',
        summary:'A WITNESS setup defect was corrected before the run.',
        witnessRunId:'run-cli',
        resolutionClass:'WITNESS_FIXED'
      }]
    },null,2));

    await execFileAsync(process.execPath,[CLI,'proof','application','init','--input',appInput,'--output',card],{cwd:ROOT});
    await execFileAsync(process.execPath,[CLI,'proof','engagement','init','--application-card',card,'--input',engagementInput,'--output',engagement],{cwd:ROOT});
    await execFileAsync(process.execPath,[CLI,'proof','friction','build','--engagement',engagement,'--input',frictionInput,'--output',friction],{cwd:ROOT});

    const verified=JSON.parse((await execFileAsync(process.execPath,[CLI,'proof','friction','verify','--input',friction],{cwd:ROOT})).stdout);
    assert.equal(verified.valid,true);
    const artifact=JSON.parse(await fs.readFile(friction,'utf8'));
    assert.equal(artifact.schema,'witness-proof-friction.v1');
    assert.equal(artifact.engagementId,'pov-friction-cli-001');
    assert.equal(artifact.commercialReadiness,'CLEAR');
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('proof friction CLI rejects tampering',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-friction-cli-tamper-'));
  try{
    const appInput=path.join(dir,'app.json');
    const card=path.join(dir,'card.json');
    const engagementInput=path.join(dir,'engagement-input.json');
    const engagement=path.join(dir,'engagement.json');
    const frictionInput=path.join(dir,'friction-input.json');
    const friction=path.join(dir,'friction.json');

    await fs.writeFile(appInput,JSON.stringify(cardInput()));
    await fs.writeFile(engagementInput,JSON.stringify({
      engagementId:'pov-friction-cli-tamper',
      criticalWorkflowId:'critical-1',
      objective:'Tamper test.',
      baseline:{},
      witnessRuns:[],
      outcome:{status:'PENDING',customerConfirmed:false,evidenceReferences:[]},
      commercial:{plan:'pro',priceUsd:499,decision:'PENDING'}
    }));
    await fs.writeFile(frictionInput,JSON.stringify({effortStatus:'NOT_MEASURED',customerChangesRequired:false,frictionEvents:[]}));

    await execFileAsync(process.execPath,[CLI,'proof','application','init','--input',appInput,'--output',card],{cwd:ROOT});
    await execFileAsync(process.execPath,[CLI,'proof','engagement','init','--application-card',card,'--input',engagementInput,'--output',engagement],{cwd:ROOT});
    await execFileAsync(process.execPath,[CLI,'proof','friction','build','--engagement',engagement,'--input',frictionInput,'--output',friction],{cwd:ROOT});
    const parsed=JSON.parse(await fs.readFile(friction,'utf8'));
    parsed.effortStatus='EXCESSIVE';
    await fs.writeFile(friction,JSON.stringify(parsed,null,2));
    await assert.rejects(
      execFileAsync(process.execPath,[CLI,'proof','friction','verify','--input',friction],{cwd:ROOT}),
      error=>error.code===11
    );
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});
