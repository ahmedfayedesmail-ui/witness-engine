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
  const regression = result?.regressionMemory || null;
  const authzRegressions = Array.isArray(regression?.authorizationRegressions) ? regression.authorizationRegressions : [];
  const criticalWorkflowRegressions = Array.isArray(regression?.criticalWorkflowRegressions) ? regression.criticalWorkflowRegressions : [];
  const behaviorDrifts = Array.isArray(regression?.behaviorDrifts) ? regression.behaviorDrifts : [];
  const reasons = [];

  if (blocked.length) reasons.push(`blocked conditions present: ${blocked.join(', ')}`);
  if (authzRegressions.length) reasons.push(`${authzRegressions.length} confirmed authorization regression(s) detected by Regression Memory`);
  if (criticalWorkflowRegressions.length) reasons.push(`${criticalWorkflowRegressions.length} critical workflow boundary regression(s) detected`);
  if (high.length) reasons.push(`${high.length} confirmed high-severity finding(s)`);
  if (logic.length) reasons.push(`${logic.length} confirmed behavior/authorization contradiction(s)`);
  if (failOnMedium && medium.length) reasons.push(`${medium.length} confirmed medium-severity finding(s)`);
  if (behaviorDrifts.length && !authzRegressions.length && !criticalWorkflowRegressions.length) {
    reasons.push(`${behaviorDrifts.length} behavioral drift(s) require review`);
  }
  if (minRouteCoverage != null && coverage != null && coverage < minRouteCoverage) reasons.push(`route coverage ${(coverage*100).toFixed(1)}% is below ${(minRouteCoverage*100).toFixed(1)}% gate`);
  if (minRouteCoverage != null && coverage == null) reasons.push('route coverage is unknown');

  let status = 'PASS';
  if (blocked.length) status = 'BLOCKED';
  else if (authzRegressions.length || criticalWorkflowRegressions.length || high.length || logic.length || (failOnMedium && medium.length)) status = 'FAIL';
  else if ((minRouteCoverage != null && coverage != null && coverage < minRouteCoverage) || (minRouteCoverage != null && coverage == null)) status = 'REVIEW';
  else if (medium.length || behaviorDrifts.length || regression?.status === 'REVIEW') status = 'REVIEW';

  return {
    schema:'witness-release-gate.v1',
    status,
    mode,
    reasons,
    metrics:{
      highConfirmed:high.length,
      mediumConfirmed:medium.length,
      logicConfirmed:logic.length,
      blocked:blocked.length,
      routeCoverage:coverage,
      authorizationRegressions:authzRegressions.length,
      criticalWorkflowRegressions:criticalWorkflowRegressions.length,
      behaviorDrifts:behaviorDrifts.length
    },
    policy:{
      highAlwaysFail:true,
      logicContradictionsAlwaysFail:true,
      authorizationRegressionsAlwaysFail:true,
      criticalWorkflowRegressionsAlwaysFail:true,
      mediumFailsOnlyWhenEnabled:failOnMedium,
      blockedAlwaysBlock:true,
      minRouteCoverage:minRouteCoverage
    }
  };
}
