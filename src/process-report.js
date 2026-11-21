import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PROCESS_ANALYSIS_SCHEMA } from './process-mining.js';

export const PROCESS_REPORT_SCHEMA = 'witness-process-report.v1';
export const MAX_REPORT_VARIANTS = 50;
export const MAX_REPORT_TRANSITIONS = 100;
export const MAX_REPORT_DRIFT_ENTRIES = 50;
const MAX_PATH_STEPS = 30;

const INPUT_SCHEMAS = Object.freeze({
  readiness: 'witness-process-readiness.v1',
  insights: 'witness-process-insights.v1',
  model: 'witness-process-model-discovery.v1',
  drift: 'witness-process-variant-drift.v1'
});

const WITNESS_VERSION = (() => {
  try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return 'unknown'; }
})();

export class ProcessReportError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessReportError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessReportError(code, message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function fingerprint(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function displayValue(value) {
  if (value === null || value === undefined) return '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function percent(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—';
}

function count(value) {
  return Number.isFinite(value) ? Number(value).toLocaleString('en-US') : '—';
}

export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
  if (ms < 1_000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  if (ms < 3_600_000) return `${minutes} min ${Math.round((ms % 60_000) / 1_000)} s`;
  const hours = Math.floor(ms / 3_600_000);
  if (ms < 86_400_000) return `${hours} h ${Math.floor((ms % 3_600_000) / 60_000)} min`;
  return `${Math.floor(ms / 86_400_000)} d ${Math.floor((ms % 86_400_000) / 3_600_000)} h`;
}

function pathHtml(activities) {
  if (!Array.isArray(activities)) return '—';
  const shown = activities.length > MAX_PATH_STEPS
    ? [...activities.slice(0, 15), `… ${activities.length - 25} more steps …`, ...activities.slice(-10)]
    : activities;
  return shown.map((step) => `<span class="step">${esc(step)}</span>`).join('<span class="arrow" aria-hidden="true">→</span><span class="sr-only">then</span>');
}

function table(label, headers, rows) {
  if (!rows.length) return '';
  return `<div class="table-wrap" role="region" aria-label="${esc(label)}" tabindex="0"><table><thead><tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.join('')}</tr>`).join('')}</tbody></table></div>`;
}

const td = (value, cls = '') => `<td${cls ? ` class="${cls}"` : ''}>${value}</td>`;
const empty = (text) => `<p class="empty">${esc(text)}</p>`;

function validateInputs({ analysis, readiness, insights, model, drift, generatedAt }) {
  if (!isRecord(analysis) || analysis.schema !== PROCESS_ANALYSIS_SCHEMA) {
    fail('REPORT_ANALYSIS_INVALID', `The analysis input must be a ${PROCESS_ANALYSIS_SCHEMA} object.`);
  }
  if (!isRecord(analysis.summary) || !Array.isArray(analysis.variants)) {
    fail('REPORT_ANALYSIS_INVALID', 'The analysis input has no summary or variants. Re-run "witness process analyze".');
  }
  for (const [name, value] of Object.entries({ readiness, insights, model, drift })) {
    if (value !== null && value !== undefined && (!isRecord(value) || value.schema !== INPUT_SCHEMAS[name])) {
      fail('REPORT_INPUT_SCHEMA_INVALID', `The ${name} input must be a ${INPUT_SCHEMAS[name]} object.`, { input: name });
    }
  }
  if (typeof generatedAt !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(generatedAt) || !Number.isFinite(Date.parse(generatedAt))) {
    fail('REPORT_GENERATED_AT_INVALID', 'generatedAt must be an ISO-8601 timestamp with an explicit timezone.');
  }
  const analysisFingerprint = fingerprint(analysis);
  // Insights and model reports record the fingerprint of the exact analysis they
  // were built from, so a pairing with another analysis is refused, not reported.
  const insightsFingerprint = insights ? (insights.sourceFingerprints?.analysis ?? insights.sources?.analysis?.fingerprint) : undefined;
  if (insights && insightsFingerprint !== analysisFingerprint) {
    fail('REPORT_INPUT_MISMATCH', 'The insights report was generated from a different analysis file.', { input: 'insights' });
  }
  if (model && model.source?.analysisFingerprint !== analysisFingerprint) {
    fail('REPORT_INPUT_MISMATCH', 'The process model was discovered from a different analysis file.', { input: 'model' });
  }
  return analysisFingerprint;
}

function sourceDescription(analysis) {
  if (analysis.sourceAdapter?.semanticScope === 'witness-exploration-session') {
    return {
      label: 'Observed in an authorized WITNESS browser exploration',
      note: 'Each case is one WITNESS exploration session (one per persona), not a business case. Activities describe exploration steps.'
    };
  }
  const format = analysis.sourceInput?.format;
  if (typeof format === 'string' && format) {
    return {
      label: `Imported from ${format.toUpperCase()} source data`,
      note: 'Event meaning, case identity and completeness depend on the source-system export, which WITNESS did not observe.'
    };
  }
  return { label: 'Supplied event log', note: 'The origin of this event log was not declared, so its completeness is unknown.' };
}

function verdictFor(analysis, readiness, insights) {
  if (analysis.comparable !== true || analysis.status !== 'complete') {
    return { tone: 'bad', label: 'INCOMPLETE', headline: 'The recorded data is incomplete, so this report draws no process conclusions.', detail: 'Resolve the data-quality issues listed below and re-run the analysis.' };
  }
  if (readiness?.status === 'BLOCKED_NON_COMPARABLE') {
    return { tone: 'bad', label: 'BLOCKED', headline: 'The readiness gate blocked this data from comparable analysis.', detail: 'See the readiness checks below.' };
  }
  if (readiness?.status === 'REVIEW_REQUIRED' || insights?.decision?.sampleIsBelowMinimum === true) {
    return { tone: 'warn', label: 'REVIEW REQUIRED', headline: 'The data is structurally sound, but sample size or process boundaries need review before relying on patterns.', detail: 'Findings below describe what was recorded; treat recurring-pattern conclusions as provisional.' };
  }
  if (!readiness) {
    return { tone: 'warn', label: 'NOT ASSESSED', headline: 'The data is structurally sound, but no readiness assessment was supplied.', detail: 'Run "witness process readiness" and include it with --readiness before relying on patterns.' };
  }
  return { tone: 'ok', label: 'EXPLORATORY', headline: 'The data passed the configured readiness thresholds for exploratory analysis.', detail: 'This is exploratory evidence, not a certification or proof of cause.' };
}

function renderReadiness(readiness, analysis) {
  if (!readiness) return empty('No readiness assessment was supplied. Run "witness process readiness" and pass it with --readiness.');
  const parts = [];
  if (analysis.runId && readiness.input?.runId && readiness.input.runId !== analysis.runId) {
    parts.push(`<p class="notice warn">The readiness assessment is for run <code>${esc(readiness.input.runId)}</code>, but this report is for run <code>${esc(analysis.runId)}</code>. Confirm they describe the same data.</p>`);
  }
  parts.push(`<p>Readiness status: <strong>${esc(readiness.status)}</strong></p>`);
  const checks = Array.isArray(readiness.checks) ? readiness.checks : [];
  parts.push(table('Readiness checks', ['Check', 'Result', 'Detail'], checks.map((c) => [
    td(esc(c.code)), td(`<span class="pill ${c.status === 'PASS' ? 'ok' : c.status === 'BLOCK' ? 'bad' : 'warn'}">${esc(c.status)}</span>`), td(esc(c.message))
  ])));
  const d = readiness.decision ?? {};
  const flag = (label, value, yes = 'allowed', no = 'not allowed') => `<li>${esc(label)}: <strong>${value === true ? esc(yes) : esc(no)}</strong></li>`;
  parts.push(`<ul class="flags">${[
    flag('Exploratory analysis', d.exploratoryAnalysisAllowed),
    flag('Baseline comparison', d.baselineComparisonEligible, 'eligible', 'not eligible'),
    flag('Automated operational pattern findings', d.automatedOperationalPatternInsightsAllowed),
    flag('End-to-end lifecycle completeness', d.endToEndLifecycleCompletenessEstablished, 'established', 'not established'),
    flag('Production readiness', d.productionReady, 'established', 'not established')
  ].join('')}</ul>`);
  const actions = Array.isArray(readiness.nextActions) ? readiness.nextActions : [];
  const unique = [...new Map(actions.map((a) => [a.action, a])).values()];
  if (unique.length) parts.push(`<h3>Recommended next steps</h3><ol>${unique.map((a) => `<li>${esc(a.action)}</li>`).join('')}</ol>`);
  return parts.join('');
}

function renderInsights(insights) {
  if (!insights) return empty('No findings report was supplied. Run "witness process insights" and pass it with --insights.');
  const rtl = insights.locale === 'ar';
  const cards = (Array.isArray(insights.insights) ? insights.insights : []).map((item) => {
    const evidence = Array.isArray(item.evidence) ? item.evidence : [];
    const caveats = Array.isArray(item.caveats) ? item.caveats : [];
    return `<article class="finding">
<div class="finding-meta"><span class="pill ${item.severity === 'high' ? 'bad' : item.severity === 'medium' ? 'warn' : 'info'}">Severity: ${esc(item.severity)}</span><span class="pill">Confidence: ${esc(item.confidence)}</span><span class="pill">Basis: rule-based reading of recorded events</span></div>
<h3>${esc(item.title)}</h3>
<p><strong>What was found.</strong> ${esc(item.explanation)}</p>
<p><strong>Recommended next step.</strong> ${esc(item.recommendedAction)}</p>
${caveats.length ? `<p class="muted"><strong>Limits.</strong> ${caveats.map(esc).join(' ')}</p>` : ''}
${table(`Evidence for ${item.title}`, ['Source', 'Field', 'Value'], evidence.map((e) => [td(esc(e.source)), td(`<code>${esc(e.path)}</code>`), td(esc(displayValue(e.value)))]))}
<p class="fineprint">Finding ID <code>${esc(item.id)}</code></p>
</article>`;
  });
  return `<div lang="${esc(insights.locale ?? 'en')}"${rtl ? ' dir="rtl"' : ''}>
${insights.executiveSummary ? `<p>${esc(insights.executiveSummary)}</p>` : ''}
${insights.decision?.operationalRecommendationsAllowed === false ? '<p class="notice warn">Operational recommendations were suppressed because the source data is not comparable.</p>' : ''}
${cards.length ? cards.join('') : empty('The findings report contains no findings.')}
</div>`;
}

function renderVariants(analysis) {
  const total = analysis.summary.totalCases;
  const variants = [...analysis.variants].sort((a, b) => (b.frequency - a.frequency) || (a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0));
  const shown = variants.slice(0, MAX_REPORT_VARIANTS);
  if (!shown.length) return empty('No process paths were recorded.');
  return `${table('Observed process paths', ['#', 'Cases', 'Share', 'Steps', 'Path'], shown.map((v, i) => [
    td(String(i + 1), 'num'), td(count(v.frequency), 'num'), td(total > 0 ? percent(v.frequency / total) : '—', 'num'), td(count(v.activities?.length), 'num'), td(pathHtml(v.activities), 'path')
  ]))}${variants.length > shown.length ? `<p class="fineprint">Showing the ${shown.length} most frequent of ${count(variants.length)} paths. The full list is in the analysis JSON.</p>` : ''}`;
}

function renderModel(model) {
  if (!model) return empty('No process model was supplied. Run "witness process discover-model" and pass it with --model.');
  if (model.comparable !== true) return empty('The process model is not available because the analysis was not comparable.');
  const s = model.structure ?? {};
  const list = (items, render) => (Array.isArray(items) && items.length ? `<ul>${items.map(render).join('')}</ul>` : '<p class="muted">None observed.</p>');
  const transitions = Array.isArray(model.model?.transitions) ? model.model.transitions : [];
  const shown = [...transitions].sort((a, b) => (b.frequency - a.frequency)).slice(0, MAX_REPORT_TRANSITIONS);
  return `<div class="kpis small">${[
    ['Activities', model.complexity?.activityCount], ['Transitions', model.complexity?.transitionCount], ['Branch points', model.complexity?.branchPointCount],
    ['Merge points', model.complexity?.mergePointCount], ['Loops (cycles)', model.complexity?.cycleCount], ['Rare transitions', model.coverage?.rareTransitionCount]
  ].map(([label, value]) => `<div class="kpi"><div class="kpi-value">${esc(count(value))}</div><div class="kpi-label">${esc(label)}</div></div>`).join('')}</div>
<div class="two-col">
<div><h3>Where paths branch</h3>${list(s.branchPoints, (b) => `<li>After <strong>${esc(b.activity)}</strong>: ${b.successors.map(esc).join(', ')}</li>`)}</div>
<div><h3>Rework loops</h3>${list(s.cycles, (c) => `<li>${c.activities.map(esc).join(' ⇄ ')}</li>`)}${list(s.selfLoops, (l) => `<li><strong>${esc(l.activity)}</strong> repeats directly (${count(l.frequency)} times)</li>`)}</div>
<div><h3>Steps with no path to an end</h3>${list(s.noPathToEnd, (a) => `<li>${esc(a)}</li>`)}</div>
<div><h3>Steps unreachable from a start</h3>${list(s.unreachableFromStart, (a) => `<li>${esc(a)}</li>`)}</div>
</div>
<h3>Most frequent transitions</h3>
${table('Directly-follows transitions', ['From', 'To', 'Times', 'Cases', 'Median wait'], shown.map((t) => [td(esc(t.from)), td(esc(t.to)), td(count(t.frequency), 'num'), td(count(t.caseCount), 'num'), td(esc(formatDuration(t.waitingTime?.p50Ms)), 'num')]))}
${transitions.length > shown.length ? `<p class="fineprint">Showing ${shown.length} of ${count(transitions.length)} transitions.</p>` : ''}`;
}

function renderTiming(analysis) {
  const cycle = analysis.performance?.cycleTime;
  const wait = analysis.performance?.interEventWaitingTime;
  if (!cycle && !wait) return empty('No timing data is available.');
  const row = (label, d) => [td(esc(label)), td(count(d?.sampleCount), 'num'), td(esc(formatDuration(d?.p50Ms)), 'num'), td(esc(formatDuration(d?.p90Ms)), 'num'), td(esc(formatDuration(d?.p95Ms)), 'num'), td(esc(formatDuration(d?.maxMs)), 'num')];
  return `${table('Timing', ['Measure', 'Samples', 'Median', 'p90', 'p95', 'Longest'], [row('Case span (first to last recorded event)', cycle), row('Wait between consecutive events', wait)])}
<p class="fineprint">Durations are differences between recorded timestamps. They do not measure working time, and they do not explain why a step took long. Percentiles use nearest-rank.</p>`;
}

function renderDrift(drift, analysis) {
  if (!drift) return empty('No baseline or earlier-run comparison was supplied. Run "witness process baseline compare" or "witness process drift" and pass it with --drift.');
  const parts = [];
  const comparedRun = drift.currentRunId ?? null;
  const baseRun = drift.baselineRunId ?? drift.previousRunId ?? null;
  parts.push(`<p>Compared run <code>${esc(comparedRun ?? 'unknown')}</code> against ${drift.baselineRunId ? 'the original baseline run' : 'run'} <code>${esc(baseRun ?? 'unknown')}</code>.</p>`);
  if (analysis.runId && comparedRun && comparedRun !== analysis.runId) {
    parts.push(`<p class="notice warn">The comparison's current run (<code>${esc(comparedRun)}</code>) differs from this report's run (<code>${esc(analysis.runId)}</code>). Confirm it describes the same data.</p>`);
  }
  if (drift.comparable !== true) {
    parts.push(`<p class="notice bad">The runs are not comparable (${(drift.reasons ?? []).map(esc).join(', ') || 'no reason recorded'}). No changes are reported, because a difference between them would not be meaningful.</p>`);
    return parts.join('');
  }
  const s = drift.summary ?? {};
  parts.push(`<div class="kpis small">${[['New paths', s.newVariants], ['Paths no longer seen', s.absentVariants], ['Frequency changes', s.frequencyChanged], ['Share shifts', s.shareShifted]]
    .map(([label, value]) => `<div class="kpi"><div class="kpi-value">${esc(count(value))}</div><div class="kpi-label">${esc(label)}</div></div>`).join('')}</div>`);
  const entries = Array.isArray(drift.entries) ? drift.entries.slice(0, MAX_REPORT_DRIFT_ENTRIES) : [];
  const labels = { NEW_VARIANT: 'New path', OBSERVED_VARIANT_ABSENT: 'No longer seen', FREQUENCY_CHANGED: 'Frequency changed', SHARE_CHANGED: 'Share shifted' };
  parts.push(entries.length
    ? table('Path changes', ['Change', 'Before', 'Now', 'Share change', 'Path'], entries.map((e) => [
      td(esc((e.driftTypes ?? []).map((t) => labels[t] ?? t).join(', '))), td(count(e.previousFrequency), 'num'), td(count(e.currentFrequency), 'num'),
      td(typeof e.proportionDelta === 'number' ? `${e.proportionDelta >= 0 ? '+' : ''}${(e.proportionDelta * 100).toFixed(1)} pts` : '—', 'num'), td(pathHtml(e.activities), 'path')
    ]))
    : '<p>No path changes were detected between the runs.</p>');
  if (Array.isArray(drift.entries) && drift.entries.length > entries.length) parts.push(`<p class="fineprint">Showing ${entries.length} of ${count(drift.entries.length)} changes.</p>`);
  parts.push('<p class="fineprint">A changed path is not automatically a regression, and a stable path is not proof that behavior is correct.</p>');
  return parts.join('');
}

function renderDataQuality(analysis) {
  const q = analysis.dataQuality ?? {};
  const issues = Array.isArray(q.issues) ? q.issues : [];
  const intro = `<p>${count(q.acceptedEventCount)} of ${count(q.inputEventCount)} events were accepted; ${count(q.rejectedEventCount)} were rejected. ${q.orderingAmbiguous ? 'Event order is ambiguous for some cases.' : ''}</p>`;
  if (!issues.length) return `${intro}<p>No data-quality issues were recorded.</p>`;
  return `${intro}${table('Data-quality issues', ['Issue', 'Event', 'Detail'], issues.map((i) => [td(esc(i.code)), td(esc(displayValue(i.eventIndex)), 'num'), td(esc(i.message))]))}${q.issuesTruncated ? `<p class="fineprint">Only the first ${issues.length} of ${count(q.issueCount)} issues are listed.</p>` : ''}`;
}

const STYLE = `:root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#15181c;background:#f4f6f8;line-height:1.55}
*{box-sizing:border-box}body{margin:0}main{max-width:1120px;margin:0 auto;padding:30px 20px 64px}
.hero{background:#12161b;color:#fff;border-radius:22px;padding:28px}.eyebrow{font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#c3ccd6}
h1{font-size:clamp(28px,4.5vw,44px);line-height:1.1;margin:8px 0 10px}.hero p{margin:0;color:#dde3ea}
.meta-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;padding:0;list-style:none}.meta{padding:6px 11px;border:1px solid #4a5560;border-radius:999px;font-size:13px;color:#e4e9ee}
.verdict{background:#fff;border:1px solid #dce2e8;border-radius:20px;padding:22px;margin-top:16px;display:grid;grid-template-columns:auto 1fr;gap:18px;align-items:start}
.badge{min-width:130px;text-align:center;padding:12px 14px;border-radius:14px;font-weight:900;letter-spacing:.06em}
.ok{background:#e6f4eb;color:#145c2e}.warn{background:#fff1d1;color:#6b4a00}.bad{background:#fbe4e4;color:#8a1f1f}.info{background:#e7eef8;color:#1f4778}
.verdict h2{margin:0 0 6px;font-size:21px}.verdict p{margin:0}
.section{background:#fff;border:1px solid #dce2e8;border-radius:20px;padding:22px;margin-top:16px}h2{margin:0 0 12px;font-size:22px}h3{font-size:16px;margin:18px 0 8px}
.muted,.fineprint{color:#5b6570}.fineprint{font-size:13px;margin-top:10px}.empty{padding:16px;border:1px dashed #b9c3cc;border-radius:12px;color:#4f5963}
.notice{padding:12px 14px;border-radius:12px}.kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin-bottom:14px}
.kpi{padding:14px;border:1px solid #e0e5ea;border-radius:14px;background:#fbfcfd}.kpi-value{font-size:28px;font-weight:900}.kpi-label{color:#5b6570;font-size:13px}
.kpis.small .kpi-value{font-size:22px}.two-col{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 22px}
.table-wrap{overflow-x:auto;border:1px solid #e0e5ea;border-radius:12px;margin-top:8px}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;padding:9px 11px;border-bottom:1px solid #edf0f2;vertical-align:top}th{background:#f6f8fa;font-weight:750}tr:last-child td{border-bottom:0}
td.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}td.path{min-width:280px}.step{display:inline-block;background:#eef2f6;border-radius:6px;padding:1px 6px;margin:2px 0;overflow-wrap:anywhere}
.arrow{color:#6b7682;margin:0 4px}.finding{border:1px solid #dce2e8;border-radius:16px;padding:16px;margin-top:12px}.finding h3{margin-top:10px}
.finding-meta{display:flex;gap:6px;flex-wrap:wrap}.pill{font-size:12px;padding:3px 9px;border:1px solid #c9d2da;border-radius:999px;color:#3c4650;background:#fff}
.pill.ok,.pill.warn,.pill.bad,.pill.info{border-color:transparent}code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.92em;overflow-wrap:anywhere}
ul.flags{padding-left:20px}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
footer{margin-top:22px;color:#5b6570;font-size:13px}.table-wrap:focus{outline:2px solid #1f4778;outline-offset:2px}
@media(max-width:900px){.kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:620px){main{padding:16px 10px 48px}.verdict{grid-template-columns:1fr}.two-col{grid-template-columns:1fr}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}td.path{min-width:0}th,td{padding:8px}table{font-size:13px}}
@media print{:root{background:#fff}.hero{background:#fff;color:#000;border:1px solid #999}.hero p,.meta,.eyebrow{color:#000}.section,.verdict,.finding{break-inside:avoid;border-color:#999}.table-wrap{overflow:visible}}`;

/**
 * Render a self-contained, script-free HTML report for people from existing
 * process-mining JSON. Every value from the inputs is HTML-escaped. The report
 * never states that a process is verified or correct; it reports what was
 * recorded, how complete it is, and what each finding rests on.
 */
export function renderProcessReportHtml({ analysis, readiness = null, insights = null, model = null, drift = null, generatedAt = new Date().toISOString() } = {}) {
  const analysisFingerprint = validateInputs({ analysis, readiness, insights, model, drift, generatedAt });
  const source = sourceDescription(analysis);
  const verdict = verdictFor(analysis, readiness, insights);
  const s = analysis.summary;
  const limitations = [...new Set([
    source.note,
    ...(analysis.performance?.measurementNotes ?? []),
    ...(readiness?.limitations ?? []),
    ...(insights?.limitations ?? []),
    ...(model?.limitations ?? [])
  ].filter((line) => typeof line === 'string' && line.trim()))];
  const inputs = [
    ['Analysis', analysis.schema, analysis.runId, analysisFingerprint],
    ...(readiness ? [['Readiness', readiness.schema, readiness.input?.runId, fingerprint(readiness)]] : []),
    ...(insights ? [['Findings', insights.schema, insights.sources?.analysis?.runId, fingerprint(insights)]] : []),
    ...(model ? [['Process model', model.schema, model.source?.runId, fingerprint(model)]] : []),
    ...(drift ? [['Comparison', drift.schema, drift.currentRunId, fingerprint(drift)]] : [])
  ];

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="WITNESS ${esc(WITNESS_VERSION)} ${PROCESS_REPORT_SCHEMA}">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>WITNESS Process Report — ${esc(analysis.runId ?? 'unnamed run')}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header class="hero">
<div class="eyebrow">WITNESS · Process report</div>
<h1>How the recorded process behaved</h1>
<p>${esc(source.label)}.</p>
<ul class="meta-row">
<li class="meta">Run <code>${esc(analysis.runId ?? 'not recorded')}</code></li>
<li class="meta">Data observed ${esc(analysis.observedAt ?? 'time not recorded')}</li>
<li class="meta">Report generated ${esc(generatedAt)}</li>
<li class="meta">WITNESS ${esc(WITNESS_VERSION)}</li>
</ul>
</header>

<section class="verdict" aria-labelledby="verdict-title">
<div class="badge ${verdict.tone}">${esc(verdict.label)}</div>
<div><h2 id="verdict-title">${esc(verdict.headline)}</h2><p>${esc(verdict.detail)}</p>
<p class="fineprint">Status describes data completeness and readiness. It is separate from the severity and confidence of individual findings, and it is never a certification that the process is correct.</p></div>
</section>

<section class="section" aria-labelledby="figures-title">
<h2 id="figures-title">At a glance</h2>
<div class="kpis">${[['Cases', s.totalCases], ['Events', s.totalEvents], ['Activities', s.activityCount], ['Distinct paths', s.variantCount], ['Transitions', s.transitionCount], ['Repeated steps', s.repeatedActivityOccurrences]]
    .map(([label, value]) => `<div class="kpi"><div class="kpi-value">${esc(count(value))}</div><div class="kpi-label">${esc(label)}</div></div>`).join('')}</div>
<p class="fineprint">${esc(source.note)}</p>
</section>

<section class="section" aria-labelledby="quality-title"><h2 id="quality-title">Data quality and readiness</h2>${renderDataQuality(analysis)}${renderReadiness(readiness, analysis)}</section>
<section class="section" aria-labelledby="findings-title"><h2 id="findings-title">Findings</h2>${renderInsights(insights)}</section>
<section class="section" aria-labelledby="paths-title"><h2 id="paths-title">Observed paths</h2>${renderVariants(analysis)}</section>
<section class="section" aria-labelledby="model-title"><h2 id="model-title">Process structure</h2>${renderModel(model)}</section>
<section class="section" aria-labelledby="timing-title"><h2 id="timing-title">Timing</h2>${renderTiming(analysis)}</section>
<section class="section" aria-labelledby="drift-title"><h2 id="drift-title">Change against an earlier run</h2>${renderDrift(drift, analysis)}</section>
<section class="section" aria-labelledby="limits-title"><h2 id="limits-title">What this report does not establish</h2><ul>${limitations.map((line) => `<li>${esc(line)}</li>`).join('')}</ul></section>

<section class="section" aria-labelledby="appendix-title">
<h2 id="appendix-title">Technical appendix</h2>
<p class="muted">Inputs this report was built from. Fingerprints are SHA-256 over canonical JSON; they identify content but do not authenticate who produced it.</p>
${table('Report inputs', ['Input', 'Schema', 'Run', 'Fingerprint'], inputs.map(([role, schema, runId, fp]) => [td(esc(role)), td(`<code>${esc(schema)}</code>`), td(`<code>${esc(runId ?? '—')}</code>`), td(`<code>${esc(fp)}</code>`)]))}
${analysis.activityLabelPolicy ? `<p>Activity label policy: <code>${esc(analysis.activityLabelPolicy)}</code></p>` : ''}
</section>
<footer>Generated by WITNESS ${esc(WITNESS_VERSION)}. This report describes recorded observations and rule-based readings of them. It is not proof of cause, business correctness or production readiness.</footer>
</main>
</body>
</html>
`;
  return {
    html,
    summary: {
      schema: PROCESS_REPORT_SCHEMA,
      status: verdict.label,
      comparable: analysis.comparable === true,
      runId: analysis.runId ?? null,
      inputs: inputs.map(([role]) => role.toLowerCase()),
      variantsTruncated: analysis.variants.length > MAX_REPORT_VARIANTS,
      bytes: Buffer.byteLength(html, 'utf8')
    }
  };
}
