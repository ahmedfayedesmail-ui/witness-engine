import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { URL } from 'node:url';
import { generateChallenge, verifyTargetOwnership, writeAuthorization, createLocalAuthorization } from './authorization.js';
import { scanApplication } from './scanner.js';
import { buildReport, REPORT_CSP } from './report.js';
import { doctor } from './doctor.js';
import { listEvidenceRuns, getEvidenceRun, readEvidenceTimeline, verifyEvidenceRun, readEvidenceArtifact, renderEvidenceDashboard } from './evidence-dashboard.js';
import { authorizeFeatures } from './entitlements.js';
import { COMMERCIAL_PLANS } from './commercial-config.js';
import { issueManualOverride } from '../services/license-authority/manual-override.js';

function json(res,status,payload){const body=JSON.stringify(payload);res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(body);}
const MAX_BODY_BYTES=1_000_000;
const JOB_ID=/^[a-z0-9]{1,64}$/;
async function readBody(req){let raw='';let size=0;for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY_BYTES)throw new Error('Request body too large.');raw+=chunk;}return raw?JSON.parse(raw):{};}
// Loopback binding alone does not stop other web pages: DNS rebinding sends a foreign Host,
// and "simple" cross-site POSTs (text/plain, no preflight) send a foreign or missing Origin.
function requestGuard(req,allowedHosts){
  const reqHost=String(req.headers.host||'').toLowerCase();
  if(!allowedHosts.has(reqHost)) return {status:421,error:'Host not allowed for the local control plane.'};
  if(req.method!=='GET'&&req.method!=='HEAD'){
    const origin=req.headers.origin;
    if(origin!==undefined&&!allowedHosts.has(String(origin).toLowerCase().replace(/^http:\/\//,''))) return {status:403,error:'Cross-origin requests are not allowed.'};
    if(String(req.headers['sec-fetch-site']||'').toLowerCase()==='cross-site') return {status:403,error:'Cross-origin requests are not allowed.'};
    if(!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type']||''))) return {status:415,error:'Requests must use Content-Type: application/json.'};
  }
  return null;
}
function safeName(value){return String(value||'run').replace(/[^a-z0-9_-]+/gi,'-').slice(0,80)||'run';}
function html(){return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WITNESS Control Plane</title><style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;background:#f6f7f9;color:#15171a}main{max-width:1000px;margin:0 auto;padding:32px}.card{background:#fff;border:1px solid #ddd;border-radius:16px;padding:20px;margin:16px 0}label{display:block;font-weight:650;margin:10px 0 6px}input,select,textarea{width:100%;box-sizing:border-box;padding:11px;border:1px solid #bbb;border-radius:10px;font:inherit}button{padding:11px 15px;border:1px solid #222;border-radius:10px;background:#171717;color:#fff;font-weight:650;cursor:pointer}button.secondary{background:#fff;color:#171717}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:760px){.grid{grid-template-columns:1fr}}pre{white-space:pre-wrap;word-break:break-word;background:#f3f4f6;border-radius:10px;padding:12px}.muted{color:#666}.ok{color:#146c2e}.bad{color:#9b1c1c}a{color:inherit}</style></head><body><main><h1>WITNESS</h1><p class="muted">Application Truth & Behavior Control Plane — local-first.</p><div class="card"><h2>1. Verify the target</h2><label>Application URL</label><input id="url" placeholder="https://example.com"><label>Method</label><select id="method"><option value="https-file">HTTPS verification file</option><option value="dns-txt">DNS TXT verification</option></select><button onclick="challenge()">Generate ownership challenge</button><pre id="challenge">No challenge yet.</pre><label>Verification token</label><input id="token" placeholder="Token from the challenge"><button onclick="verify()">Verify control & create grant</button></div><div class="card"><h2>2. Run a scan</h2><p class="muted">Deep scanning requires the authorization grant created above. For authenticated roles, use the CLI manual-auth flow so passwords never enter WITNESS.</p><label>Authorization grant JSON</label><textarea id="grant" rows="7" placeholder='Paste the grant JSON here'></textarea><div class="grid"><div><label>Mode</label><select id="mode"><option value="full">Full Scan</option><option value="focus">Focus Scan</option><option value="change">Change Scan</option></select></div><div><label>Focus (optional)</label><input id="focus" placeholder="checkout"></div></div><label>Repository path (optional/local)</label><input id="repo" placeholder="/path/to/repository"><button onclick="scan()">Start safe scan</button><pre id="status">Ready.</pre></div><div class="card"><h2>3. Commercial Plans</h2><pre id="plans">{"free":{"plan":"free","displayName":"Free","priceUsd":0,"priceEgpApprox":0,"unit":"repository","billingInterval":null,"features":["full-scan","auto-generation"],"policy":{"requiresSignedLicense":true,"repositoryVisibility":"public","maxRepositories":1,"maxScans":1,"maxDrafts":1,"collision":false,"evidenceDashboard":false}},"pro":{"plan":"pro","displayName":"Pro","priceUsd":299,"priceEgpApprox":15550,"unit":"repository","billingInterval":"monthly","features":["full-scan","auto-generation"],"policy":{"requiresSignedLicense":true,"repositoryVisibility":"any","collision":false,"evidenceDashboard":false}},"enterprise-shield":{"plan":"enterprise-shield","displayName":"Enterprise Shield","priceUsd":999,"priceEgpApprox":52000,"unit":"repository","billingInterval":"monthly","features":["full-scan","auto-generation","multi-persona-collision","evidence-dashboard","cross-origin-observation"],"policy":{"requiresSignedLicense":true,"repositoryVisibility":"any","collision":true,"evidenceDashboard":true,"crossOriginObservation":true}}}</pre></div><div class="card"><h2>4. System</h2><button class="secondary" onclick="checkHealth()">Run local health check</button><pre id="health">Not checked.</pre></div><div class="card"><h2>4. Owner Commercial Control</h2><p class="muted">Exceptional issuance requires a valid signed Owner authorization grant. The license signing key is not treated as Owner identity.</p><label>Customer ID</label><input id="ownerCustomer" placeholder="customer-support-001"><label>Repository URL</label><input id="ownerRepo" placeholder="https://github.com/OWNER/REPO"><div class="grid"><div><label>Plan</label><select id="ownerPlan"><option value="free">Free</option><option value="pro">Pro</option><option value="enterprise-shield">Enterprise Shield</option></select></div><div><label>Validity</label><input id="ownerExpires" value="+30d" placeholder="+30d or ISO timestamp"></div></div><label><input id="ownerPerpetual" type="checkbox" style="width:auto"> Developer perpetual Enterprise Shield license</label><label>Owner authorization grant</label><textarea id="ownerGrant" rows="8" placeholder="Paste witness-owner-authorization.v1 JSON"></textarea><div style="display:flex;gap:10px;flex-wrap:wrap"><button onclick="issueOwner()">Issue Exceptional License</button><button class="secondary" onclick="issueFree()">Generate Free Lease</button></div><pre id="ownerStatus">Owner control is available only when server-side Authority configuration is present.</pre><div id="ownerDownload"></div></div></main><script>
let currentChallenge=null;
async function api(path,body){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const x=await r.json().catch(()=>({error:'invalid json'}));if(!r.ok)throw new Error(x.error||('HTTP '+r.status));return x;}
async function challenge(){try{const out=await api('/api/challenge',{url:document.querySelector('#url').value,method:document.querySelector('#method').value});currentChallenge=out.challenge;document.querySelector('#challenge').textContent=JSON.stringify(out,null,2);document.querySelector('#token').value=out.challenge.token;}catch(e){document.querySelector('#challenge').textContent='ERROR: '+e.message;}}
async function verify(){try{if(!currentChallenge)throw new Error('Generate a challenge first.');const out=await api('/api/verify',{url:document.querySelector('#url').value,method:document.querySelector('#method').value,challenge:currentChallenge,token:document.querySelector('#token').value});document.querySelector('#status').textContent='OWNERSHIP CHECKED LOCALLY: '+out.verification.origin+'. '+out.nextStep;}catch(e){document.querySelector('#status').textContent='VERIFY ERROR: '+e.message;}}
async function scan(){try{const grant=JSON.parse(document.querySelector('#grant').value);const out=await api('/api/scan',{url:document.querySelector('#url').value,grant,repo:document.querySelector('#repo').value||null,mode:document.querySelector('#mode').value,focus:document.querySelector('#focus').value||null});document.querySelector('#status').textContent='JOB STARTED: '+JSON.stringify(out,null,2);poll(out.jobId);}catch(e){document.querySelector('#status').textContent='SCAN ERROR: '+e.message;}}
async function poll(id){for(let i=0;i<360;i++){await new Promise(r=>setTimeout(r,1000));const r=await fetch('/api/jobs/'+encodeURIComponent(id));const x=await r.json();document.querySelector('#status').textContent=JSON.stringify(x,null,2);if(x.status==='complete'||x.status==='failed')break;}}
async function checkHealth(){const x=await fetch('/api/health').then(r=>r.json());document.querySelector('#health').textContent=JSON.stringify(x,null,2);}
let ownerDownloadUrl=null;async function issueOwner(){try{const ownerAuthorization=JSON.parse(document.querySelector('#ownerGrant').value);const out=await api('/api/owner/issue',{ownerAuthorization,customerId:document.querySelector('#ownerCustomer').value,repoUrl:document.querySelector('#ownerRepo').value,plan:document.querySelector('#ownerPlan').value,expiresAt:document.querySelector('#ownerExpires').value,perpetual:document.querySelector('#ownerPerpetual').checked,free:document.querySelector('#ownerPlan').value==='free'});document.querySelector('#ownerStatus').textContent=JSON.stringify(out.summary,null,2);if(ownerDownloadUrl)URL.revokeObjectURL(ownerDownloadUrl);ownerDownloadUrl=URL.createObjectURL(new Blob([JSON.stringify(out.license,null,2)],{type:'application/json'}));const box=document.querySelector('#ownerDownload');box.innerHTML='';const a=document.createElement('a');a.id='ownerDownloadLink';a.href=ownerDownloadUrl;a.download='license.json';a.textContent='Download license.json';a.style.display='inline-block';a.style.marginTop='10px';a.style.fontWeight='700';box.appendChild(a);}catch(e){document.querySelector('#ownerStatus').textContent='OWNER ERROR: '+e.message;}}
async function issueFree(){document.querySelector('#ownerPlan').value='free';document.querySelector('#ownerPerpetual').checked=false;await issueOwner();}
</script></body></html>`;}

export async function startDashboard({host='127.0.0.1',port=4317,workspace=path.join(os.homedir(),'.witness'),licenseFile=null,licensePublicKeyFile=null,licenseRepoPath=process.cwd(),licenseRepoUrl=null,ownerControl=null}={}){
  if(!['127.0.0.1','localhost','::1'].includes(host)) throw new Error('The local WITNESS control plane only binds to loopback in v0.5.');
  await authorizeFeatures({features:['evidence-dashboard'],licenseFile,publicKeyFile:licensePublicKeyFile,repoPath:licenseRepoPath,repoUrl:licenseRepoUrl});
  await fs.mkdir(workspace,{recursive:true}); await fs.mkdir(path.join(workspace,'jobs'),{recursive:true}); await fs.mkdir(path.join(workspace,'runs'),{recursive:true});
  const jobs=new Map();
  async function persistJob(job){await fs.writeFile(path.join(workspace,'jobs',`${job.id}.json`),JSON.stringify(job,null,2),{mode:0o600});}
  async function startScanJob(body){
    const id=cryptoRandomId(); const job={schema:'witness-job.v1',id,status:'queued',createdAt:new Date().toISOString(),target:body.url,mode:body.mode||'full'}; jobs.set(id,job); await persistJob(job);
    void (async()=>{try{job.status='running';job.startedAt=new Date().toISOString();await persistJob(job);const runDir=path.join(workspace,'runs',`${id}-${safeName(new URL(body.url).hostname)}`);const result=await scanApplication({url:body.url,output:runDir,repo:body.repo||null,mode:body.mode||'full',focus:body.focus||null,personas:body.personas||['auto'],allowSafeActions:true,maxPages:Number(body.maxPages||30),maxActionsPerPage:Number(body.maxActionsPerPage||6),authorization:body.grant,licenseFile:body.licenseFile||licenseFile,licensePublicKeyFile:body.licensePublicKeyFile||licensePublicKeyFile,licenseRepoUrl:body.licenseRepoUrl||null});await buildReport(result,runDir);job.status='complete';job.completedAt=new Date().toISOString();job.runId=result.runId;job.summary=result.summary;job.reportUrl=`/report/${encodeURIComponent(id)}`;job.output=runDir;await persistJob(job);}catch(e){job.status='failed';job.completedAt=new Date().toISOString();job.error=String(e?.message||e);await persistJob(job);}})();
    return job;
  }
  let allowedHosts=new Set();
  const server=http.createServer(async(req,res)=>{
    try{
      const rejected=requestGuard(req,allowedHosts);
      if(rejected){json(res,rejected.status,{error:rejected.error});return;}
      const u=new URL(req.url,`http://${req.headers.host||host}`);
      if(req.method==='GET'&&u.pathname==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html());return;}
      if(req.method==='GET'&&u.pathname==='/api/health'){json(res,200,{ok:true,product:'WITNESS',version:'0.5.0',controlPlane:'loopback-only',ownerControl:Boolean(ownerControl?.authority&&ownerControl?.ownerPublicKeys)});return;}
      if(req.method==='GET'&&u.pathname==='/api/commercial-config'){json(res,200,{schema:'witness-commercial-config.v1',plans:COMMERCIAL_PLANS});return;}
      if(req.method==='GET'&&u.pathname==='/api/doctor'){json(res,200,await doctor());return;}
      if(req.method==='POST'&&u.pathname==='/api/challenge'){const body=await readBody(req);json(res,200,{challenge:generateChallenge(body.url,{method:body.method||'https-file',ttlHours:1})});return;}
      if(req.method==='POST'&&u.pathname==='/api/verify'){const body=await readBody(req);const verification=await verifyTargetOwnership(body.url,{method:body.method||'https-file',token:body.token||null,challenge:body.challenge||null,allowPrivate:Boolean(body.allowPrivate)});json(res,200,{schema:'witness-ownership-check.v1',trust:'local-check-only',grant:null,verification,nextStep:'This local check is not a scan grant. Public-site scans need a grant issued by the WITNESS Authority, which repeats the ownership check itself.'});return;}
      if(req.method==='POST'&&u.pathname==='/api/local-authorize'){const body=await readBody(req);const grant=await createLocalAuthorization({url:body.url,repo:body.repo,ttlHours:Number(body.ttlHours||24)});if(body.output)await writeAuthorization(body.output,grant);json(res,200,{grant});return;}
      if(req.method==='POST'&&u.pathname==='/api/scan'){const body=await readBody(req);const job=await startScanJob(body);json(res,202,{jobId:job.id,status:job.status});return;}
      if(req.method==='POST'&&u.pathname==='/api/owner/issue'){
        if(!ownerControl?.authority||!ownerControl?.ownerPublicKeys){json(res,503,{error:'Owner control is not configured on this deployment.'});return;}
        const body=await readBody(req);
        const result=await issueManualOverride({authority:ownerControl.authority,ownerAuthorization:body.ownerAuthorization,ownerPublicKeys:ownerControl.ownerPublicKeys,customerId:body.customerId,repoUrl:body.repoUrl,plan:body.plan||'free',expiresAt:body.expiresAt,free:Boolean(body.free),perpetual:Boolean(body.perpetual)});
        json(res,200,{summary:{ok:true,billingStatus:result.billingStatus,licenseId:result.licenseId,plan:result.plan,repoUrl:result.repoUrl,expiresAt:result.expiresAt},license:result.license});
        return;
      }
      if(req.method==='GET'&&u.pathname==='/evidence'){
        const runsDir=path.join(workspace,'runs');
        const runs=await listEvidenceRuns(runsDir);
        const requested=u.searchParams.get('run');
        const selectedKey=requested && runs.some(r=>r.id===requested) ? requested : null;
        let selected=null,timeline=[],verification=null,error=null;
        if(requested && !selectedKey) error='Run not found.';
        if(selectedKey){
          try{
            [selected,timeline,verification]=await Promise.all([
              getEvidenceRun(runsDir,selectedKey),
              readEvidenceTimeline(runsDir,selectedKey),
              verifyEvidenceRun(runsDir,selectedKey)
            ]);
          }catch(e){error=String(e?.message||e);}
        }
        res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
        res.end(renderEvidenceDashboard({runs,selected,timeline,verification,error}));
        return;
      }
      if(req.method==='GET'&&u.pathname==='/api/evidence/runs'){json(res,200,await listEvidenceRuns(path.join(workspace,'runs')));return;}
      if(req.method==='GET'&&u.pathname.startsWith('/api/evidence/runs/')){
        const tail=u.pathname.slice('/api/evidence/runs/'.length);
        const parts=tail.split('/').filter(Boolean);
        const runKey=decodeURIComponent(parts.shift()||'');
        if(!runKey){json(res,400,{error:'Missing run identifier.'});return;}
        if(parts.length===0){json(res,200,await getEvidenceRun(path.join(workspace,'runs'),runKey));return;}
        if(parts.length===1&&parts[0]==='timeline'){json(res,200,await readEvidenceTimeline(path.join(workspace,'runs'),runKey));return;}
        if(parts.length===1&&parts[0]==='verify'){json(res,200,await verifyEvidenceRun(path.join(workspace,'runs'),runKey));return;}
        if(parts.length===1&&parts[0]==='artifact'){
          const name=u.searchParams.get('name');
          const artifact=await readEvidenceArtifact(path.join(workspace,'runs'),runKey,name);
          const ext=path.extname(artifact.file).toLowerCase();
          const contentType={'.html':'text/html; charset=utf-8','.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[ext]||'application/octet-stream';
          res.writeHead(200,{'content-type':contentType,'cache-control':'no-store'});
          const data=await fs.readFile(artifact.file);res.end(data);return;
        }
      }
      if(req.method==='GET'&&u.pathname.startsWith('/api/jobs/')){const id=decodeURIComponent(u.pathname.slice('/api/jobs/'.length));if(!JOB_ID.test(id)){json(res,404,{error:'job not found'});return;}let job=jobs.get(id);if(!job){try{job=JSON.parse(await fs.readFile(path.join(workspace,'jobs',`${id}.json`),'utf8'));}catch{}}if(!job){json(res,404,{error:'job not found'});return;}json(res,200,job);return;}
      if(req.method==='GET'&&u.pathname.startsWith('/report/')){const id=decodeURIComponent(u.pathname.slice('/report/'.length));if(!JOB_ID.test(id)){res.writeHead(404);res.end('Report not found');return;}let job=jobs.get(id);if(!job){try{job=JSON.parse(await fs.readFile(path.join(workspace,'jobs',`${id}.json`),'utf8'));}catch{}}if(!job?.output){res.writeHead(404);res.end('Report not found');return;}const reportPath=path.join(job.output,'report.html');const data=await fs.readFile(reportPath,'utf8');res.writeHead(200,{'content-type':'text/html; charset=utf-8','content-security-policy':REPORT_CSP});res.end(data);return;}
      res.writeHead(404,{'content-type':'application/json'});res.end(JSON.stringify({error:'not found'}));
    }catch(e){json(res,400,{error:String(e?.message||e)});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  const boundPort=server.address().port;
  allowedHosts=new Set([`127.0.0.1:${boundPort}`,`localhost:${boundPort}`,`[::1]:${boundPort}`]);
  return {server,url:`http://${host}:${boundPort}`};
}

function cryptoRandomId(){return crypto.randomBytes(16).toString('hex');}
