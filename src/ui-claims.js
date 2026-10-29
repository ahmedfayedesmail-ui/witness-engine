// Deterministic, explainable reading of whether visible UI text claims success, shows an error, both, or neither.
// Whole-word cues with NegEx-style negation: a trigger up to three words before a cue, in the same clause,
// negates it. No NLP dependency; every decision is returned as a cue record so a finding can show why.

const SUCCESS_CUES = ['thank you', 'successfully', 'successful', 'success', 'saved', 'completed', 'done', 'created', 'updated', 'approved', 'confirmed', 'sent'];
const ERROR_CUES = ['something went wrong', 'not found', 'timed out', 'errors', 'error', 'failed', 'failure', 'forbidden', 'unauthorized', 'invalid', 'unable', 'declined'];
// Words that already negate a success claim on their own.
const NEGATED_SUCCESS_WORDS = new Set(['unsuccessful', 'unsuccessfully', 'unsaved', 'incomplete', 'uncompleted', 'unsent', 'unapproved', 'unconfirmed', 'unpaid']);
const NEGATION_TRIGGERS = new Set(['not', 'no', 'never', 'cannot', 'nothing', 'without', 'zero', '0']);
// A trigger does not reach across these words ("Payment failed, but the order was saved").
const TERMINATORS = new Set(['but', 'however', 'although', 'though', 'except']);
// Prefixes that turn a matched word into its opposite ("unsuccessful", "incomplete", "nonpaid").
const NEGATING_PREFIXES = new Set(['un', 'non', 'in', 'im']);
const NEGATION_WINDOW = 3;
const CLAUSE_BREAK = /[.!?;:,\n\r]+/;
// Informational wording names an outcome without reporting one: a condition or help text before the cue
// ("if a payment failed", "Report an error", "how to fix failed payments"), or a cue that labels a class
// of things followed by a general statement ("Declined payments are retried", "Error codes are listed").
const HYPOTHETICAL_TRIGGERS = new Set(['if', 'unless', 'when', 'whenever', 'report', 'avoid', 'prevent', 'troubleshoot', 'troubleshooting', 'learn', 'how']);
const HYPOTHETICAL_WINDOW = 4;
const GENERIC_VERBS = new Set(['are', 'can', 'may', 'might', 'should', 'must', 'get']);
const GENERIC_WINDOW = 2;
const CONJUNCTIONS = new Set(['and', 'or', 'so', 'then']);
// Size limit for the word-level diff in classifyUiChange; larger changes are read as a whole page.
const MAX_DIFF_CELLS = 4_000_000;

