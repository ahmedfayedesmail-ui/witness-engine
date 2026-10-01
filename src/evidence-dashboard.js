import fs from 'node:fs/promises';
import path from 'node:path';
import { verifyEvidenceBundle } from './evidence.js';

const MAX_TIMELINE_ENTRIES = 500;
const MAX_TIMELINE_LINE_BYTES = 64 * 1024;

function esc(v){
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

function safeRunKey(value){
  const raw = String(value || '');
  if (!raw || raw.length > 180 || raw.includes('/') || raw.includes('\\') || raw === '.' || raw === '..') {
    throw new Error('Invalid run identifier.');
  }
  return raw;
}

async function readJson(file){
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function readJsonIfExists(file, fallback=null){
  try { return await readJson(file); } catch { return fallback; }
}

async function listRunDirs(runsDir){
  await fs.mkdir(runsDir, { recursive: true });
  const entries = await fs.readdir(runsDir, { withFileTypes: true });
  return entries.filter(e => e.isDirectory()).map(e => e.name);
}

function summarizeRun({key, result, manifest}){
  const summary = result?.summary || {};
  return {
    id: key,
    runId: result?.runId || manifest?.meta?.runId || key,
    createdAt: manifest?.createdAt || null,
    finalizedAt: manifest?.finalizedAt || null,
    mode: result?.mode || manifest?.meta?.mode || null,
    target: result?.authorization?.target?.origin || manifest?.meta?.startUrl || null,
    personas: result?.personas || manifest?.meta?.personas || [],
    authorization: result?.authorization?.authorized ?? null,
    summary: {
      pagesVisited: Number(summary.pagesVisited || 0),
      statesObserved: Number(summary.statesObserved || 0),
      actionsInventoried: Number(summary.actionsInventoried || 0),
      safeActionsExecuted: Number(summary.safeActionsExecuted || 0),
      confirmedFindings: Number(summary.confirmedFindings || 0),
      businessTruthChecks: Number(summary.businessTruthChecks || 0),
      businessTruthContradictions: Number(summary.businessTruthContradictions || 0),
      high: Number(summary.high || 0),
      medium: Number(summary.medium || 0),
      low: Number(summary.low || 0),
      blocked: Array.isArray(summary.blocked) ? summary.blocked : []
    }
  };
}

export async function listEvidenceRuns(runsDir){
  const keys = await listRunDirs(runsDir);
  const runs = [];
  for (const key of keys) {
    const dir = path.join(runsDir, safeRunKey(key));
    const [manifest, result] = await Promise.all([
      readJsonIfExists(path.join(dir, 'manifest.json')),
      readJsonIfExists(path.join(dir, 'result.json'))
    ]);
    if (!manifest && !result) continue;
    runs.push(summarizeRun({key, result, manifest}));
  }
  return runs.sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function getEvidenceRun(runsDir, key){
  const safe = safeRunKey(key);
  const dir = path.join(runsDir, safe);
  const [manifest, result, coverage, sentinel, businessTruth, collisions, changeImpact] = await Promise.all([
    readJsonIfExists(path.join(dir, 'manifest.json')),
    readJsonIfExists(path.join(dir, 'result.json')),
    readJsonIfExists(path.join(dir, 'coverage.json')),
    readJsonIfExists(path.join(dir, 'sentinel.json')),
    readJsonIfExists(path.join(dir, 'business-truth-applied.json')),
    readJsonIfExists(path.join(dir, 'persona-collisions.json')),
    readJsonIfExists(path.join(dir, 'change-impact.json'))
  ]);
  if (!manifest && !result) throw new Error('Run not found.');
  const files = await fs.readdir(dir);
  return {
    ...summarizeRun({key:safe,result,manifest}),
    manifest: manifest || null,
    result: result || null,
    coverage: coverage || result?.coverage || null,
    sentinel: sentinel || result?.sentinel || null,
    businessTruth: businessTruth || result?.businessTruth || null,
    collisions: collisions || result?.personaCollisions || null,
    changeImpact: changeImpact || null,
    artifacts: files.sort()
  };
}

async function readTimelineFile(file){
  let raw;
  try { raw = await fs.readFile(file, 'utf8'); } catch { return []; }
  const lines = raw.split('\n').filter(Boolean).slice(-MAX_TIMELINE_ENTRIES);
  const entries = [];
  for (const line of lines) {
    if (Buffer.byteLength(line, 'utf8') > MAX_TIMELINE_LINE_BYTES) {
      entries.push({parseError:'evidence line exceeds dashboard display limit'});
      continue;
    }
    try { entries.push(JSON.parse(line)); }
    catch { entries.push({parseError:'invalid JSON evidence line'}); }
  }
  return entries;
}

export async function readEvidenceTimeline(runsDir, key){
  const safe = safeRunKey(key);
  return readTimelineFile(path.join(runsDir, safe, 'evidence.jsonl'));
}

export async function verifyEvidenceRun(runsDir, key){
  const safe = safeRunKey(key);
  return verifyEvidenceBundle(path.join(runsDir, safe));
}

export async function readEvidenceArtifact(runsDir, key, artifact){
  const safe = safeRunKey(key);
  const fileName = String(artifact || '');
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName === '.' || fileName === '..') {
    throw new Error('Invalid artifact name.');
  }
  const runDir = path.resolve(runsDir, safe);
  const file = path.resolve(runDir, fileName);
  if (!file.startsWith(runDir + path.sep)) throw new Error('Invalid artifact path.');
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new Error('Artifact is not a file.');
  return { file, stat };
}

export function renderEvidenceDashboard(){
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WITNESS Evidence Dashboard</title>
<style>
:root{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#171717;background:#f5f6f8}
*{box-sizing:border-box}body{margin:0}header{position:sticky;top:0;z-index:3;background:#171717;color:#fff;padding:14px 20px;display:flex;justify-content:space-between;gap:16px;align-items:center}
header h1{font-size:18px;margin:0}.muted{color:#70757d}.layout{display:grid;grid-template-columns:320px 1fr;min-height:calc(100vh - 58px)}
aside{background:#fff;border-right:1px solid #ddd;padding:16px;overflow:auto}.main{padding:18px;max-width:1500px;width:100%;margin:0 auto}
button{font:inherit;cursor:pointer;border:1px solid #222;border-radius:9px;padding:9px 12px;background:#171717;color:#fff}.secondary{background:#fff;color:#171717}
select,input{font:inherit;padding:9px 10px;border:1px solid #bbb;border-radius:9px;width:100%}
.card{background:#fff;border:1px solid #ddd;border-radius:14px;padding:15px;margin:0 0 14px}.run{display:block;width:100%;text-align:left;background:#fff;color:#171717;border:1px solid #ddd;margin:7px 0}.run.active{border-color:#171717;box-shadow:0 0 0 2px #17171711}.run strong{display:block}.run small{display:block;color:#666;margin-top:4px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}.kpi{border:1px solid #ddd;border-radius:12px;padding:12px;background:#fff}.kpi b{display:block;font-size:12px;color:#666}.kpi div{font-size:24px;font-weight:750;margin-top:3px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}.finding{border:1px solid #ddd;border-radius:10px;padding:12px;margin:8px 0}.pill{display:inline-block;border:1px solid #bbb;border-radius:999px;padding:2px 7px;font-size:11px;margin-left:5px}
pre{white-space:pre-wrap;overflow:auto;background:#f3f4f6;border-radius:9px;padding:11px;font-size:12px}.timeline{max-height:520px;overflow:auto}.event{border-left:3px solid #bbb;padding:8px 10px;margin:6px 0;background:#fafafa}.event b{font-size:12px}.event small{display:block;color:#666;margin-bottom:4px}
a{color:inherit}.ok{color:#126b2d}.bad{color:#9a1f1f}.warn{color:#8a5b00}
@media(max-width:860px){.layout{grid-template-columns:1fr}aside{border-right:0;border-bottom:1px solid #ddd;max-height:280px}.grid2{grid-template-columns:1fr}}
</style>
</head>
<body>
<header><h1>WITNESS — Evidence Dashboard</h1><button class="secondary" onclick="loadRuns()">Refresh</button></header>
<div class="layout">
<aside><input id="filter" placeholder="Filter runs" oninput="renderRuns()"><div id="runs"></div></aside>
<section class="main">
<div id="empty" class="card"><h2>Select a run</h2><p class="muted">This dashboard reads existing local WITNESS run artifacts. It does not mutate the application or evidence.</p></div>
<div id="content" hidden></div>
</section>
</div>
<script>
let runs=[], current=null;
const esc=(v)=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const j=(v)=>JSON.stringify(v,null,2);
async function api(url){const r=await fetch(url);const x=await r.json().catch(()=>({error:'Invalid JSON'}));if(!r.ok)throw new Error(x.error||('HTTP '+r.status));return x;}
async function loadRuns(){try{runs=await api('/api/evidence/runs');renderRuns();if(runs.length){const selected=new URLSearchParams(location.search).get('run');const key=selected&&runs.some(r=>r.id===selected)?selected:(current?.id||runs[0].id);await loadRun(key)}}catch(e){document.querySelector('#runs').innerHTML='<p class="bad">'+esc(e.message)+'</p>';}}
function renderRuns(){const f=document.querySelector('#filter').value.toLowerCase();document.querySelector('#runs').innerHTML=runs.filter(r=>JSON.stringify(r).toLowerCase().includes(f)).map(r=>'<a class="run '+(current?.id===r.id?'active':'')+'" href="/evidence?run='+encodeURIComponent(r.id)+'"><strong>'+esc(r.runId)+'</strong><small>'+esc(r.mode||'unknown')+' · findings '+r.summary.confirmedFindings+' · '+esc(r.createdAt||'')+'</small></a>').join('')||'<p class="muted">No runs found.</p>'
function kpi(label,value){return '<div class="kpi"><b>'+esc(label)+'</b><div>'+esc(value)+'</div></div>'}
function findingCards(findings){return (findings||[]).map(f=>'<div class="finding"><b>'+esc(f.code)+'</b><span class="pill">'+esc(f.severity)+'</span><span class="pill">'+esc(f.confidence||'observed')+'</span><h3>'+esc(f.title)+'</h3><div class="muted">'+esc(f.page||'')+' · persona '+esc(f.persona||'n/a')+'</div><details><summary>Evidence payload</summary><pre>'+esc(j(f.evidence||{}))+'</pre></details></div>').join('')||'<p class="muted">None recorded.</p>'}
function statusBlock(label,value){const cls=String(value||'').toLowerCase().includes('pass')||value===true?'ok':String(value||'').toLowerCase().includes('block')||value===false?'bad':'warn';return '<b>'+esc(label)+':</b> <span class="'+cls+'">'+esc(value)+'</span>'}
async function loadRun(id){try{const key=decodeURIComponent(id);const [run,timeline,verify]=await Promise.all([api('/api/evidence/runs/'+encodeURIComponent(key)),api('/api/evidence/runs/'+encodeURIComponent(key)+'/timeline'),api('/api/evidence/runs/'+encodeURIComponent(key)+'/verify')]);current=run;renderRuns();document.querySelector('#empty').hidden=true;const c=document.querySelector('#content');c.hidden=false;const s=run.summary;const findings=run.result?.findings||[];const collisions=run.collisions?.candidates||run.collisions?.collisionCandidates||[];const business=run.businessTruth?.checks||run.result?.businessTruth||[];c.innerHTML=
'<div class="card"><h2>'+esc(run.runId)+'</h2><p>'+esc(run.target||'')+' · mode '+esc(run.mode||'')+'</p><p>'+statusBlock('Evidence chain',verify.valid?'VALID':'INVALID')+' · '+statusBlock('Authorization',run.authorization===true?'authorized':run.authorization===false?'not-authorized':'unknown')+'</p><p><a href="/api/evidence/runs/'+encodeURIComponent(key)+'/artifact?name=result.json">result.json</a> · <a href="/api/evidence/runs/'+encodeURIComponent(key)+'/artifact?name=manifest.json">manifest.json</a> · <a href="/api/evidence/runs/'+encodeURIComponent(key)+'/artifact?name=report.html" target="_blank">report.html</a></p></div>'+
'<div class="kpis">'+kpi('Pages',s.pagesVisited)+kpi('States',s.statesObserved)+kpi('Actions',s.actionsInventoried)+kpi('Safe transitions',s.safeActionsExecuted)+kpi('Findings',s.confirmedFindings)+kpi('Truth checks',s.businessTruthChecks)+kpi('Truth contradictions',s.businessTruthContradictions)+kpi('High',s.high)+kpi('Medium',s.medium)+kpi('Low',s.low)+'</div>'+
'<div class="grid2"><div class="card"><h2>Confirmed findings</h2>'+findingCards(findings)+'</div><div class="card"><h2>Business Truth</h2><pre>'+esc(j(run.businessTruth||run.result?.businessTruth||[]))+'</pre></div></div>'+
'<div class="grid2"><div class="card"><h2>Persona collisions</h2><p>'+esc(collisions.length)+' candidate(s) · candidates require policy/human review; no automatic defect claim.</p><pre>'+esc(j(run.collisions||{}))+'</pre></div><div class="card"><h2>Sentinel & change impact</h2><pre>'+esc(j({sentinel:run.sentinel,changeImpact:run.changeImpact,coverage:run.coverage}))+'</pre></div></div>'+
'<div class="card"><h2>Evidence timeline</h2><div class="timeline">'+timeline.slice().reverse().map(e=>'<div class="event"><b>'+esc(e.type||e.parseError||'event')+'</b><small>'+esc(e.at||'')+' · seq '+esc(e.seq??'')+'</small><pre>'+esc(j(e.payload??e))+'</pre></div>').join('')+'</div></div>'+
'<div class="card"><h2>Integrity verification</h2><pre>'+esc(j(verify))+'</pre><h3>Artifacts</h3><p>'+run.artifacts.map(a=>'<a href="/api/evidence/runs/'+encodeURIComponent(key)+'/artifact?name='+encodeURIComponent(a)+'" target="_blank">'+esc(a)+'</a>').join(' · ')+'</p></div>';
}catch(e){document.querySelector('#content').hidden=false;document.querySelector('#content').innerHTML='<div class="card"><p class="bad">'+esc(e.message)+'</p></div>';}}
loadRuns();
</script>
</body>
</html>`;
}
