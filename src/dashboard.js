import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { URL } from 'node:url';
import { generateChallenge, verifyTargetOwnership, issueRemoteAuthorization, writeAuthorization, createLocalAuthorization } from './authorization.js';
import { scanApplication } from './scanner.js';
import { buildReport } from './report.js';
import { doctor } from './doctor.js';
import { listEvidenceRuns, getEvidenceRun, readEvidenceTimeline, verifyEvidenceRun, readEvidenceArtifact, renderEvidenceDashboard } from './evidence-dashboard.js';
import { authorizeFeatures } from './entitlements.js';

function json(res,status,payload){const body=JSON.stringify(payload);res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(body);}
async function readBody(req){let raw='';for await(const chunk of req)raw+=chunk;if(raw.length>1_000_000)throw new Error('Request body too large.');return raw?JSON.parse(raw):{};}
function safeName(value){return String(value||'run').replace(/[^a-z0-9_-]+/gi,'-').slice(0,80)||'run';}
function html(){return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WITNESS Control Plane</title><style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;background:#f6f7f9;color:#15171a}main{max-width:1000px;margin:0 auto;padding:32px}.card{background:#fff;border:1px solid #ddd;border-radius:16px;padding:20px;margin:16px 0}label{display:block;font-weight:650;margin:10px 0 6px}input,select,textarea{width:100%;box-sizing:border-box;padding:11px;border:1px solid #bbb;border-radius:10px;font:inherit}button{padding:11px 15px;border:1px solid #222;border-radius:10px;background:#171717;color:#fff;font-weight:650;cursor:pointer}button.secondary{background:#fff;color:#171717}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:760px){.grid{grid-template-columns:1fr}}pre{white-space:pre-wrap;word-break:break-word;background:#f3f4f6;border-radius:10px;padding:12px}.muted{color:#666}.ok{color:#146c2e}.bad{color:#9b1c1c}a{color:inherit}</style></head><body><main><h1>WITNESS</h1><p class="muted">Application Truth & Behavior Control Plane — local-first.</p><div class="card"><h2>1. Verify the target</h2><label>Application URL</label><input id="url" placeholder="https://example.com"><label>Method</label><select id="method"><option value="https-file">HTTPS verification file</option><option value="dns-txt">DNS TXT verification</option></select><button onclick="challenge()">Generate ownership challenge</button><pre id="challenge">No challenge yet.</pre><label>Verification token</label><input id="token" placeholder="Token from the challenge"><button onclick="verify()">Verify control & create grant</button></div><div class="card"><h2>2. Run a scan</h2><p class="muted">Deep scanning requires the authorization grant created above. For authenticated roles, use the CLI manual-auth flow so passwords never enter WITNESS.</p><label>Authorization grant JSON</label><textarea id="grant" rows="7" placeholder='Paste the grant JSON here'></textarea><div class="grid"><div><label>Mode</label><select id="mode"><option value="full">Full Scan</option><option value="focus">Focus Scan</option><option value="change">Change Scan</option></select></div><div><label>Focus (optional)</label><input id="focus" placeholder="checkout"></div></div><label>Repository path (optional/local)</label><input id="repo" placeholder="/path/to/repository"><button onclick="scan()">Start safe scan</button><pre id="status">Ready.</pre></div><div class="card"><h2>3. System</h2><button class="secondary" onclick="checkHealth()">Run local health check</button><pre id="health">Not checked.</pre></div></main><script>
let currentChallenge=null;
async function api(path,body){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const x=await r.json().catch(()=>({error:'invalid json'}));if(!r.ok)throw new Error(x.error||('HTTP '+r.status));return x;}
async function challenge(){try{const out=await api('/api/challenge',{url:document.querySelector('#url').value,method:document.querySelector('#method').value});currentChallenge=out.challenge;document.querySelector('#challenge').textContent=JSON.stringify(out,null,2);document.querySelector('#token').value=out.challenge.token;}catch(e){document.querySelector('#challenge').textContent='ERROR: '+e.message;}}
async function verify(){try{if(!currentChallenge)throw new Error('Generate a challenge first.');const out=await api('/api/verify',{url:document.querySelector('#url').value,method:document.querySelector('#method').value,challenge:currentChallenge,token:document.querySelector('#token').value});document.querySelector('#grant').value=JSON.stringify(out.grant,null,2);document.querySelector('#status').textContent='AUTHORIZED: '+out.grant.target.origin;}catch(e){document.querySelector('#status').textContent='VERIFY ERROR: '+e.message;}}
async function scan(){try{const grant=JSON.parse(document.querySelector('#grant').value);const out=await api('/api/scan',{url:document.querySelector('#url').value,grant,repo:document.querySelector('#repo').value||null,mode:document.querySelector('#mode').value,focus:document.querySelector('#focus').value||null});document.querySelector('#status').textContent='JOB STARTED: '+JSON.stringify(out,null,2);poll(out.jobId);}catch(e){document.querySelector('#status').textContent='SCAN ERROR: '+e.message;}}
async function poll(id){for(let i=0;i<360;i++){await new Promise(r=>setTimeout(r,1000));const r=await fetch('/api/jobs/'+encodeURIComponent(id));const x=await r.json();document.querySelector('#status').textContent=JSON.stringify(x,null,2);if(x.status==='complete'||x.status==='failed')break;}}
async function checkHealth(){const x=await fetch('/api/health').then(r=>r.json());document.querySelector('#health').textContent=JSON.stringify(x,null,2);}
</script></body></html>`;}

export async function startDashboard({host='127.0.0.1',port=4317,workspace=path.join(os.homedir(),'.witness'),licenseFile=null,licensePublicKeyFile=null,licenseRepoPath=process.cwd(),licenseRepoUrl=null}={}){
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
  const server=http.createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,`http://${req.headers.host||host}`);
      if(req.method==='GET'&&u.pathname==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html());return;}
      if(req.method==='GET'&&u.pathname==='/api/health'){json(res,200,{ok:true,product:'WITNESS',version:'0.5.0',controlPlane:'loopback-only'});return;}
      if(req.method==='GET'&&u.pathname==='/api/doctor'){json(res,200,await doctor());return;}
      if(req.method==='POST'&&u.pathname==='/api/challenge'){const body=await readBody(req);json(res,200,{challenge:generateChallenge(body.url,{method:body.method||'https-file',ttlHours:1})});return;}
      if(req.method==='POST'&&u.pathname==='/api/verify'){const body=await readBody(req);const verification=await verifyTargetOwnership(body.url,{method:body.method||'https-file',token:body.token||null,challenge:body.challenge||null,allowPrivate:Boolean(body.allowPrivate)});const grant=await issueRemoteAuthorization({url:body.url,verification,ttlHours:Number(body.ttlHours||24)});if(body.output)await writeAuthorization(body.output,grant);json(res,200,{grant});return;}
      if(req.method==='POST'&&u.pathname==='/api/local-authorize'){const body=await readBody(req);const grant=await createLocalAuthorization({url:body.url,repo:body.repo,ttlHours:Number(body.ttlHours||24)});if(body.output)await writeAuthorization(body.output,grant);json(res,200,{grant});return;}
      if(req.method==='POST'&&u.pathname==='/api/scan'){const body=await readBody(req);const job=await startScanJob(body);json(res,202,{jobId:job.id,status:job.status});return;}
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
      if(req.method==='GET'&&u.pathname.startsWith('/api/jobs/')){const id=decodeURIComponent(u.pathname.slice('/api/jobs/'.length));let job=jobs.get(id);if(!job){try{job=JSON.parse(await fs.readFile(path.join(workspace,'jobs',`${id}.json`),'utf8'));}catch{}}if(!job){json(res,404,{error:'job not found'});return;}json(res,200,job);return;}
      if(req.method==='GET'&&u.pathname.startsWith('/report/')){const id=decodeURIComponent(u.pathname.slice('/report/'.length));let job=jobs.get(id);if(!job){try{job=JSON.parse(await fs.readFile(path.join(workspace,'jobs',`${id}.json`),'utf8'));}catch{}}if(!job?.output){res.writeHead(404);res.end('Report not found');return;}const reportPath=path.join(job.output,'report.html');const data=await fs.readFile(reportPath,'utf8');res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(data);return;}
      res.writeHead(404,{'content-type':'application/json'});res.end(JSON.stringify({error:'not found'}));
    }catch(e){json(res,400,{error:String(e?.message||e)});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  return {server,url:`http://${host}:${server.address().port}`};
}

function cryptoRandomId(){return Math.random().toString(36).slice(2)+Date.now().toString(36);}
