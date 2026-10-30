// Customer-facing claim verification report. Every value comes from a bundle's verified hash chain (evidence.jsonl)
// or its manifest; result.json, report.html and replay.json are outside the chain and are never read. A replay
// bundle is attached only when its own chain names this scan (run id, head hash and evidence digest).

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyEvidenceBundle } from './evidence.js';
import { compareReplay } from './finding-replay.js';
import { classifyObservation } from './outcomes.js';
import { redactSensitiveUrlText } from './url-redaction.js';

export const CLAIMS_REPORT_SCHEMA = 'witness-claims-report.v1';
const CODE = 'BUSINESS-TRUTH-001';

export class ClaimsReportError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'ClaimsReportError'; this.code = code; this.details = details; }
}

// `claims report --fail-on`: an exit code CI can gate on, from the report's own verdicts (a scan's exit code counts
// every finding). contradiction: 10 when a claim is CONTRADICTION. not-decided: that, or 21 when a claim is NOT DECIDED,
// a declared claim was not checked, or no claim was checked. A replay does not change a claim's verdict.
export const CLAIMS_FAIL_ON = Object.freeze(['contradiction', 'not-decided']);
export const CLAIMS_EXIT_CONTRADICTION = 10;
export const CLAIMS_EXIT_NOT_DECIDED = 21;

export function claimsExitCode(summary, failOn = null) {
  if (failOn === null || failOn === undefined) return 0;
  if (!CLAIMS_FAIL_ON.includes(failOn)) throw new ClaimsReportError('REPORT_FAIL_ON_INVALID', '--fail-on must be one of: ' + CLAIMS_FAIL_ON.join(', ') + '.');
  if (Number(summary?.contradictions) > 0) return CLAIMS_EXIT_CONTRADICTION;
  if (failOn === 'not-decided' && (Number(summary?.notDecided) > 0 || (summary?.unchecked || []).length > 0 || !Number(summary?.claims))) return CLAIMS_EXIT_NOT_DECIDED;
  return 0;
}

async function readChain(dir, publicKeys) {
  let verification;
  try { verification = await verifyEvidenceBundle(dir, {publicKeys}); } catch (e) { throw new ClaimsReportError('REPORT_BUNDLE_INVALID', 'The bundle could not be read: ' + e.message, {bundle: dir}); }
  if (!verification.valid || !verification.evidenceDigestValid) {
    const keyMissing = (verification.failures || []).includes('publisher-public-key-unavailable');
    throw new ClaimsReportError('REPORT_BUNDLE_INVALID', keyMissing
      ? 'The bundle is signed and its publisher key was not supplied (--evidence-public-key), so the signature cannot be checked.'
      : 'The evidence bundle does not verify, so no report is built from it.', {bundle: dir, failures: verification.failures});
  }
  const raw = await fs.readFile(path.join(dir, 'evidence.jsonl'), 'utf8');
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  // The bytes parsed here are the bytes that verified.
  if (crypto.createHash('sha256').update(raw).digest('hex') !== manifest.evidenceSha256) throw new ClaimsReportError('REPORT_BUNDLE_INVALID', 'The evidence changed while it was being read.', {bundle: dir});
  return {dir: path.resolve(dir), verification, manifest, entries: raw.split('\n').filter(Boolean).map(line => JSON.parse(line))};
}

const payloads = (entries, type) => entries.filter(e => e.type === type).map(e => e.payload || {});
const signedBy = (sig) => sig?.present && sig?.valid ? sig.kid : null;

// One row per business-truth observation, attributed to the persona whose run recorded it. An adjudication (the
// contradiction came from WITNESS's own blocking) relabels the latest contradiction for that check, as the scan does.
function claimRows(entries) {
  const configured = payloads(entries, 'scan.configured')[0] || {};
  const checks = new Map((configured.businessTruth || []).map(c => [c.id, c]));
  const rows = [];
  let persona = null;
  for (const e of entries) {
    const p = e.payload || {};
    if (e.type === 'persona.started') persona = p.id || null;
    else if (e.type === 'business-truth.initial-observed' || e.type === 'business-truth.observed') rows.push({observation: p, persona: p.persona || persona, afterAction: e.type === 'business-truth.observed', check: checks.get(p.checkId) || {id: p.checkId}});
    else if (e.type === 'business-truth.adjudicated') { const row = rows.findLast(r => r.observation.checkId === p.checkId && r.observation.verdict === 'CONTRADICTION' && !r.adjudicated); if (row) row.adjudicated = p.outcome || {}; }
  }
  const findings = payloads(entries, 'finding.confirmed').filter(f => f.code === CODE);
  for (const row of rows) {
    const same = findings.filter(f => f.evidence?.checkId === row.observation.checkId && f.persona === row.persona);
    row.finding = same.find(f => f.page === row.observation.browser?.url) || (same.length === 1 ? same[0] : null);
  }
  const seen = new Set(rows.map(r => r.observation.checkId));
  return {configured, rows, unchecked: [...checks.values()].filter(c => !seen.has(c.id))};
}

