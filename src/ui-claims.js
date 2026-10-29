// Deterministic, explainable reading of whether visible UI text claims success, shows an error, both, or neither.
// Whole-word cues with NegEx-style negation: a trigger up to three words before a cue, in the same clause,
// negates it. No NLP dependency; every decision is returned as a cue record so a finding can show why.

const SUCCESS_CUES = ['thank you', 'successfully', 'successful', 'success', 'saved', 'completed', 'done', 'created', 'updated', 'approved', 'sent'];
const ERROR_CUES = ['something went wrong', 'not found', 'timed out', 'errors', 'error', 'failed', 'failure', 'forbidden', 'unauthorized', 'invalid', 'unable', 'declined'];
// Words that already negate a success claim on their own.
const NEGATED_SUCCESS_WORDS = new Set(['unsuccessful', 'unsuccessfully', 'unsaved', 'incomplete', 'uncompleted', 'unsent', 'unapproved', 'unpaid']);
const NEGATION_TRIGGERS = new Set(['not', 'no', 'never', 'cannot', 'nothing', 'without', 'zero', '0']);
// A trigger does not reach across these words ("Payment failed, but the order was saved").
const TERMINATORS = new Set(['but', 'however', 'although', 'though', 'except']);
// Prefixes that turn a matched word into its opposite ("unsuccessful", "incomplete", "nonpaid").
const NEGATING_PREFIXES = new Set(['un', 'non', 'in', 'im']);
const NEGATION_WINDOW = 3;
const CLAUSE_BREAK = /[.!?;:,\n\r]+/;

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

function negationBefore(tokens, index) {
  for (let k = index - 1; k >= Math.max(0, index - NEGATION_WINDOW); k -= 1) {
    if (TERMINATORS.has(tokens[k])) return null;
    // "not only saved but shared" is not a negation.
    if (isTrigger(tokens[k]) && !(tokens[k] === 'not' && tokens[k + 1] === 'only')) return tokens[k];
  }
  return null;
}

/**
 * Classify visible text as 'success', 'error', 'mixed' (both an affirmed success claim and an error signal)
 * or 'neutral'. A negated success ("not saved", "unsuccessful") is an error signal; a negated error
 * ("no errors", "error-free") is neither. `extraSuccessCues` adds whole-word success cues for one caller.
 */
export function classifyUiClaim(text, { extraSuccessCues = [] } = {}) {
  const cueList = cuesFor(extraSuccessCues);
  const cues = [];
  for (const raw of normalize(text).split(CLAUSE_BREAK)) {
    const tokens = tokenize(raw);
    const clause = tokens.join(' ').slice(0, 160);
    for (let i = 0; i < tokens.length; i += 1) {
      if (NEGATED_SUCCESS_WORDS.has(tokens[i])) {
        cues.push({ cue: tokens[i], kind: 'success', negated: true, negatedBy: tokens[i], clause });
        continue;
      }
      const match = matchAt(cueList, tokens, i);
      if (!match) continue;
      // "error-free" negates the error that precedes it.
      const negatedBy = negationBefore(tokens, i) || (match.kind === 'error' && tokens[i + match.tokens.length] === 'free' ? 'free' : null);
      cues.push({ cue: match.cue, kind: match.kind, negated: Boolean(negatedBy), negatedBy, clause });
      i += match.tokens.length - 1;
    }
  }
  const affirmedSuccess = cues.some(c => c.kind === 'success' && !c.negated);
  const errorSignal = cues.some(c => (c.kind === 'error' && !c.negated) || (c.kind === 'success' && c.negated));
  const kind = affirmedSuccess && errorSignal ? 'mixed' : affirmedSuccess ? 'success' : errorSignal ? 'error' : 'neutral';
  return { kind, affirmedSuccess, errorSignal, cues: cues.slice(0, 12) };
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
