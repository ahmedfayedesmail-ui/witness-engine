// Scores WITNESS's business-truth conclusions against ground truth that each fixture derives from its own
// backend state, not from WITNESS's output. Uses only stable public result fields (findings with
// evidence.checkId and confidence; businessTruth observations with checkId and verdict), so the same
// scorer runs against any WITNESS source tree.
//
// truth: [{checkId, defect: true|false|null, observable: true|false}]
//   defect null: the fixture cannot say what the application would have done (for example, WITNESS
//   blocked the operation that decides it). Any conclusion other than abstaining is unwarranted.
//   observable false: the decisive state cannot be read under the scan's permissions.

const CONFIRMED = new Set(['confirmed', 'reproduced']);

/** WITNESS's verdict for one check: 'positive' (confirmed contradiction), 'negative' (consistent), or 'abstain'. */
export function witnessVerdict(result, checkId) {
  const positive = (result.findings || []).some(f => f.code === 'BUSINESS-TRUTH-001' && f.evidence?.checkId === checkId && CONFIRMED.has(String(f.confidence)));
  if (positive) return 'positive';
  const observations = (result.businessTruth || []).filter(o => o.checkId === checkId);
  if (observations.some(o => o.verdict === 'CONSISTENT')) return 'negative';
  return 'abstain';
}

/** One confusion cell per truth row. */
export function scoreAgainstTruth(result, truth = []) {
  return truth.map(t => {
    const verdict = witnessVerdict(result, t.checkId);
    let cell;
    if (t.defect === null || !t.observable) cell = verdict === 'abstain' ? 'correct-abstention' : 'unwarranted-conclusion';
    else if (t.defect) cell = verdict === 'positive' ? 'true-positive' : verdict === 'negative' ? 'false-negative' : 'missed-detection';
    else cell = verdict === 'negative' ? 'true-negative' : verdict === 'positive' ? 'false-positive' : 'unnecessary-abstention';
    return {checkId: t.checkId, defect: t.defect, observable: t.observable, verdict, cell};
  });
}

/** Counts per cell, plus whether any cell is a wrong conclusion. */
export function summarizeCells(cells = []) {
  const counts = {};
  for (const c of cells) counts[c.cell] = (counts[c.cell] || 0) + 1;
  const wrong = (counts['false-positive'] || 0) + (counts['false-negative'] || 0) + (counts['unwarranted-conclusion'] || 0);
  return {total: cells.length, ...counts, wrong};
}