function outcomeOf(row) {
  if (row.adjudicated) return {class: row.adjudicated.class || 'inconclusive', explanation: row.adjudicated.explanation || 'WITNESS caused or blocked what this claim depends on, so it was not observed.'};
  const derived = classifyObservation(row.observation);
  const recorded = row.observation.outcome;
  // The scan's own classification wins where it differs; deriving again only refreshes the wording.
  return recorded?.class && recorded.class !== derived.class ? recorded : derived;
}
const VERDICT = {'confirmed-contradiction': 'CONTRADICTION', 'verified-consistent': 'CONSISTENT'};

// Text from the target, the contract or the evidence is untrusted. Escaped text cannot open link or image syntax,
// HTML or a new table cell; code spans render literally. Neither keeps line breaks.
const flat = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const text = (value) => flat(value).replace(/[\\`*_[\]<>&|~]/g, ch => '\\' + ch);
const code = (value) => { const v = flat(value).replace(/`/g, "'"); return v ? '`' + v + '`' : '`(empty)`'; };
const shortJson = (value) => { const v = value === undefined ? 'nothing' : JSON.stringify(value); return v.length > 120 ? v.slice(0, 117) + '...' : v; };
const link = (value) => code(redactSensitiveUrlText(String(value || '')) || 'not recorded');

function expected(a = {}) {
  const e = a.expected || {};
  if (e.equalsClaim !== undefined) return 'the value the page showed' + (e.shown !== undefined ? ', ' + code(shortJson(e.shown)) : '') + (e.minorUnits ? ` (the state stores ${10 ** e.minorUnits} minor units per unit)` : '');
  if (e.equals !== undefined) return code(shortJson(e.equals));
  if (e.oneOf) return 'one of ' + code(shortJson(e.oneOf));
  if (e.notEquals !== undefined) return 'not ' + code(shortJson(e.notEquals));
  return 'present';
}
const observedText = (a = {}) => a.found === false ? 'nothing (not present)' : code(shortJson(a.observed));

function declaredClaim(check = {}) {
  const b = check.browser || {};
  if (b.successPattern) return 'page text matching ' + code(b.successPattern);
  if (b.mustContain?.length) return 'page text containing ' + b.mustContain.map(code).join(' and ');
  return null;
}

// The part of the recorded page text that matched the claim. Only a finding keeps page text.
function shownText(row) {
  const excerpt = row.finding?.evidence?.browser?.textExcerpt;
  const pattern = row.check?.browser?.successPattern;
  if (!excerpt || !pattern) return null;
  try { return new RegExp(pattern, 'i').exec(excerpt)?.[0] || null; } catch { return null; }
}

function verdictText(row) {
  if (row.verdict === 'CONTRADICTION') {
    const failed = (row.observation.state?.assertions || []).find(a => a && a.ok === false);
    return failed
      ? `The page showed the claim, but in the state read ${code(failed.path)} ${failed.found === false ? 'was not present' : 'was ' + observedText(failed)} (expected ${expected(failed)}).`
      : `The page showed the claim, but the state read returned status ${code(row.observation.api?.status ?? 'none')}.`;
  }
  if (row.verdict === 'CONSISTENT') return 'The state read agreed with the claim.';
  return text(row.outcome.explanation || 'The decisive state was not observed.');
}

const REPLAY = {reproduced: 'REPRODUCED', 'not-reproduced': 'NOT REPRODUCED', changed: 'CHANGED', undecided: 'UNDECIDED'};
const REPLAY_REASON = {
  'same-assertions-failed': 'the same state assertions failed again',
  'different-assertions-failed': 'other state assertions failed than in the scan',
  'state-agrees': 'the state now agrees with the claim',
  'claim-not-shown': 'the settled page no longer shows the claim',
  'session-not-authenticated': 'the saved session did not hold, so the claim could not be read',
  'check-not-run': 'the check did not run'
};
const replayCell = (row) => row.replays.length ? row.replays.map(p => REPLAY[p.status] || text(p.status)).join(', ') : row.verdict === 'CONTRADICTION' ? 'not run' : 'n/a';

