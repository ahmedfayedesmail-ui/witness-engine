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
import { COMMERCIAL_PLANS } from './commercial-config.js';
import { issueManualOverride } from '../services/license-authority/manual-override.js';
import { buildCustomerLicenseMessage } from './license-delivery.js';

function json(res,status,payload){const body=JSON.stringify(payload);res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(body);}
async function readBody(req){let raw='';for await(const chunk of req)raw+=chunk;if(raw.length>1_000_000)throw new Error('Request body too large.');return raw?JSON.parse(raw):{};}
function safeName(value){return String(value||'run').replace(/[^a-z0-9_-]+/gi,'-').slice(0,80)||'run';}
function html(){
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WITNESS Control Plane</title>
<style>
:root{--ink:#15171a;--muted:#68717b;--line:#e2e5e9;--paper:#f5f6f8;--panel:#fff;--dark:#15171a;--soft:#f8f9fa;--accent:#8f7441;--success:#166534;--danger:#a61b1b}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
a{color:inherit}.shell{max-width:1080px;margin:0 auto;padding:28px 20px 52px}.header{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;padding:12px 2px 28px;border-bottom:1px solid var(--line)}.eyebrow{font-size:11px;letter-spacing:.16em;text-transform:uppercase;font-weight:850;color:#8b816d}.title{font-size:clamp(34px,5vw,54px);line-height:1;letter-spacing:-.055em;margin:8px 0}.subtitle{margin:0;color:var(--muted);max-width:700px;line-height:1.65;font-size:14px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-top:18px}.card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:22px;box-shadow:0 8px 24px rgba(21,23,26,.04)}.wide{grid-column:1/-1}h2{margin:0 0 7px;font-size:21px;letter-spacing:-.025em}.muted{color:var(--muted);font-size:13px;line-height:1.6}.stack{display:grid;gap:11px}.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}label{display:block;font-size:12px;font-weight:750;margin-bottom:6px}input,select,textarea{width:100%;border:1px solid #cfd4da;background:#fff;border-radius:11px;padding:11px 12px;font:inherit;color:var(--ink)}textarea{min-height:130px;resize:vertical}.help{font-size:11px;color:#7a828b;line-height:1.5}.actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px}button{border:0;border-radius:11px;padding:11px 15px;background:var(--dark);color:#fff;font-weight:750;cursor:pointer}button.secondary{background:#fff;color:var(--ink);border:1px solid #cfd4da}button:disabled{opacity:.55;cursor:not-allowed}.status{margin-top:13px;padding:13px;border-radius:12px;background:var(--soft);border:1px solid #e7eaee;font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word}.success{color:var(--success)}.danger{color:var(--danger)}.summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:15px}.metric{padding:12px;border:1px solid var(--line);border-radius:12px;background:#fbfbfc}.metric b{display:block;font-size:14px;margin-bottom:3px}.metric span{font-size:11px;color:var(--muted)}.plan-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:11px;margin-top:15px}.plan{border:1px solid var(--line);border-radius:14px;padding:14px}.plan h3{margin:0 0 5px;font-size:14px}.price{font-size:21px;font-weight:850}.price small{font-size:11px;font-weight:600;color:var(--muted)}.tag{display:inline-flex;padding:4px 8px;border:1px solid #ded8ca;border-radius:999px;font-size:9px;font-weight:850;letter-spacing:.05em;text-transform:uppercase;color:#7a6d59;margin-top:7px}.details{margin-top:13px;border-top:1px solid var(--line);padding-top:13px}.details summary{cursor:pointer;font-size:12px;font-weight:800}.download{display:inline-flex;margin-top:10px;text-decoration:none;padding:11px 14px;background:var(--dark);color:#fff;border-radius:10px;font-weight:800;font-size:12px}.note{padding:12px 13px;background:#f8f5ee;border:1px solid #e8dfcf;border-radius:12px;color:#6f675b;font-size:11px;line-height:1.55}.checkline{display:flex;gap:9px;align-items:center;font-size:12px;font-weight:700}.checkline input{width:auto}.hidden{display:none}@media(max-width:820px){.grid{grid-template-columns:1fr}.plan-grid{grid-template-columns:1fr 1fr}.summary{grid-template-columns:1fr 1fr}}@media(max-width:560px){.two{grid-template-columns:1fr}.plan-grid{grid-template-columns:1fr}.shell{padding:20px 14px 36px}}
</style>
</head>
<body>
<main class="shell">
  <header class="header">
    <div>
      <div class="eyebrow">WITNESS ENGINE</div>
      <h1>Control Plane</h1>
      <p class="subtitle">Local-first application truth, behavior analysis and commercial authority controls. Customer-facing delivery is designed to keep technical license JSON out of the primary user experience.</p>
    </div>
  </header>

  <section class="grid">
    <article class="card wide">
      <h2>Commercial plans</h2>
      <p class="muted">These are the authoritative plan values exposed by the local control plane.</p>
      <div class="plan-grid" id="planCards"></div>
    </article>

    <article class="card">
      <h2>Owner license issuance</h2>
      <p class="muted">Use this only for an exceptional/manual issuance. The signed Owner authorization grant is the authorization boundary; it is never replaced by the license signing key.</p>
      <div class="stack">
        <div class="two">
          <div><label for="ownerCustomer">Customer ID</label><input id="ownerCustomer" placeholder="customer-acme-001"></div>
          <div><label for="ownerEmail">Customer email</label><input id="ownerEmail" type="email" placeholder="customer@example.com"></div>
        </div>
        <div><label for="ownerRepo">Repository URL</label><input id="ownerRepo" placeholder="https://github.com/OWNER/REPO"></div>
        <div class="two">
          <div><label for="ownerPlan">Plan</label><select id="ownerPlan"><option value="free">Free</option><option value="pro">Pro</option><option value="enterprise-shield">Enterprise Shield</option></select></div>
          <div><label for="ownerExpires">Validity</label><input id="ownerExpires" value="+30d" placeholder="+30d or ISO timestamp"></div>
        </div>
        <label class="checkline"><input id="ownerPerpetual" type="checkbox"> Developer perpetual Enterprise Shield license</label>
        <label class="checkline"><input id="ownerProtection" type="checkbox"> Include Protection Engine add-on (Enterprise only)</label>
        <label class="checkline"><input id="ownerSendEmail" type="checkbox"> Email the license to the customer</label>
        <div id="ownerEmailCapability" class="help">Checking email delivery configuration...</div>
        <div class="note">The customer receives a professional email with plan/repository details and the signed <strong>witness-license.json</strong> as an attachment. The raw license is not rendered inside the customer email.</div>
        <details class="details">
          <summary>Advanced: Owner authorization grant</summary>
          <div style="height:9px"></div>
          <textarea id="ownerGrant" placeholder="Paste witness-owner-authorization.v1 JSON"></textarea>
          <div class="help" style="margin-top:7px">Grant must be valid, signed, unexpired, one-time-use, and scope-authorized.</div>
        </details>
        <div class="actions">
          <button onclick="issueOwner()">Issue license</button>
          <button class="secondary" onclick="issueFree()">Generate Free lease</button>
        </div>
        <div id="ownerSummary" class="summary"></div>
        <div id="ownerStatus" class="status">Owner control is available only when server-side Authority configuration is present.</div>
        <div id="ownerDownload"></div>
      </div>
    </article>

    <article class="card">
      <h2>System health</h2>
      <p class="muted">Check the local control-plane health and configured owner controls.</p>
      <div class="actions"><button class="secondary" onclick="checkHealth()">Run health check</button></div>
      <div id="health" class="status">Not checked.</div>
    </article>

    <article class="card">
      <h2>Target verification</h2>
      <p class="muted">Verify control of an authorized target before running a deep scan.</p>
      <div class="stack">
        <div><label for="url">Application URL</label><input id="url" placeholder="https://example.com"></div>
        <div class="two">
          <div><label for="method">Verification method</label><select id="method"><option value="https-file">HTTPS verification file</option><option value="dns-txt">DNS TXT verification</option></select></div>
          <div><label for="token">Verification token</label><input id="token" placeholder="Token from the challenge"></div>
        </div>
        <div class="actions"><button class="secondary" onclick="challenge()">Generate challenge</button><button onclick="verify()">Verify control</button></div>
        <div id="challenge" class="status">No challenge yet.</div>
      </div>
    </article>

    <article class="card">
      <h2>Safe scan</h2>
      <p class="muted">The scan path remains authorization-first and destructive actions remain denied.</p>
      <div class="stack">
        <div><label for="grant">Authorization grant</label><textarea id="grant" rows="6" placeholder="Paste the target authorization grant JSON"></textarea></div>
        <div class="two"><div><label for="mode">Mode</label><select id="mode"><option value="full">Full Scan</option><option value="focus">Focus Scan</option><option value="change">Change Scan</option></select></div><div><label for="focus">Focus (optional)</label><input id="focus" placeholder="checkout"></div></div>
        <div><label for="repo">Repository path (optional/local)</label><input id="repo" placeholder="/path/to/repository"></div>
        <div class="actions"><button onclick="scan()">Start safe scan</button></div>
        <div id="status" class="status">Ready.</div>
      </div>
    </article>
  </section>
</main>

<script>
let currentChallenge=null;
let ownerDownloadUrl=null;

async function api(path,body){
  const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json().catch(()=>({error:'Invalid server response.'}));
  if(!response.ok) throw new Error(data.error||('HTTP '+response.status));
  return data;
}
function setStatus(id,message,kind=''){
  const node=document.querySelector('#'+id); if(!node) return;
  node.textContent=message; node.className='status '+kind;
}
function esc(text){
  return String(text).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
async function loadPlans(){
  try{
    const data=await fetch('/api/commercial-config').then(r=>r.json());
    const cards=document.querySelector('#planCards');
    cards.innerHTML='';
    for(const plan of Object.values(data.plans||{})){
      const item=document.createElement('div'); item.className='plan';
      const price=Number(plan.priceUsd)===0?'Free':'$'+Number(plan.priceUsd).toLocaleString('en-US');
      item.innerHTML='<h3>'+esc(plan.displayName)+'</h3><div class="price">'+price+' <small>'+(plan.billingInterval?' / '+esc(plan.billingInterval):'')+'</small></div><div class="tag">'+esc(plan.unit)+'</div>';
      cards.appendChild(item);
    }
  }catch{
    document.querySelector('#planCards').textContent='Commercial configuration unavailable.';
  }
}
async function challenge(){
  try{
    const out=await api('/api/challenge',{url:document.querySelector('#url').value,method:document.querySelector('#method').value});
    currentChallenge=out.challenge;
    document.querySelector('#challenge').textContent=JSON.stringify({expiresAt:out.challenge.expiresAt,method:out.challenge.method,token:out.challenge.token},null,2);
    document.querySelector('#token').value=out.challenge.token;
  }catch(e){setStatus('challenge','ERROR: '+e.message,'danger');}
}
async function verify(){
  try{
    if(!currentChallenge) throw new Error('Generate a challenge first.');
    const out=await api('/api/verify',{url:document.querySelector('#url').value,method:document.querySelector('#method').value,challenge:currentChallenge,token:document.querySelector('#token').value});
    document.querySelector('#grant').value=JSON.stringify(out.grant,null,2);
    setStatus('status','AUTHORIZED: '+out.grant.target.origin,'success');
  }catch(e){setStatus('status','VERIFY ERROR: '+e.message,'danger');}
}
async function scan(){
  try{
    const grant=JSON.parse(document.querySelector('#grant').value);
    const out=await api('/api/scan',{url:document.querySelector('#url').value,grant,repo:document.querySelector('#repo').value||null,mode:document.querySelector('#mode').value,focus:document.querySelector('#focus').value||null});
    setStatus('status','JOB STARTED: '+JSON.stringify(out,null,2));
    poll(out.jobId);
  }catch(e){setStatus('status','SCAN ERROR: '+e.message,'danger');}
}
async function poll(id){
  for(let i=0;i<360;i++){
    await new Promise(resolve=>setTimeout(resolve,1000));
    const data=await fetch('/api/jobs/'+encodeURIComponent(id)).then(r=>r.json());
    setStatus('status',JSON.stringify(data,null,2),data.status==='complete'?'success':data.status==='failed'?'danger':'');
    if(data.status==='complete'||data.status==='failed') break;
  }
}
async function checkHealth(){
  try{
    const data=await fetch('/api/health').then(r=>r.json());
    setStatus('health',JSON.stringify(data,null,2),data.ok?'success':'danger');
  }catch(e){setStatus('health','HEALTH ERROR: '+e.message,'danger');}
}
function renderOwnerSummary(data){
  const summary=data?.summary||{};
  const node=document.querySelector('#ownerSummary');
  node.innerHTML='';
  const items=[
    ['Plan',summary.plan||'—'],
    ['License',summary.licenseId||'—'],
    ['Status',summary.billingStatus||'—'],
    ['Email',data?.delivery?.status||'—']
  ];
  for(const [label,value] of items){
    const metric=document.createElement('div'); metric.className='metric';
    metric.innerHTML='<b>'+esc(value)+'</b><span>'+esc(label)+'</span>';
    node.appendChild(metric);
  }
}
async function issueOwner(){
  try{
    const ownerAuthorization=JSON.parse(document.querySelector('#ownerGrant').value);
    const addOnIds=document.querySelector('#ownerProtection').checked?['protection-engine']:[];
    const body={
      ownerAuthorization,
      customerId:document.querySelector('#ownerCustomer').value,
      customerEmail:document.querySelector('#ownerEmail').value,
      repoUrl:document.querySelector('#ownerRepo').value,
      plan:document.querySelector('#ownerPlan').value,
      expiresAt:document.querySelector('#ownerExpires').value,
      perpetual:document.querySelector('#ownerPerpetual').checked,
      free:document.querySelector('#ownerPlan').value==='free',
      addOnIds,
      sendEmail:document.querySelector('#ownerSendEmail').checked
    };
    const out=await api('/api/owner/issue',body);
    renderOwnerSummary(out);
    let message='License issued successfully.\\nPlan: '+out.summary.plan+'\\nBilling status: '+out.summary.billingStatus+'\\nLicense ID: '+out.summary.licenseId;
    if(out.delivery?.status) message+='\\nEmail delivery: '+out.delivery.status+(out.delivery.messageId?' ('+out.delivery.messageId+')':'');
    setStatus('ownerStatus',message,'success');
    if(ownerDownloadUrl) URL.revokeObjectURL(ownerDownloadUrl);
    ownerDownloadUrl=URL.createObjectURL(new Blob([JSON.stringify(out.license,null,2)],{type:'application/json'}));
    const box=document.querySelector('#ownerDownload');
    box.innerHTML='<a class="download" id="ownerDownloadLink" download="witness-license.json">Download signed license</a>';
    document.querySelector('#ownerDownloadLink').href=ownerDownloadUrl;
  }catch(e){setStatus('ownerStatus','ISSUANCE ERROR: '+e.message,'danger');}
}
async function issueFree(){
  document.querySelector('#ownerPlan').value='free';
  document.querySelector('#ownerPerpetual').checked=false;
  document.querySelector('#ownerProtection').checked=false;
  await issueOwner();
}
async function loadCapabilities(){
  try{
    const data=await fetch('/api/health').then(r=>r.json());
    const node=document.querySelector('#ownerEmailCapability');
    if(data.customerEmailDelivery){
      document.querySelector('#ownerSendEmail').checked=true;
      node.textContent='Customer email delivery is configured for this control plane.';
    }else{
      node.textContent='Email delivery is not configured here. Keep this unchecked to issue and download the signed license only.';
    }
  }catch{
    document.querySelector('#ownerEmailCapability').textContent='Email delivery availability could not be checked.';
  }
}
loadPlans();
loadCapabilities();
</script>
</body>
</html>`;
}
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
  const server=http.createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,`http://${req.headers.host||host}`);
      if(req.method==='GET'&&u.pathname==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html());return;}
      if(req.method==='GET'&&u.pathname==='/api/health'){json(res,200,{ok:true,product:'WITNESS',version:'0.5.0',controlPlane:'loopback-only',ownerControl:Boolean(ownerControl?.authority&&ownerControl?.ownerPublicKeys),customerEmailDelivery:Boolean(ownerControl?.deliveryProvider)});return;}
      if(req.method==='GET'&&u.pathname==='/api/commercial-config'){json(res,200,{schema:'witness-commercial-config.v1',plans:COMMERCIAL_PLANS});return;}
      if(req.method==='GET'&&u.pathname==='/api/doctor'){json(res,200,await doctor());return;}
      if(req.method==='POST'&&u.pathname==='/api/challenge'){const body=await readBody(req);json(res,200,{challenge:generateChallenge(body.url,{method:body.method||'https-file',ttlHours:1})});return;}
      if(req.method==='POST'&&u.pathname==='/api/verify'){const body=await readBody(req);const verification=await verifyTargetOwnership(body.url,{method:body.method||'https-file',token:body.token||null,challenge:body.challenge||null,allowPrivate:Boolean(body.allowPrivate)});const grant=await issueRemoteAuthorization({url:body.url,verification,ttlHours:Number(body.ttlHours||24)});if(body.output)await writeAuthorization(body.output,grant);json(res,200,{grant});return;}
      if(req.method==='POST'&&u.pathname==='/api/local-authorize'){const body=await readBody(req);const grant=await createLocalAuthorization({url:body.url,repo:body.repo,ttlHours:Number(body.ttlHours||24)});if(body.output)await writeAuthorization(body.output,grant);json(res,200,{grant});return;}
      if(req.method==='POST'&&u.pathname==='/api/scan'){const body=await readBody(req);const job=await startScanJob(body);json(res,202,{jobId:job.id,status:job.status});return;}
      if(req.method==='POST'&&u.pathname==='/api/owner/issue'){
        if(!ownerControl?.authority||!ownerControl?.ownerPublicKeys){json(res,503,{error:'Owner control is not configured on this deployment.'});return;}
        const body=await readBody(req);
        const customerEmail = typeof body.customerEmail === 'string' && body.customerEmail.trim()
          ? body.customerEmail.trim()
          : null;
        const sendEmail = body.sendEmail !== false;
        if (sendEmail) {
          if (!customerEmail) {
            json(res,400,{error:'Customer email is required when email delivery is enabled.'});
            return;
          }
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
            json(res,400,{error:'Customer email is not valid.'});
            return;
          }
          if (!ownerControl.deliveryProvider) {
            json(res,503,{error:'Email delivery is not configured on this control-plane deployment. Disable email delivery to download the license, or configure the approved delivery provider.'});
            return;
          }
        }
        const result=await issueManualOverride({authority:ownerControl.authority,ownerAuthorization:body.ownerAuthorization,ownerPublicKeys:ownerControl.ownerPublicKeys,customerId:body.customerId,repoUrl:body.repoUrl,plan:body.plan||'free',expiresAt:body.expiresAt,free:Boolean(body.free),perpetual:Boolean(body.perpetual),addOnIds:Array.isArray(body.addOnIds)?body.addOnIds:[]});
        let delivery = null;
        if (sendEmail) {
          const message = buildCustomerLicenseMessage({
            license: result.license,
            customerEmail
          });
          delivery = await ownerControl.deliveryProvider.send({
            deliveryId:'witness-manual-license:' + result.licenseId,
            to:message.to,
            subject:message.subject,
            text:message.text,
            html:message.html,
            license:result.license,
            activationId:'manual:' + result.licenseId,
            attachments:[message.attachment]
          });
        }
        json(res,200,{
          summary:{
            ok:true,
            billingStatus:result.billingStatus,
            licenseId:result.licenseId,
            plan:result.plan,
            repoUrl:result.repoUrl,
            expiresAt:result.expiresAt,
            addOnIds:result.addOnIds
          },
          delivery,
          license:result.license
        });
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
        let dashboardHtml;
        try{
          dashboardHtml=renderEvidenceDashboard({runs,selected,timeline,verification,error});
        }catch(e){
          // If rendering fails, try to render an error dashboard
          error=String(e?.message||e);
          dashboardHtml=renderEvidenceDashboard({runs,selected,timeline,verification,error});
        }
        res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
        res.end(dashboardHtml);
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