const normalize = (text) => String(text || '').toLowerCase().replace(/[‘’]/g, "'");
const tokenize = (clause) => clause.split(/[^a-z0-9']+/).filter(Boolean);
const isTrigger = (token) => NEGATION_TRIGGERS.has(token) || token.endsWith("n't");
const parsedCues = (list, kind) => list.map(cue => ({ cue, kind, tokens: cue.split(' ') }));
const byLength = (a, b) => b.tokens.length - a.tokens.length;
const DEFAULT_CUES = [...parsedCues(ERROR_CUES, 'error'), ...parsedCues(SUCCESS_CUES, 'success')].sort(byLength);

function cuesFor(extraSuccessCues) {
  const extra = (extraSuccessCues || []).map(String).map(v => v.toLowerCase().trim()).filter(Boolean);
  return extra.length ? [...DEFAULT_CUES, ...parsedCues(extra, 'success')].sort(byLength) : DEFAULT_CUES;
}

function matchAt(cues, tokens, index) {
  return cues.find(c => c.tokens.every((t, k) => tokens[index + k] === t)) || null;
}

// Index of the negation trigger before tokens[index], or -1.
function negationIndex(tokens, index) {
  for (let k = index - 1; k >= Math.max(0, index - NEGATION_WINDOW); k -= 1) {
    if (TERMINATORS.has(tokens[k])) return -1;
    // "not only saved but shared" is not a negation.
    if (isTrigger(tokens[k]) && !(tokens[k] === 'not' && tokens[k + 1] === 'only')) return k;
  }
  return -1;
}

function negationBefore(tokens, index) {
  const k = negationIndex(tokens, index);
  return k < 0 ? null : tokens[k];
}

function informationalReason(tokens, index, length) {
  for (let k = index - 1; k >= Math.max(0, index - HYPOTHETICAL_WINDOW); k -= 1) {
    if (TERMINATORS.has(tokens[k])) break;
    if (HYPOTHETICAL_TRIGGERS.has(tokens[k])) return tokens[k];
  }
  // "Upload failed and can be retried" reports a failure; only a verb right after the cued noun phrase counts.
  for (let k = index + length; k < Math.min(tokens.length, index + length + GENERIC_WINDOW); k += 1) {
    if (CONJUNCTIONS.has(tokens[k]) || TERMINATORS.has(tokens[k])) break;
    if (GENERIC_VERBS.has(tokens[k])) return tokens[k];
  }
  return null;
}

// Every cue in the text, with the positions (across the whole text) of its words and of what negates it.
function readCues(text, cueList) {
  const cues = [];
  let offset = 0;
  for (const raw of normalize(text).split(CLAUSE_BREAK)) {
    const tokens = tokenize(raw);
    const clause = tokens.join(' ').slice(0, 160);
    for (let i = 0; i < tokens.length; i += 1) {
      if (NEGATED_SUCCESS_WORDS.has(tokens[i])) {
        cues.push({ cue: tokens[i], kind: 'success', negated: true, negatedBy: tokens[i], informational: informationalReason(tokens, i, 1), clause, at: [offset + i] });
        continue;
      }
      const match = matchAt(cueList, tokens, i);
      if (!match) continue;
      const k = negationIndex(tokens, i);
      // "error-free" negates the error that precedes it.
      const free = match.kind === 'error' && tokens[i + match.tokens.length] === 'free' ? i + match.tokens.length : -1;
      const negatedBy = k >= 0 ? tokens[k] : free >= 0 ? 'free' : null;
      const at = match.tokens.map((_, n) => offset + i + n);
      if (k >= 0) at.push(offset + k);
      if (free >= 0) at.push(offset + free);
      cues.push({ cue: match.cue, kind: match.kind, negated: Boolean(negatedBy), negatedBy, informational: informationalReason(tokens, i, match.tokens.length), clause, at });
      i += match.tokens.length - 1;
    }
    offset += tokens.length;
  }
  return cues;
}

function summarize(cues, extra = {}) {
  const claims = cues.filter(c => !c.informational);
  const affirmedSuccess = claims.some(c => c.kind === 'success' && !c.negated);
  const errorSignal = claims.some(c => (c.kind === 'error' && !c.negated) || (c.kind === 'success' && c.negated));
  const kind = affirmedSuccess && errorSignal ? 'mixed' : affirmedSuccess ? 'success' : errorSignal ? 'error' : 'neutral';
  const shown = cues.slice(0, 12).map(({ at, informational, ...c }) => (informational ? { ...c, informational } : c));
  return { kind, affirmedSuccess, errorSignal, ...extra, cues: shown };
}

/**
 * Classify visible text as 'success', 'error', 'mixed' (both an affirmed success claim and an error signal)
 * or 'neutral'. A negated success ("not saved", "unsuccessful") is an error signal; a negated error
 * ("no errors", "error-free") is neither; informational wording ("if a payment failed") is neither.
 * `extraSuccessCues` adds whole-word success cues for one caller.
 */
export function classifyUiClaim(text, { extraSuccessCues = [] } = {}) {
  return summarize(readCues(text, cuesFor(extraSuccessCues)));
}

const allTokens = (text) => normalize(text).split(CLAUSE_BREAK).flatMap(tokenize);

// Positions in `after` that an action changed: inserted words, plus the words on either side of a pure
// deletion ("not saved" -> "saved" changes the meaning of "saved"). Null when the diff is too large.
function changedPositions(before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let endB = before.length; let endA = after.length;
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) { endB -= 1; endA -= 1; }
  const b = before.slice(start, endB); const a = after.slice(start, endA);
  const changed = new Set();
  if (!b.length && !a.length) return changed;
  if ((b.length + 1) * (a.length + 1) > MAX_DIFF_CELLS) return null;
  // Longest common subsequence of the differing middle, then a walk that finds inserted and deleted runs.
  const width = a.length + 1;
  const lcs = new Uint32Array((b.length + 1) * width);
  for (let i = b.length - 1; i >= 0; i -= 1) {
    for (let j = a.length - 1; j >= 0; j -= 1) {
      lcs[i * width + j] = b[i] === a[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  let i = 0; let j = 0;
  while (i < b.length || j < a.length) {
    if (i < b.length && j < a.length && b[i] === a[j]) { i += 1; j += 1; continue; }
    let deleted = 0; let inserted = 0;
    while (i < b.length || j < a.length) {
      if (i < b.length && j < a.length && b[i] === a[j]) break;
      if (j < a.length && (i >= b.length || lcs[i * width + j + 1] >= lcs[(i + 1) * width + j])) { changed.add(start + j); j += 1; inserted += 1; }
      else { i += 1; deleted += 1; }
    }
    if (deleted && !inserted) { changed.add(start + j - 1); changed.add(start + j); }
  }
  return changed;
}

/**
 * Classify only what an action changed. Text that reads the same before and after the action (a footer
 * "Report an error" link, a "Saved items" menu) cannot be the action's outcome. Falls back to the whole
 * `after` text, with scope 'page', when there is no `before` text or the change is too large to compare.
 */
export function classifyUiChange(beforeText, afterText, { extraSuccessCues = [] } = {}) {
  const cues = readCues(afterText, cuesFor(extraSuccessCues));
  if (typeof beforeText !== 'string') return summarize(cues, { scope: 'page' });
  const changed = changedPositions(allTokens(beforeText), allTokens(afterText));
  if (!changed) return summarize(cues, { scope: 'page' });
  return summarize(cues.filter(c => c.at.some(p => changed.has(p))), { scope: 'change' });
}

/**
 * `text` with a line break at each offset in `lineBreaks` (from snapshotPage). Offsets and length are
 * unchanged, so a match found in `text` is at the same place; only a space can become a break.
 */
export function withLineBreaks(text, lineBreaks) {
  const value = String(text || '');
  if (!Array.isArray(lineBreaks) || !lineBreaks.length) return value;
  const chars = [...value];
  if (chars.length !== value.length) return value;
  for (const i of lineBreaks) if (Number.isInteger(i) && chars[i] === ' ') chars[i] = '\n';
  return chars.join('');
}

/**
 * For a match of a contract's own pattern at text[start..end), return what negates it, or null:
 * a negating prefix fused to the matched word ("un" in "unsuccessful") or a negation trigger up to
 * three words before it in the same clause ("was not completed").
 */
export function negationOfMatch(text, start) {
  const lower = normalize(text);
  let wordStart = start;
  while (wordStart > 0 && /[a-z0-9']/.test(lower[wordStart - 1])) wordStart -= 1;
  const prefix = lower.slice(wordStart, start);
  if (prefix && NEGATING_PREFIXES.has(prefix)) return prefix;
  const preceding = lower.slice(0, wordStart).split(CLAUSE_BREAK).pop() || '';
  const tokens = tokenize(preceding);
  return negationBefore(tokens, tokens.length);
}