async function attachReplay(scan, dir, publicKeys, rows) {
  const replay = await readChain(dir, publicKeys);
  const of = payloads(replay.entries, 'replay.of')[0];
  const m = scan.manifest;
  if (!of || of.runId !== m.meta?.runId || of.headHash !== m.headHash || of.evidenceSha256 !== m.evidenceSha256) throw new ClaimsReportError('REPORT_REPLAY_MISMATCH', 'The replay bundle does not name this scan in its evidence chain.', {replay: replay.dir});
  const row = rows.find(r => r.finding && r.observation.checkId === of.checkId && r.persona === of.persona && r.finding.page === of.page);
  if (!row) throw new ClaimsReportError('REPORT_REPLAY_MISMATCH', 'The replay names a finding this scan did not record.', {replay: replay.dir, checkId: of.checkId});
  const observation = payloads(replay.entries, 'business-truth.initial-observed').find(o => o.checkId === of.checkId) || null;
  const {status, reason} = compareReplay(row.finding.evidence?.api?.assertions || [], observation, {originalState: row.finding.evidence?.browser?.state || null});
  row.replays.push({status, reason, dir: replay.dir, runId: replay.manifest.meta?.runId || null, at: replay.entries.at(-1)?.at || null, headHash: replay.manifest.headHash,
    evidenceSha256: replay.manifest.evidenceSha256, signedBy: signedBy(replay.verification.publisherSignature),
    blocked: payloads(replay.entries, 'network.writes-blocked').reduce((n, p) => n + (Number(p.count) || 0), 0)});
}

const AUTH = {
  'local-repository': 'operator-attested local grant (WITNESS did not verify ownership of the target)',
  'domain-verified': 'domain-verified grant (ownership of the target domain was verified by a WITNESS challenge)'
};

function licence(entries) {
  const l = payloads(entries, 'license.verified')[0];
  if (!l) return 'Licence: no licence record in the evidence.';
  if (l.unlicensedDev || l.trust === 'UNLICENSED-DEV') return `Licence: development licence (UNLICENSED-DEV), key ${code(l.kid)}. Not a commercial WITNESS licence.`;
  return `Licence: ${code(l.plan)}, key ${code(l.kid)}${l.trust ? ', trust ' + code(l.trust) : ''}.`;
}

function claimSection(row, n) {
  const o = row.observation;
  const lines = [`### ${n}. ${text(row.check.title || row.check.id)}`, ''];
  lines.push(`- Check ${code(row.check.id)}, persona ${text(row.persona || 'n/a')}, page ${link(o.browser?.url)}, read ${row.afterAction ? 'after an action' : 'when the page loaded'}.`);
  const claim = declaredClaim(row.check);
  if (claim) lines.push(`- Declared claim: ${claim}.`);
  const shown = shownText(row);
  lines.push(shown ? `- The page showed: ${code(shown)}.` : o.browser?.visibleClaim ? '- The page showed text matching the declared claim.' : '- The page did not show the declared claim.');
  const ready = o.browser?.readiness;
  if (ready) lines.push(`- Page readiness: ${text(ready.status)} (${text(ready.basis)}, ${Number(ready.elapsedMs) || 0} ms).`);
  if (o.api && (o.api.url || o.api.status !== undefined)) {
    const mode = o.api.observation?.mode;
    lines.push(`- Read-only state: ${text(row.check.api?.method || 'GET')} ${link(o.api.url)}, status ${code(o.api.status ?? 'none')}${o.api.bodyHash ? ', body sha256 ' + code(o.api.bodyHash) : ''}${mode === 'same-origin' ? " (same origin as the page: the application's own API, not an independent system)" : mode ? ' (' + text(mode) + ')' : ''}.`);
    for (const a of o.state?.assertions || []) lines.push(`  - ${code(a.path)}: observed ${observedText(a)}, expected ${expected(a)}: ${a.ok ? 'agrees' : '**differs**'}`);
    const attempts = o.verification?.attempts || [];
    if (attempts.length > 1) lines.push(`- Read ${attempts.length} times: ${attempts.every(a => a.verdict === attempts[0].verdict && a.bodyHash === attempts[0].bodyHash) ? 'the same result and body hash each time' : 'the results differed between reads'}.`);
  } else lines.push('- Read-only state: not read.');
  lines.push(`- Verdict: **${row.verdict}**. ${verdictText(row)}`);
  for (const p of row.replays) lines.push(`- Replay: **${REPLAY[p.status] || text(p.status)}**: ${REPLAY_REASON[p.reason] || text(p.reason)}. Run ${code(p.runId)} at ${code(p.at)} under the same safe-mode policy, ${p.blocked} request(s) stopped by the guard, evidence ${p.signedBy ? 'signed by key ' + code(p.signedBy) : 'not signed'}.`);
  if (row.verdict === 'CONTRADICTION' && !row.replays.length) lines.push('- Replay: not run for this report.');
  if (row.verdict !== 'NOT DECIDED' && claim && o.api?.url) lines.push(`- To check by hand: open ${link(o.browser?.url)} as ${text(row.persona || 'the same persona')} and find the claim, then send ${text(row.check.api?.method || 'GET')} ${link(o.api.url)} with the same read-only access and compare ${(o.state?.assertions || []).map(a => code(a.path)).join(', ') || 'the response'} with the expected values above.`);
  return lines;
}

