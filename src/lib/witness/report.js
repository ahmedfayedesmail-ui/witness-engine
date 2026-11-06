import fs from 'node:fs/promises';
import path from 'node:path';

function esc(v){
  return String(v ?? '').replace(/[&<>"']/g,c=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

// Evidence links are relative artifact paths (evidence/x.png, replay/x.mjs) or http(s) URLs.
// Anything else with a scheme (javascript:, data:, vbscript:), protocol-relative URLs,
// backslashes and control/whitespace characters browsers strip before parsing are refused.
function safeHref(value){
  const raw=String(value ?? '');
  if (!raw || /[\u0000- \u007f\\]/.test(raw) || raw.startsWith('//')) return '';
  if (/^https?:\/\//i.test(raw)) return esc(raw);
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return '';
  return esc(raw);
}

export const REPORT_CSP="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

function findingCard(f){
  const evidence={...f.evidence};
  const replay=evidence?.reproduction?.replay||[];
  const screenshot=evidence?.screenshot
    ? `<a class="artifact-link" href="${safeHref(evidence.screenshot)}">Evidence screenshot</a>`
    : '';
  const replayScript=evidence?.replayScript
    ? `<a class="artifact-link" href="${safeHref(evidence.replayScript)}">Replay script</a>`
    : '';
  return `<article class="finding">
    <div class="finding-meta">
      <strong>${esc(f.code)}</strong>
      <span class="pill">${esc(f.severity)}</span>
      <span class="pill">${esc(f.confidence||'observed')}</span>
    </div>
    <h3>${esc(f.title)}</h3>
    ${f.outcome?.explanation ? `<p class="explanation"><strong>${esc(f.outcome.class)}:</strong> ${esc(f.outcome.explanation)}${f.outcome.needs ? ` <span class="muted">To decide it: ${esc(f.outcome.needs)}</span>` : ''}</p>` : ''}
    <p class="muted">${esc(f.page)} · persona ${esc(f.persona||'n/a')}</p>
    <div class="finding-links">${screenshot}${replayScript}</div>
    ${replay.length ? `<h4>Replay</h4><ol>${replay.map(s=>`<li>${esc(s)}</li>`).join('')}</ol>` : ''}
    <details><summary>Observed evidence</summary><pre>${esc(JSON.stringify(evidence,null,2))}</pre></details>
  </article>`;
}

// One row per business-truth check: what the page was checked for, what the authorized read showed, the verdict,
// why, and the evidence to reproduce it. The raw observations stay available below the table.
function expectedText(e={}){
  if(e.equalsClaim!==undefined) return 'the value the page showed'+(e.shown!==undefined?' ('+JSON.stringify(e.shown)+')':'');
  if(e.equals!==undefined) return JSON.stringify(e.equals);
  if(e.oneOf) return 'one of '+JSON.stringify(e.oneOf);
  if(e.notEquals!==undefined) return 'not '+JSON.stringify(e.notEquals);
  return 'present';
}
function claimTable(result){
  const observations=Array.isArray(result?.businessTruth)?result.businessTruth:[];
  if(!observations.length) return '';
  const findings=new Map((result.findings||[]).filter(f=>f.code==='BUSINESS-TRUTH-001').map(f=>[f.evidence?.checkId,f]));
  const rows=observations.map(o=>{
    const f=findings.get(o.checkId);
    const state=(o.state?.assertions||[]).map(a=>`${esc(a.path)}: observed ${esc(JSON.stringify(a.observed ?? null))}, expected ${esc(expectedText(a.expected))} (${a.ok?'agrees':'differs'})`).join('<br>');
    const links=[f?.evidence?.screenshot?`<a class="artifact-link" href="${safeHref(f.evidence.screenshot)}">Screenshot</a>`:'',f?.evidence?.replayScript?`<a class="artifact-link" href="${safeHref(f.evidence.replayScript)}">Replay</a>`:''].filter(Boolean).join(' ');
    return `<tr class="claim"><td>${esc(o.checkId)}</td><td>${esc(o.browser?.url||'')}</td><td><strong>${esc(o.verdict)}</strong><br><span class="muted">${esc(o.outcome?.class||o.inconclusiveReason||'')}</span></td>
      <td>${state||'<span class="muted">not read</span>'}<br><span class="muted">${esc(o.api?.url||'')}${o.api?.status!=null?' · status '+esc(o.api.status):''}</span></td>
      <td>${esc(o.outcome?.explanation||'')}${o.outcome?.needs?` <span class="muted">To decide it: ${esc(o.outcome.needs)}</span>`:''}</td><td>${links||'<span class="muted">none</span>'}</td></tr>`;
  }).join('');
  return `<table class="claims"><caption class="muted">Each check compares what the page showed with the authorized, read-only state.</caption>
    <thead><tr><th scope="col">Check</th><th scope="col">Page</th><th scope="col">Verdict</th><th scope="col">State read</th><th scope="col">Why</th><th scope="col">Evidence</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function verdictFor(result){
  const summary=result?.summary||{};
  const blocked=Array.isArray(summary.blocked)?summary.blocked:[];
  const findings=Number(summary.confirmedFindings||0);
  const contradictions=Number(summary.businessTruthContradictions||0);

  if(blocked.length){
    return {
      label:'BLOCKED',
      tone:'bad',
      title:'The scan did not complete within the intended execution path.',
      detail:`Blocked conditions: ${blocked.length}. Treat this report as incomplete evidence, not as a clean release signal.`
    };
  }
  if(findings>0 || contradictions>0){
    return {
      label:'REVIEW',
      tone:'warn',
      title:'Observed evidence requires review before release.',
      detail:`${findings} confirmed finding(s) and ${contradictions} business-truth contradiction(s) were recorded in the observed scope.`
    };
  }
  return {
    label:'PASS',
    tone:'ok',
    title:'No confirmed findings were observed in the recorded scope.',
    detail:'This is an evidence-backed result for the authorized scope; it is not a universal clean bill for the entire application.'
  };
}

function metricCard(label,value){
  return `<div class="kpi"><div class="kpi-value">${esc(Number.isFinite(Number(value))?Number(value).toLocaleString():'0')}</div><div class="kpi-label">${esc(label)}</div></div>`;
}

function pretty(value){
  return esc(JSON.stringify(value ?? {},null,2));
}

function section(title,body,id){
  return `<section class="section" id="${esc(id)}"><div class="section-heading"><h2>${esc(title)}</h2></div>${body}</section>`;
}

export async function buildReport(result,output){
  const summary=result?.summary||{};
  const repo=result?.repository;
  const verdict=verdictFor(result);

  const findingsHtml=(result.findings||[]).map(findingCard).join('')
    || '<div class="empty">No confirmed findings were recorded.</div>';

  const repoHtml=repo
    ? `<div class="scope-item"><strong>Repository</strong><span>${esc(repo.root)} · ${repo.scannedFiles||0} files · ${repo.routes?.length||0} route candidates · ${repo.api?.length||0} backend candidates</span></div>`
    : '<div class="scope-item"><strong>Repository</strong><span>Not supplied for this run.</span></div>';

  const auth= result?.authorization?.authorized === true ? 'Authorized' : 'Not authorized / limited';
  // The guard is partial protection; the report must never read as "no writes possible".
  const guard=result?.writeGuard;
  const writeGuardText=guard?.installed
    ? `Partial protection: ${guard.blockedWrites||0} HTTP writes and ${guard.blockedSockets||0} WebSocket and ${guard.blockedRealtime||0} WebRTC/WebTransport connections refused, ${guard.allowedReadPosts||0} allowlisted read POSTs sent. GET requests are not blocked unless their URL names a state-changing action (${guard.blockedGets||0} refused); ${guard.unverifiedReads||0} API reads were sent without operation-level evidence. See writeGuard.coverage.limitations.`
    : 'Not active for this run.';
  const licensePlan=result?.license?.plan || 'n/a';
  // A development license is never shown as a paid plan.
  const unlicensedDev=result?.license?.trust==='UNLICENSED-DEV';

  const businessTruthWarnings=Array.isArray(result.businessTruthWarnings)?result.businessTruthWarnings:[];
  const businessTruthWarningHtml=businessTruthWarnings.length
    ? `<div class="empty"><strong>Scope warning:</strong> ${businessTruthWarnings.map(w=>esc(w.message)).join('<br>')}</div>`
    : '';
  const businessTruthHtml=businessTruthWarningHtml+(summary.businessTruthChecks !== undefined
    ? `<div class="two-col">
        <div class="mini-card"><strong>Read-only checks</strong><span>${esc(summary.businessTruthChecks)}</span></div>
        <div class="mini-card"><strong>Contradictions</strong><span>${esc(summary.businessTruthContradictions||0)}</span></div>
      </div>
      ${claimTable(result)}
      <details class="json-detail"><summary>Business-truth observations</summary><pre>${pretty(result.businessTruth||[])}</pre></details>`
    : '<div class="empty">No business-truth contract was applied to this run.</div>');

  // What this scan could and could not establish: the capability profile, unverified claims and coverage limits.
  const caps=result?.capabilities; const inv=result?.investigation||{};
  const checkRows=(caps?.checks||[]).map(c=>`<li><strong>${esc(c.checkId)}</strong>: ${esc(c.status)}${c.reason?` (${esc(c.reason)}${c.argument?`, argument ${esc(c.argument)}`:''})`:''}${c.needs?` <span class="muted">${esc(c.needs)}</span>`:''}</li>`).join('');
  const limitRows=(inv.coverageLimitations||[]).map(l=>`<li>${esc(l.reason)} × ${esc(l.count)}: ${esc(l.required)}</li>`).join('');
  const unverifiedRows=(inv.unverifiedClaims||[]).slice(0,20).map(u=>`<li>${esc(u.page)}: ${esc(u.explanation)}</li>`).join('');
  const capabilityHtml=caps
    ? `<div class="scope"><div class="scope-item"><strong>Strategy</strong><span>${esc(caps.strategy==='state-verified'?'State-verified: business-truth checks read application state independently.':'Interface and network only: no state check is ready, so success claims are recorded as unverified, never confirmed.')}</span></div></div>
      ${checkRows?`<h4>Business-truth checks</h4><ul>${checkRows}</ul>`:''}
      ${unverifiedRows?`<h4>Claims not independently verified</h4><ul>${unverifiedRows}</ul>`:''}
      ${limitRows?`<h4>Not observable in this scan</h4><ul>${limitRows}</ul>`:''}
      <details class="json-detail"><summary>Capability profile</summary><pre>${pretty(caps)}</pre></details>`
    : '<div class="empty">No capability profile was recorded for this run.</div>';
  const baselineHtml=result?.baseline
    ? `<details class="json-detail"><summary>Behavior-change comparison</summary><pre>${pretty(result.baseline)}</pre></details>`
    : '<div class="empty">No baseline comparison was supplied.</div>';

  const coverageHtml=result?.coverage
    ? `<details class="json-detail"><summary>Coverage evidence</summary><pre>${pretty(result.coverage)}</pre></details>`
    : '<div class="empty">Coverage output was not present.</div>';

  const memoryHtml=result?.memory?.timeline
    ? `<details class="json-detail"><summary>Regression timeline</summary><pre>${pretty(result.memory.timeline)}</pre></details>`
    : '<div class="empty">No regression timeline was attached to this report.</div>';

  const sentinelHtml=result?.sentinel
    ? `<div class="two-col">
        <div class="mini-card"><strong>Gate</strong><span>${esc(result.sentinel.gate?.status||'n/a')}</span></div>
        <div class="mini-card"><strong>Risk</strong><span>${esc(result.sentinel.risk?.riskBand||'n/a')} · ${esc(result.sentinel.risk?.riskScore ?? 'n/a')}</span></div>
      </div>
      <details class="json-detail"><summary>Sentinel evidence</summary><pre>${pretty({
        risk:result.sentinel.risk,
        behavior:result.sentinel.behavior,
        gate:result.sentinel.gate,
        unknowns:result.sentinel.unknowns
      })}</pre></details>`
    : '<div class="empty">Application Sentinel output was not present.</div>';

  const evidenceActions=[
    ['manifest.json','Evidence manifest'],
    ['evidence.jsonl','Evidence timeline'],
    ['result.json','Structured run result'],
    ['report.html','This Behavioral Audit']
  ];

  const actionLinks=evidenceActions.map(([href,label])=>`<a class="artifact-tile" href="${href}"><strong>${esc(label)}</strong><span>${esc(href)}</span></a>`).join('');

  const html=`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WITNESS Behavioral Audit ${esc(result?.runId||'')}</title>
<style>
:root{
  font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
  color:#15181c;background:#f4f6f8;line-height:1.55;
}
*{box-sizing:border-box}
body{margin:0}
main{max-width:1220px;margin:0 auto;padding:34px 22px 72px}
.hero{background:#12161b;color:#fff;border-radius:26px;padding:30px;margin-bottom:18px}
.eyebrow{font-size:11px;font-weight:850;letter-spacing:.14em;text-transform:uppercase;color:#b8c2ce}
h1{font-size:clamp(32px,5vw,54px);line-height:1;margin:10px 0 12px;letter-spacing:-.04em}
.hero p{margin:0;color:#d5dde5}
.meta-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px}
.meta{padding:7px 11px;border:1px solid #39424d;border-radius:999px;font-size:12px;color:#d5dde5}
.verdict{background:#fff;border:1px solid #dce2e8;border-radius:22px;padding:22px;margin-bottom:18px}
.verdict-grid{display:grid;grid-template-columns:auto 1fr;gap:18px;align-items:start}
.verdict-badge{min-width:116px;text-align:center;padding:12px 14px;border-radius:16px;font-weight:900;letter-spacing:.08em}
.verdict-badge.ok{background:#e9f7ee;color:#176b36}.verdict-badge.warn{background:#fff4dc;color:#825b00}.verdict-badge.bad{background:#fde9e9;color:#9d2525}
.verdict h2{margin:0 0 6px;font-size:22px}.verdict p{margin:0}.fineprint{margin-top:12px;color:#66717c;font-size:13px}
.section{background:#fff;border:1px solid #dce2e8;border-radius:22px;padding:24px;margin-top:18px}
.section-heading{display:flex;justify-content:space-between;gap:14px;align-items:end;margin-bottom:14px}
h2{margin:0;font-size:24px;letter-spacing:-.02em}.muted{color:#66717c}.empty{padding:18px;border:1px dashed #cbd3da;border-radius:14px;color:#66717c}
.kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
.kpi{padding:16px;border:1px solid #e0e5ea;border-radius:16px;background:#fbfcfd}.kpi-value{font-size:32px;font-weight:900;letter-spacing:-.04em}.kpi-label{color:#66717c;font-size:13px}
.scope{display:grid;gap:10px}.scope-item{display:grid;grid-template-columns:180px 1fr;gap:16px;padding:13px 0;border-bottom:1px solid #edf0f2}.scope-item:last-child{border-bottom:0}
.two-col{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.mini-card{padding:16px;border:1px solid #e0e5ea;border-radius:16px;background:#fbfcfd;display:flex;justify-content:space-between;gap:14px}.mini-card strong{font-size:14px}.mini-card span{font-weight:800}
.finding{border:1px solid #dce2e8;border-radius:18px;padding:18px;margin-top:12px;background:#fff}.finding-meta{display:flex;gap:7px;flex-wrap:wrap;align-items:center}.pill{font-size:11px;padding:3px 8px;border:1px solid #cbd3da;border-radius:999px;color:#59636d}.finding h3{margin:10px 0 6px;font-size:19px}.finding-links{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}.artifact-link{font-size:13px;font-weight:800;text-decoration:none}
pre{overflow:auto;background:#f6f7f9;padding:14px;border-radius:12px;font-size:12px;line-height:1.5}
details{margin-top:12px}.json-detail{border-top:1px solid #edf0f2;padding-top:12px}.json-detail summary,.finding summary{cursor:pointer;font-weight:800}
ol{padding-left:22px}.artifact-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.artifact-tile{padding:15px;border:1px solid #dce2e8;border-radius:16px;text-decoration:none;color:inherit;background:#fbfcfd;display:grid;gap:4px}.artifact-tile span{font-size:12px;color:#66717c}
table.claims{width:100%;border-collapse:collapse;margin-top:14px;font-size:14px}table.claims caption{text-align:left;padding-bottom:8px}table.claims th,table.claims td{border-bottom:1px solid #edf0f2;padding:10px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
.cta{padding:18px;border-radius:16px;background:#f0f3f6}.cta code{background:#15181c;color:#fff;padding:3px 6px;border-radius:6px}
@media(max-width:950px){.kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.artifact-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:620px){main{padding:18px 12px 48px}.hero,.section,.verdict{border-radius:18px}.verdict-grid{grid-template-columns:1fr}.scope-item{grid-template-columns:1fr;gap:5px}.two-col{grid-template-columns:1fr}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.artifact-grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<main>
<section class="hero">
  <div class="eyebrow">WITNESS ENGINE · EVIDENCE-FIRST</div>
  <h1>Behavioral Audit</h1>
  <p>What WITNESS observed, what it concluded deterministically, and which evidence supports the result.</p>
  <div class="meta-row">
    <span class="meta">Run ${esc(result?.runId||'n/a')}</span>
    <span class="meta">Mode ${esc(result?.mode||'n/a')}</span>
    <span class="meta">Personas ${esc((result?.personas||[]).join(', ')||'n/a')}</span>
    <span class="meta">License ${esc(licensePlan)}${unlicensedDev ? ' · UNLICENSED-DEV' : ''}</span>
  </div>
  ${unlicensedDev ? '<p class="meta" role="note"><strong>UNLICENSED-DEV:</strong> produced with a development license in development mode. Not a paid WITNESS license.</p>' : ''}
</section>

<section class="verdict" aria-labelledby="verdict-title">
  <div class="verdict-grid">
    <div class="verdict-badge ${verdict.tone}">${verdict.label}</div>
    <div>
      <h2 id="verdict-title">Executive Verdict</h2>
      <p><strong>${esc(verdict.title)}</strong></p>
      <p class="muted">${esc(verdict.detail)}</p>
      <div class="fineprint">Release recommendation is derived only from observed WITNESS evidence. It is not a substitute for an explicit release gate or human review where required.</div>
    </div>
  </div>
</section>

${section('Evidence at a glance',`<div class="kpis">
  ${metricCard('Personas',summary.personasExecuted??0)}
  ${metricCard('Pages',summary.pagesVisited??0)}
  ${metricCard('States',summary.statesObserved??0)}
  ${metricCard('Actions',summary.actionsInventoried??0)}
  ${metricCard('Safe transitions',summary.safeActionsExecuted??0)}
  ${metricCard('Confirmed findings',summary.confirmedFindings??0)}
</div>`,'evidence-summary')}

${section('Scope & authorization',`<div class="scope">
  ${repoHtml}
  <div class="scope-item"><strong>Authorization</strong><span>${esc(auth)} · destructive actions remain denied by default</span></div>
  <div class="scope-item"><strong>Network write guard</strong><span>${esc(writeGuardText)}</span></div>
  <div class="scope-item"><strong>Browser runtime</strong><span>${esc(result?.browserRuntime||'n/a')}</span></div>
  <div class="scope-item"><strong>Start URL</strong><span>${esc(result?.startUrl||result?.url||'n/a')}</span></div>
</div>`,'scope')}

${section('Confirmed findings',findingsHtml,'findings')}

${section('Business Truth',businessTruthHtml,'business-truth')}

${section('What this scan could verify',capabilityHtml,'capabilities')}

${section('Behavior change & regression memory',baselineHtml+memoryHtml,'regression')}

${section('Coverage',coverageHtml,'coverage')}

${section('Application Sentinel',sentinelHtml,'sentinel')}

${section('Evidence chain & reproducibility',`
  <div class="artifact-grid">${actionLinks}</div>
  <div class="cta"><strong>Independent verification:</strong> run <code>witness verify --bundle ./witness-run</code>. Use the published evidence public key and <code>--require-evidence-signature</code> when publisher authenticity is required.</div>
`,'evidence')}

${section('Behavior graph',`<details><summary>Open graph evidence</summary><pre>${pretty(result?.graph||{})}</pre></details>
  <details><summary>Open contract observations</summary><pre>${pretty(result?.contracts||[])}</pre></details>`,'graph')}

</main>
</body>
</html>`;

  await fs.writeFile(path.join(output,'report.html'),html);
  return html;
}
