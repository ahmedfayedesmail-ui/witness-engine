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
  const [manifest, result, coverage, sentinel, businessTruth, collisions, changeImpact, behavioralImpact, causalBridge] = await Promise.all([
    readJsonIfExists(path.join(dir, 'manifest.json')),
    readJsonIfExists(path.join(dir, 'result.json')),
    readJsonIfExists(path.join(dir, 'coverage.json')),
    readJsonIfExists(path.join(dir, 'sentinel.json')),
    readJsonIfExists(path.join(dir, 'business-truth-applied.json')),
    readJsonIfExists(path.join(dir, 'persona-collisions.json')),
    readJsonIfExists(path.join(dir, 'change-impact.json')),
    readJsonIfExists(path.join(dir, 'behavioral-impact-map.json')),
    readJsonIfExists(path.join(dir, 'causal-evidence-bridge.json'))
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
    behavioralImpact: behavioralImpact || null,
    causalBridge: causalBridge || null,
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
  return verifyEvidenceBundle(path.join(runsDir, safe), {requireResultDigest:true});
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

export function renderEvidenceDashboard({runs=[],selected=null,timeline=[],verification=null,error=null}={}){
  const runLinks=runs.map(r=>'<a class="run '+(selected?.id===r.id?'active':'')+'" href="/evidence?run='+encodeURIComponent(r.id)+'"><strong>'+esc(r.runId)+'</strong><small>'+esc(r.mode||'unknown')+' · findings '+r.summary.confirmedFindings+' · '+esc(r.createdAt||'')+'</small></a>').join('')||'<p class="muted">No local runs found. <a href="/get-started">Run your first scan to see evidence here.</a></p>';
  const summary=selected?.summary||{};
  const findings=selected?.result?.findings||[];
  const collisions=selected?.collisions?.candidates||selected?.collisions?.collisionCandidates||[];
  const businessTruth=selected?.businessTruth||selected?.result?.businessTruth||[];
  const escJson=v=>esc(JSON.stringify(v??{},null,2));
  const kpi=(label,value)=>'<div class="kpi"><b>'+esc(label)+'</b><div>'+esc(value)+'</div></div>';
  const status=(label,value,kind)=>'<span class="'+esc(kind)+'"><b>'+esc(label)+':</b> '+esc(value)+'</span>';
  const findingHtml=findings.map(f=>'<article class="finding"><div><strong>'+esc(f.code)+'</strong><span class="pill">'+esc(f.severity)+'</span><span class="pill">'+esc(f.confidence||'observed')+'</span></div><h3>'+esc(f.title)+'</h3><div class="muted">'+esc(f.page||'')+' · persona '+esc(f.persona||'n/a')+'</div><details><summary>Evidence payload</summary><pre>'+escJson(f.evidence)+'</pre></details></article>').join('')||'<p class="muted">None recorded.</p>';
  const timelineHtml=timeline.slice().reverse().map(e=>'<div class="event"><b>'+esc(e.type||e.parseError||'event')+'</b><small>'+esc(e.at||'')+' · seq '+esc(e.seq??'')+'</small><pre>'+escJson(e.payload??e)+'</pre></div>').join('')||'<p class="muted">No evidence entries.</p>';
  let runId = null;
  let baselineRunId = null;
  let currentResultRunId = null;
  const artifacts=(selected?.artifacts||[]).map(a=>'<a href="/api/evidence/runs/'+encodeURIComponent(selected.id)+'/artifact?name='+encodeURIComponent(a)+'" target="_blank" rel="noreferrer">'+esc(a)+'</a>').join(' · ')||'None';
  let detail;
  if (selected) {
    runId = selected.behavioralImpact?.baseline?.runId ?? selected.behavioralImpact?.currentResult?.runId ?? null;
    baselineRunId = selected.behavioralImpact?.baseline?.runId ?? null;
    currentResultRunId = selected.behavioralImpact?.currentResult?.runId ?? null;
    detail = '<div class="card"><h2>'+esc(selected.runId)+'</h2><p>'+esc(selected.target||'')+' · mode '+esc(selected.mode||'')+'</p><p>'+status('Evidence chain',verification?.valid?'VALID':'INVALID',verification?.valid?'ok':'bad')+' · '+status('Authorization',selected.authorization===true?'authorized':selected.authorization===false?'not-authorized':'unknown',selected.authorization===true?'ok':'warn')+'</p><p><a href="/api/evidence/runs/'+encodeURIComponent(selected.id)+'/artifact?name=result.json">result.json</a> · <a href="/api/evidence/runs/'+encodeURIComponent(selected.id)+'/artifact?name=manifest.json">manifest.json</a> · <a href="/api/evidence/runs/'+encodeURIComponent(selected.id)+'/artifact?name=report.html" target="_blank" rel="noreferrer">report.html</a></p></div>'+
      '<div class="kpis">'+kpi('Pages',summary.pagesVisited)+kpi('States',summary.statesObserved)+kpi('Actions',summary.actionsInventoried)+kpi('Safe transitions',summary.safeActionsExecuted)+kpi('Findings',summary.confirmedFindings)+kpi('Truth checks',summary.businessTruthChecks)+kpi('Truth contradictions',summary.businessTruthContradictions)+kpi('High',summary.high)+kpi('Medium',summary.medium)+kpi('Low',summary.low)+'</div>'+
      '<div class="grid2"><div class="card"><h2>Confirmed findings</h2>'+findingHtml+'</div><div class="card"><h2>Business Truth</h2><pre>'+escJson(businessTruth)+'</pre></div></div>'+
      '<div class="grid2"><div class="card"><h2>Persona collisions</h2><p>'+esc(collisions.length)+' candidate(s) · candidates require policy/human review; no automatic defect claim.</p><pre>'+escJson(selected.collisions)+'</pre></div><div class="card"><h2>Sentinel & change impact</h2><pre>'+escJson({sentinel:selected.sentinel,changeImpact:selected.changeImpact,coverage:selected.coverage})+'</pre></div></div>'+
      '<div class="grid2"><div class="card"><h2>Evidence Correlation</h2><p>Artifacts are correlated by run identifier (runId) when available and share the same evidence bundle for validation.</p><pre>'+escJson({runId: runId || null, baselineRunId: baselineRunId || null, currentResultRunId: currentResultRunId || null, behavioralImpactValidation: {confirmed: selected.behavioralImpact?.summary?.confirmed || 0, likely: selected.behavioralImpact?.summary?.likely || 0, unknown: selected.behavioralImpact?.summary?.unknown || 0}, behavioralImpactRelationships: {totalWithRelationships: selected.behavioralImpact?.impactClaims?.filter(c => c.relationships && c.relationships.length > 0).length || 0, sampleRelationships: selected.behavioralImpact?.impactClaims?.filter(c => c.relationships && c.relationships.length > 0).slice(0, 3).map(c => ({component: c.component, relationships: c.relationships})) || []}, causalBridgeStatus: selected.causalBridge?.status || 'unknown', causalBridgeReady: selected.causalBridge?.proofReadiness?.fullCausalProofReady ? 'full-proof-ready' : selected.causalBridge?.proofReadiness?.replayProvenReady ? 'replay-proof-ready' : 'not-ready', personaCollisionCount: selected.collisions?.summary?.collisionCandidates || 0, testField: "test-value"})+ '</pre></div><div class=\"card\"><h2>Correlation Details</h2><p>This dashboard stores artifacts per run. The behavioral impact map explicitly includes runId in its baseline and currentResult sections. The causal evidence bridge and persona collisions artifacts are stored in the same run directory. Behavioral impact map claims are validated against the evidence bundle (same as the timeline) when evidence is available. When validation succeeds, the supporting evidence is referenced in the claim\'s relationships field. The causal evidence bridge uses evidence references from the same evidence bundle. Relationship information is derived from validated evidence and is integrity-protected by the evidence chain signature.</p></div></div>'+
      '<div class="grid2"><div class="card"><h2>Behavioral Impact Map</h2>'+(selected.behavioralImpact ? '<pre>'+escJson(selected.behavioralImpact)+'</pre>' : '<p class="muted">Not recorded.</p>')+'</div><div class="card"><h2>Causal Evidence Bridge</h2>'+(selected.causalBridge ? '<pre>'+escJson(selected.causalBridge)+'</pre>' : '<p class="muted">Not recorded.</p>')+'</div></div>'+
      '<div class="card"><h2>Evidence timeline</h2><div class="timeline">'+timelineHtml+'</div></div>'+
      '<div class="card"><h2>Integrity verification</h2><pre>'+escJson(verification)+'</pre><h3>Artifacts</h3><p>'+artifacts+'</p></div>';
  } else {
    detail = '<div class="card"><h2>Select a run</h2><p class="muted">Choose an existing local WITNESS run from the left. This dashboard is read-only and does not mutate the application or evidence.</p></div>';
  }
  const errorHtml=error?'<div class="card"><p class="bad">'+esc(error)+'</p></div>':'';
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WITNESS Evidence Dashboard</title>'+
    '<style>:root{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#171717;background:#f5f6f8}*{box-sizing:border-box}body{margin:0}header{position:sticky;top:0;z-index:3;background:#171717;color:#fff;padding:14px 20px;display:flex;justify-content:space-between;gap:16px;align-items:center}header h1{font-size:18px;margin:0}.layout{display:grid;grid-template-columns:320px 1fr;min-height:calc(100vh - 58px)}aside{background:#fff;border-right:1px solid #ddd;padding:16px;overflow:auto}.main{padding:18px;max-width:1500px;width:100%;margin:0 auto}.card{background:#fff;border:1px solid #ddd;border-radius:14px;padding:15px;margin:0 0 14px}.run{display:block;width:100%;text-align:left;background:#fff;color:#171717;border:1px solid #ddd;border-radius:10px;padding:10px;margin:7px 0;text-decoration:none}.run.active{border-color:#171717;box-shadow:0 0 0 2px #17171711}.run strong{display:block}.run small{display:block;color:#666;margin-top:4px}.muted{color:#70757d}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}.kpi{border:1px solid #ddd;border-radius:12px;padding:12px;background:#fff}.kpi b{display:block;font-size:12px;color:#666}.kpi div{font-size:24px;font-weight:750;margin-top:3px}.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}.finding{border:1px solid #ddd;border-radius:10px;padding:12px;margin:8px 0}.pill{display:inline-block;border:1px solid #bbb;border-radius:999px;padding:2px 7px;font-size:11px;margin-left:5px}pre{white-space:pre-wrap;overflow:auto;background:#f3f4f6;border-radius:9px;padding:11px;font-size:12px}.timeline{max-height:520px;overflow:auto}.event{border-left:3px solid #bbb;padding:8px 10px;margin:6px 0;background:#fafafa}.event b{font-size:12px}.event small{display:block;color:#666;margin-bottom:4px}a{color:inherit}.ok{color:#126b2d}.bad{color:#9a1f1f}.warn{color:#8a5b00}@media(max-width:860px){.layout{grid-template-columns:1fr}aside{border-right:0;border-bottom:1px solid #ddd;max-height:320px}}</style></head>'+
    '<body><header><h1>WITNESS — Evidence Dashboard</h1><a href="/evidence" class="muted">All runs</a></header><div class="layout"><aside>'+runLinks+'</aside><section class="main">'+errorHtml+detail+'</section></div></body></html>';
}