function safeModeSection(entries, configured) {
  const guard = payloads(entries, 'network.write-guard')[0] || null;
  const lines = ['## Safe mode', ''];
  if (!guard) return [...lines, "- This evidence has no write-guard record, so the run's safe mode cannot be shown."];
  const blocked = payloads(entries, 'network.writes-blocked');
  const samples = blocked.flatMap(p => p.writes || []);
  const reads = samples.filter(w => w.reason === 'read-not-declared').length;
  const total = blocked.reduce((n, p) => n + (Number(p.count) || 0), 0);
  const getPolicy = configured.getPolicy || 'observe';
  const declared = configured.writePolicy?.declaredReads || [];
  const channels = {webSockets: 'WebSocket', webTransport: 'WebTransport', webRtc: 'WebRTC'};
  const refused = Object.keys(channels).filter(k => guard.coverage?.[k] === 'refused-before-page-scripts').map(k => channels[k]);
  lines.push(`- Write guard ${text(guard.mode)}, protection ${text(guard.protection)}: HTTP writes are blocked unless declared as read-style POSTs (${(configured.writePolicy?.entries || []).length} declared)${refused.length ? '; ' + refused.join(', ') + ' refused before page scripts run' : ''}.`);
  lines.push(`- GET policy ${code(getPolicy)}: ${getPolicy === 'declared-only' ? 'API reads other than the declared ones were not sent' : 'API reads were sent and recorded as unverified'}. Declared reads: ${declared.length ? declared.map(d => code((d.method || 'GET') + ' ' + d.path)).join(', ') : 'none'}.`);
  lines.push(`- Requests stopped before reaching the application: ${total}${samples.length ? ` (in the recorded sample of ${samples.length}: ${reads} undeclared read(s), ${samples.length - reads} write attempt(s) or refused channel(s))` : ''}.`);
  lines.push('- Not covered: a GET or HEAD the guard lets through (page navigation, static files, declared reads) is trusted not to change state; the guard cannot see what the server does with it.');
  return lines;
}

function evidenceSection(scan, rows, version) {
  const m = scan.manifest;
  const sig = signedBy(scan.verification.publisherSignature);
  const lines = ['## Evidence', ''];
  lines.push(`- Scan bundle ${code(path.basename(scan.dir))}: ${scan.verification.entries} chained entries, head hash ${code(m.headHash)}, evidence sha256 ${code(m.evidenceSha256)}.`);
  lines.push(`- Publisher signature: ${sig ? 'signed by evidence publisher key ' + code(sig) + '; the signature verified.' : 'not signed. The hash chain shows the evidence was not changed after it was written, not who wrote it.'}`);
  for (const p of rows.flatMap(r => r.replays)) lines.push(`- Replay bundle ${code(path.basename(p.dir))}: head hash ${code(p.headHash)}, evidence sha256 ${code(p.evidenceSha256)}, ${p.signedBy ? 'signed by key ' + code(p.signedBy) : 'not signed'}.`);
  lines.push(`- To verify a bundle: ${code('witness verify --bundle <bundle>' + (sig ? ' --evidence-public-key <key> --require-evidence-signature' : ''))}. It checks \`evidence.jsonl\` against \`manifest.json\`; \`report.html\` and \`result.json\` are working files outside the chain.`);
  lines.push(`- Generated by WITNESS ${code(version || 'unknown')} from the evidence chains above, not from \`result.json\` or \`report.html\`.`);
  return lines;
}

