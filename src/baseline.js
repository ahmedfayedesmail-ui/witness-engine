import fs from 'node:fs/promises';
import { findingAliasCodes, findingIdentityExtras } from './reproduction.js';

function routeIds(result) {
  return new Set((result?.graph?.nodes || []).filter(n => n.kind === 'route').map(n => n.id));
}
// Same identity as the scan's own de-duplication, so different checks or controls on one page stay separate.
// Findings with no control or check keep the earlier code|page|persona key, so existing baseline diffs read the same.
// A code folded into a finding (evidence.alsoMatched / alsoViolates) gets its own key too.
function findingKeys(result) {
  return new Set((result?.findings || []).flatMap(f => [f.code, ...findingAliasCodes(f)].map(code => {
    const base = `${code}|${f.page}|${f.persona || ''}`;
    const extras = findingIdentityExtras(f);
    return extras.some(Boolean) ? [base, ...extras].join('|') : base;
  })));
}

export async function compareToBaseline(result, baselinePath) {
  const baseline = JSON.parse(await fs.readFile(baselinePath, 'utf8'));
  const currentRoutes = routeIds(result);
  const previousRoutes = routeIds(baseline);
  const currentFindings = findingKeys(result);
  const previousFindings = findingKeys(baseline);

  const addedRoutes = [...currentRoutes].filter(id => !previousRoutes.has(id)).sort();
  const removedRoutes = [...previousRoutes].filter(id => !currentRoutes.has(id)).sort();
  const newFindings = [...currentFindings].filter(id => !previousFindings.has(id)).sort();
  const resolvedFindings = [...previousFindings].filter(id => !currentFindings.has(id)).sort();

  return {
    schema: 'witness-baseline-diff.v1',
    baselineRunId: baseline.runId || null,
    currentRunId: result.runId || null,
    changes: {
      addedRoutes,
      removedRoutes,
      newFindings,
      resolvedFindings,
      pagesDelta: Number(result.summary?.pagesVisited || 0) - Number(baseline.summary?.pagesVisited || 0),
      actionsDelta: Number(result.summary?.actionsInventoried || 0) - Number(baseline.summary?.actionsInventoried || 0)
    },
    summary: {
      behaviorChanged: Boolean(addedRoutes.length || removedRoutes.length),
      newDefects: newFindings.length,
      resolvedDefects: resolvedFindings.length
    }
  };
}
