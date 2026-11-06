// Replay of one business-truth finding: the same check, persona, page and safe-mode policy, run again under the
// write guard, and the new observation compared with the original. Everything a replay uses is read from the
// bundle's hash chain (evidence.jsonl, verified first). result.json and the *-applied.json files are not covered
// by the chain, so they are never read: an edited check or a loosened policy cannot reach the target this way.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyEvidenceBundle } from './evidence.js';
import { REDACTED, redactUrlsDeep } from './url-redaction.js';

export const REPLAY_SCHEMA = 'witness-replay.v1';
const CODE = 'BUSINESS-TRUTH-001';
// Exit codes for `witness replay`: 0 reproduced, 20 not reproduced, 21 undecided; 11 invalid bundle, 22 refused.
const EXIT = {reproduced: 0, 'not-reproduced': 20};

export class ReplayError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'ReplayError'; this.code = code; this.details = details; }
}

const failingPaths = (assertions = []) => assertions.filter(a => a && a.ok === false).map(a => String(a.path)).sort();
const redacted = (value) => new RegExp('=' + REDACTED + '\\b|:' + REDACTED + '@').test(JSON.stringify(value ?? null));
const originOf = (value) => { try { return new URL(value).origin; } catch { return null; } };

/** The check, policy and finding to replay, from a verified bundle. Throws ReplayError when it cannot be replayed. */
export async function readReplayInputs(bundle, {checkId = null, persona = null, page = null, publicKeys = null} = {}) {
  let verification;
  try { verification = await verifyEvidenceBundle(bundle, {publicKeys}); } catch (e) { throw new ReplayError('REPLAY_BUNDLE_INVALID', 'The bundle could not be read: ' + e.message); }
  if (!verification.valid || !verification.evidenceDigestValid) throw new ReplayError('REPLAY_BUNDLE_INVALID', 'The evidence bundle does not verify, so it is not replayed.', {failures: verification.failures});
  const raw = await fs.readFile(path.join(bundle, 'evidence.jsonl'), 'utf8');
  const manifest = JSON.parse(await fs.readFile(path.join(bundle, 'manifest.json'), 'utf8'));
  // The bytes parsed here are the bytes that verified.
  if (crypto.createHash('sha256').update(raw).digest('hex') !== manifest.evidenceSha256) throw new ReplayError('REPLAY_BUNDLE_INVALID', 'The evidence changed while it was being read.');
  const entries = raw.split('\n').filter(Boolean).map(line => JSON.parse(line));
  const configured = entries.find(e => e.type === 'scan.configured')?.payload;
  if (!configured) throw new ReplayError('REPLAY_CONFIGURATION_MISSING', 'The bundle does not record its scan configuration in the evidence chain (written by an older WITNESS). Scan again to replay.');
  const matches = entries.filter(e => e.type === 'finding.confirmed' && e.payload?.code === CODE).map(e => e.payload)
    .filter(f => (!checkId || f.evidence?.checkId === checkId) && (!persona || f.persona === persona) && (!page || f.page === page));
  if (!matches.length) throw new ReplayError('REPLAY_FINDING_NOT_FOUND', 'No ' + CODE + ' finding in the bundle matches.', {checkId, persona, page});
  if (matches.length > 1) throw new ReplayError('REPLAY_FINDING_AMBIGUOUS', 'More than one finding matches; name --check, --persona and --page.', {matches: matches.map(f => ({checkId: f.evidence?.checkId, persona: f.persona, page: f.page}))});
  const finding = matches[0];
  const check = (configured.businessTruth || []).find(c => c?.id === finding.evidence?.checkId);
  if (!check) throw new ReplayError('REPLAY_CHECK_MISSING', 'The recorded configuration has no check ' + finding.evidence?.checkId + '.');
  if (check.when?.actionTextPattern || finding.evidence?.action) throw new ReplayError('REPLAY_ACTION_SCOPED', 'The check depends on an action; replay covers checks read when the page loads.');
  if (redacted(finding.page) || redacted(check)) throw new ReplayError('REPLAY_INPUT_REDACTED', 'A URL in the recorded finding or check was redacted, so it cannot be sent again exactly.');
  if (!originOf(finding.page) || originOf(finding.page) !== originOf(configured.startUrl)) throw new ReplayError('REPLAY_ORIGIN_MISMATCH', 'The finding page is not on the scanned origin.');
  return {
    bundle: {path: path.resolve(bundle), runId: manifest.meta?.runId || null, headHash: manifest.headHash, evidenceSha256: manifest.evidenceSha256, entries: verification.entries, authenticated: verification.authenticated},
    configured, check, finding: {checkId: check.id, persona: finding.persona, page: finding.page, assertions: finding.evidence?.api?.assertions || [],
      browserState: finding.evidence?.browser?.state || null, profiled: (configured.profiledPersonas || []).includes(finding.persona)}
  };
}

