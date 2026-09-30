import crypto from 'node:crypto';
import { buildChangeImpact } from './change-impact.js';
import { buildPersonaSimulationPlan } from './persona-simulation.js';
import { evaluateReleaseGate } from './release-gate.js';

function fingerprint(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
}

export function buildApplicationSentinel({ result, stateModel, previousStateModel=null, gateOptions={} } = {}) {
  const impact = buildChangeImpact({
    changedFiles: result?.changedFiles || [],
    repository: result?.repository || null,
    stateModel
  });
  const simulation = buildPersonaSimulationPlan({ repository: result?.repository || null, changeImpact: impact, stateModel });
  const gate = evaluateReleaseGate(result, gateOptions);
  const unknowns = [];
  if ((result?.summary?.blocked || []).length) unknowns.push(...result.summary.blocked);
  for (const persona of result?.personas || []) {
    if ((result?.pages || []).filter(p => p.persona === persona).length === 0) unknowns.push(`NO_BROWSER_OBSERVATION:${persona}`);
  }
  if (result?.authorization?.authorized !== true) unknowns.push('TARGET_NOT_AUTHORIZED');
  const before = previousStateModel ? fingerprint({states:previousStateModel.states,transitions:previousStateModel.transitions}) : null;
  const after = fingerprint({states:stateModel?.states,transitions:stateModel?.transitions});

  return {
    schema:'witness-application-sentinel.v1',
    applicationFingerprint:after,
    behaviorMemory:{currentFingerprint:after,previousFingerprint:before,changed:Boolean(before && before!==after)},
    risk:impact,
    behavior:{
      stateCount:stateModel?.summary?.states || 0,
      transitionCount:stateModel?.summary?.transitions || 0,
      divergentActions:stateModel?.summary?.divergentActions || 0,
      newDivergences: stateModel && previousStateModel ? (stateModel.divergentActions || []).filter(d => !(previousStateModel.divergentActions || []).some(pd => pd.id===d.id)).length : null
    },
    simulation,
    gate,
    unknowns:[...new Set(unknowns)],
    designPrinciples:[
      'evidence before inference',
      'authorization before deep inspection',
      'safe exploration before destructive action',
      'deterministic gate before optional AI interpretation'
    ]
  };
}