function limitsSection(rows) {
  const lines = ['## What this report does not show', ''];
  lines.push('- Only the claims, pages and personas listed above were checked, at the time of this run.');
  lines.push('- CONSISTENT means the page and the state read agreed. If both carry the same wrong value, they agree and this report cannot tell.');
  lines.push('- NOT DECIDED is not a pass: the claim was not shown, the page was not ready, or the decisive state was not observed.');
  if (rows.some(r => r.observation.api?.observation?.mode === 'same-origin')) lines.push("- Claims read from the same origin as the page were checked against the application's own API: they show that page and API agree, not that the value is right in the system of record.");
  lines.push('- The write guard reduces risk; it does not guarantee that no request changed state (see Safe mode).');
  return lines;
}

function render({scan, configured, rows, unchecked, version}) {
  const m = scan.manifest;
  const meta = m.meta || {};
  const auth = meta.authorization || {};
  const count = (v) => rows.filter(r => r.verdict === v).length;
  const out = ['# Claim verification report', ''];
  out.push(`- Application: ${link(meta.startUrl)}`);
  out.push(`- Scan run ${code(meta.runId)}, ${code(scan.entries[0]?.at || m.createdAt)} to ${code(scan.entries.at(-1)?.at)}`);
  out.push(`- Personas: ${(meta.personas || []).map(p => text(p)).join(', ') || 'none recorded'}`);
  out.push(`- Authorization: ${AUTH[auth.authorizationType] || text(auth.authorizationType || 'not recorded')}${auth.scopes?.length ? '; scopes ' + auth.scopes.map(s => text(s)).join(', ') : ''}`);
  out.push(`- ${licence(scan.entries)}`, '');
  out.push('## Result', '');
  out.push(`${rows.length} claim check(s): ${count('CONTRADICTION')} contradiction(s), ${count('CONSISTENT')} consistent, ${count('NOT DECIDED')} not decided.${unchecked.length ? ` ${unchecked.length} declared claim(s) were not checked.` : ''}`, '');
  out.push('| # | Claim | Persona | Verdict | Replay |', '|---|---|---|---|---|');
  rows.forEach((r, i) => out.push(`| ${i + 1} | ${text(r.check.title || r.check.id)} | ${text(r.persona || 'n/a')} | ${r.verdict} | ${replayCell(r)} |`));
  out.push('', 'CONTRADICTION: the page showed the claim and the authorized read-only state disagreed. CONSISTENT: the page showed the claim and the state agreed. NOT DECIDED: WITNESS could not observe enough to decide; it is not a pass.', '');
  out.push('## Claims', '');
  rows.forEach((r, i) => out.push(...claimSection(r, i + 1), ''));
  if (unchecked.length) {
    out.push('## Declared but not checked', '');
    for (const c of unchecked) out.push(`- ${text(c.title || c.id)} (${code(c.id)}): no visited page and persona matched it in this run.`);
    out.push('');
  }
  out.push(...safeModeSection(scan.entries, configured), '', ...evidenceSection(scan, rows, version), '', ...limitsSection(rows));
  return out.join('\n') + '\n';
}

async function witnessVersion() {
  try { return JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8')).version || null; } catch { return null; }
}

/** Build the report for one scan bundle, with any replay bundles of its findings. Returns {markdown, summary}. */
export async function buildClaimsReport({bundle, replays = [], publicKeys = null} = {}) {
  if (!bundle) throw new ClaimsReportError('REPORT_BUNDLE_REQUIRED', 'A scan bundle directory is required.');
  const scan = await readChain(bundle, publicKeys);
  const {configured, rows, unchecked} = claimRows(scan.entries);
  for (const row of rows) { row.outcome = outcomeOf(row); row.verdict = VERDICT[row.outcome.class] || 'NOT DECIDED'; row.replays = []; }
  for (const dir of replays) await attachReplay(scan, dir, publicKeys, rows);
  const count = (v) => rows.filter(r => r.verdict === v).length;
  return {
    markdown: render({scan, configured, rows, unchecked, version: await witnessVersion()}),
    summary: {schema: CLAIMS_REPORT_SCHEMA, runId: scan.manifest.meta?.runId || null, headHash: scan.manifest.headHash, evidenceSha256: scan.manifest.evidenceSha256,
      claims: rows.length, contradictions: count('CONTRADICTION'), consistent: count('CONSISTENT'), notDecided: count('NOT DECIDED'), unchecked: unchecked.map(c => c.id),
      replays: rows.flatMap(r => r.replays.map(p => ({checkId: r.observation.checkId, persona: r.persona, status: p.status, reason: p.reason, runId: p.runId, signed: Boolean(p.signedBy)}))),
      signed: Boolean(signedBy(scan.verification.publisherSignature)),
      unlicensedDev: payloads(scan.entries, 'license.verified').some(l => l.unlicensedDev || l.trust === 'UNLICENSED-DEV')}
  };
}
