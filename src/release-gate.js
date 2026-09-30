const CONTRADICTION_PREFIXES = ['TRUTH-','CONTRADICTION-','BUSINESS-TRUTH-','AUTHZ-','JOURNEY-'];
function isConfirmed(f) { return ['confirmed','reproduced'].includes(String(f?.confidence || '').toLowerCase()); }
function isLogicFinding(f) { return CONTRADICTION_PREFIXES.some(prefix => String(f?.code || '').startsWith(prefix)); }

export function evaluateReleaseGate(result, { mode='standard', failOnMedium=false, minRouteCoverage=null } = {}) {
  const findings = result?.findings || [];
  const blocked = result?.summary?.blocked || [];
  const high = findings.filter(f => f.severity === 'high' && isConfirmed(f));
  const medium = findings.filter(f => f.severity === 'medium' && isConfirmed(f));
  const logic = findings.filter(f => isLogicFinding(f) && isConfirmed(f));
  const coverage = result?.coverage?.routeCoverage;
  const reasons = [];

  if (blocked.length) reasons.push(`blocked conditions present: ${blocked.join(', ')}`);
  if (high.length) reasons.push(`${high.length} confirmed high-severity finding(s)`);
  if (logic.length) reasons.push(`${logic.length} confirmed behavior/authorization contradiction(s)`);
  if (failOnMedium && medium.length) reasons.push(`${medium.length} confirmed medium-severity finding(s)`);
  if (minRouteCoverage != null && coverage != null && coverage < minRouteCoverage) reasons.push(`route coverage ${(coverage*100).toFixed(1)}% is below ${(minRouteCoverage*100).toFixed(1)}% gate`);
  if (minRouteCoverage != null && coverage == null) reasons.push('route coverage is unknown');

  let status = 'PASS';
  if (blocked.length) status = 'BLOCKED';
  else if (high.length || logic.length || (failOnMedium && medium.length)) status = 'FAIL';
  else if ((minRouteCoverage != null && coverage != null && coverage < minRouteCoverage) || (minRouteCoverage != null && coverage == null)) status = 'REVIEW';
  else if (medium.length) status = 'REVIEW';

  return {
    schema:'witness-release-gate.v1',
    status,
    mode,
    reasons,
    metrics:{highConfirmed:high.length,mediumConfirmed:medium.length,logicConfirmed:logic.length,blocked:blocked.length,routeCoverage:coverage},
    policy:{highAlwaysFail:true,logicContradictionsAlwaysFail:true,mediumFailsOnlyWhenEnabled:failOnMedium,blockedAlwaysBlock:true,minRouteCoverage:minRouteCoverage}
  };
}