/** Compare a replayed observation with the original finding's assertions. */
export function compareReplay(originalAssertions = [], observation = null, {originalState = null} = {}) {
  const original = failingPaths(originalAssertions);
  const out = (status, reason) => ({status, reason, original: {verdict: 'CONTRADICTION', failing: original}, replayed: observation ? {verdict: observation.verdict, inconclusiveReason: observation.inconclusiveReason || null, failing: failingPaths(observation.state?.assertions), assertions: (observation.state?.assertions || []).map(a => ({path: a.path, ok: a.ok, observed: a.observed}))} : null});
  if (!observation) return out('undecided', 'check-not-run');
  if (observation.verdict === 'CONTRADICTION') {
    const now = failingPaths(observation.state?.assertions);
    return now.length === original.length && now.every((p, i) => p === original[i]) ? out('reproduced', 'same-assertions-failed') : out('changed', 'different-assertions-failed');
  }
  if (observation.verdict === 'CONSISTENT') return out('not-reproduced', 'state-agrees');
  // The page settled without showing the claim: the claim is gone. A page that was not ready decides nothing.
  if (observation.inconclusiveReason === 'browser_claim_not_observed') {
    // A sign-in or access-denied page the original did not show means the session did not hold, not that the claim is gone.
    const state = observation.browser?.state;
    if (['auth-required', 'forbidden'].includes(state) && state !== originalState) return out('undecided', 'session-not-authenticated');
    return out('not-reproduced', 'claim-not-shown');
  }
  return out('undecided', observation.inconclusiveReason || 'inconclusive');
}

export const replayExitCode = (record) => EXIT[record?.status] ?? 21;

/**
 * Re-run one finding's check against the target and write `replay.json` into a new output directory.
 * The target is contacted under the recorded write policy and GET policy; the authorization grant, licence and
 * browser runtime are the caller's, exactly as for a scan. With an evidence signing key the replay bundle is signed
 * like a scan's; `publicKeys` verifies both the original bundle and the replay.
 */
export async function replayFinding({bundle, output, checkId = null, persona = null, page = null, publicKeys = null, authorization = null, allowPrivate = false, repo = null,
  licenseFile = null, licensePublicKeyFile = null, licenseRepoUrl = null, headed = false, profile = null, evidenceSigningKeyFile = null, evidenceSigningKeyId = null, scan = null} = {}) {
  if (!bundle) throw new ReplayError('REPLAY_BUNDLE_REQUIRED', 'A bundle directory is required.');
  if (!authorization) throw new ReplayError('REPLAY_GRANT_REQUIRED', 'Replay contacts the target again, so it needs the target authorization grant.');
  const inputs = await readReplayInputs(bundle, {checkId, persona, page, publicKeys});
  // Without the session the page would show its signed-out view, which would read as "fixed".
  if (inputs.finding.profiled && !profile) throw new ReplayError('REPLAY_PROFILE_REQUIRED', 'Persona ' + inputs.finding.persona + ' was scanned with a saved session; pass one with --profile.');
  if (profile) { try { await fs.access(profile); } catch { throw new ReplayError('REPLAY_PROFILE_MISSING', 'The session file passed with --profile cannot be read.'); } }
  const target = path.resolve(output || path.join(path.dirname(path.resolve(bundle)), path.basename(path.resolve(bundle)) + '-replay-' + new Date().toISOString().replace(/[:.]/g, '-')));
  const existing = await fs.readdir(target).catch(() => null);
  if (existing && existing.length) throw new ReplayError('REPLAY_OUTPUT_EXISTS', 'The output directory is not empty; a replay never writes over earlier evidence.', {output: target});
  const run = scan || (await import('./scanner.js')).scanApplication;
  const {configured, finding} = inputs;
  const startedAt = new Date().toISOString();
  const result = await run({
    url: finding.page, output: target, repo, maxPages: 1, personas: [finding.persona], allowSafeActions: false, discoverRoutes: false, contracts: [],
    businessTruth: {schema: 'witness-business-truth.v1', checks: [inputs.check]}, writeAllowlist: configured.writePolicy, getPolicy: configured.getPolicy || 'observe',
    readinessTimeoutMs: configured.readinessTimeoutMs ?? 6000, authorization, allowPrivate, headed, licenseFile, licensePublicKeyFile, licenseRepoUrl, evidenceSigningKeyFile, evidenceSigningKeyId,
    personaProfiles: profile ? {[finding.persona]: profile} : {},
    replayOf: {schema: REPLAY_SCHEMA, runId: inputs.bundle.runId, headHash: inputs.bundle.headHash, evidenceSha256: inputs.bundle.evidenceSha256, code: CODE, checkId: finding.checkId, persona: finding.persona, page: finding.page}
  });
  const observation = (result.businessTruth || []).find(o => o.checkId === finding.checkId) || null;
  const comparison = compareReplay(finding.assertions, observation, {originalState: finding.browserState});
  const replayBundle = await verifyEvidenceBundle(target, {publicKeys}).catch(e => ({valid: false, entries: 0, failures: [e.message]}));
  const wg = result.writeGuard || {};
  const record = {
    schema: REPLAY_SCHEMA, ...comparison, startedAt, completedAt: new Date().toISOString(),
    original: {...comparison.original, bundle: inputs.bundle, code: CODE, checkId: finding.checkId, persona: finding.persona, page: finding.page},
    replay: {runId: result.runId || null, output: target, bundleValid: Boolean(replayBundle.valid), signed: Boolean(replayBundle.authenticated), entries: replayBundle.entries || 0, getPolicy: configured.getPolicy || 'observe', profileProvided: Boolean(profile),
      writeGuard: {blockedWrites: wg.blockedWrites || 0, blockedGets: wg.blockedGets || 0, blockedSockets: wg.blockedSockets || 0, unverifiedReads: wg.unverifiedReads || 0},
      readiness: observation?.browser?.readiness || null}
  };
  await fs.mkdir(target, {recursive: true});
  await fs.writeFile(path.join(target, 'replay.json'), JSON.stringify(redactUrlsDeep(record), null, 2));
  return record;
}
