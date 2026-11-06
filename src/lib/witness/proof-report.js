import crypto from 'node:crypto';
import {buildProofEngagement,verifyApplicationCard,verifyProofEngagement,PROOF_ENGAGEMENT_SCHEMA} from './proof-engagement.js';
import {verifyProofFriction,PROOF_FRICTION_SCHEMA,summarizeProofFriction} from './proof-friction.js';
import {verifyValueProofShape,VALUE_PROOF_SCHEMA} from './value-proof.js';
import {verifyRealWorldExecutionRecord} from './real-world-corpus.js';

export const PROOF_REPORT_SCHEMA='witness-proof-report.v1';

function canonical(value){
  if(Array.isArray(value)) return value.map(canonical);
  if(value&&typeof value==='object') return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}
function fingerprint(value){return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');}

export function buildProofReport({applicationCard,engagement,valueProof=null,friction=null,summary=null}={}){
  if(!verifyApplicationCard(applicationCard)) throw new Error('applicationCard must be a valid witness-application-card.v1 artifact.');
  if(!verifyProofEngagement(engagement)) throw new Error('engagement must be a valid witness-proof-engagement.v1 artifact.');
  if(engagement.schema!==PROOF_ENGAGEMENT_SCHEMA) throw new Error('engagement schema mismatch.');
  if(engagement.applicationId!==applicationCard.applicationId) throw new Error('engagement/application applicationId mismatch.');
  if(engagement.applicationFingerprint!==applicationCard.fingerprint) throw new Error('engagement is not bound to the supplied application card.');
  if(friction!==null){
    if(!verifyProofFriction(friction)) throw new Error('friction must be a valid witness-proof-friction.v1 artifact.');
    if(friction.engagementId!==engagement.engagementId) throw new Error('friction engagementId must match the engagement.');
    if(friction.applicationId!==applicationCard.applicationId) throw new Error('friction applicationId must match the application card.');
    if(friction.applicationFingerprint!==applicationCard.fingerprint) throw new Error('friction is not bound to the supplied application card.');
  }

  if(valueProof!==null){
    if(!verifyValueProofShape(valueProof)) throw new Error('valueProof must be a valid witness-value-proof.v1 artifact.');
    if(!engagement.witnessRuns.some(run=>run.runId===valueProof.evidence.runId)) throw new Error('valueProof runId must reference a WITNESS run in the engagement.');
    if(engagement.outcome.customerConfirmed===true&&valueProof.status!=='CUSTOMER_CONFIRMED'){
      throw new Error('customer-confirmed engagement requires a customer-confirmed value proof.');
    }
    if(valueProof.status==='CUSTOMER_CONFIRMED'&&engagement.outcome.customerConfirmed!==true){
      throw new Error('customer-confirmed value proof requires a customer-confirmed engagement outcome.');
    }
  } else if(engagement.outcome.customerConfirmed===true){
    throw new Error('customer-confirmed engagement requires a customer-confirmed value proof.');
  }

  const workflow=applicationCard.criticalWorkflows.find(w=>w.id===engagement.criticalWorkflowId);
  if(!workflow) throw new Error('engagement critical workflow is absent from application card.');

  const report={
    schema:PROOF_REPORT_SCHEMA,
    version:1,
    status:engagement.outcome.customerConfirmed
      ? engagement.commercial.decision==='BUY'
        ? 'CUSTOMER_CONFIRMED_BUY'
        : engagement.commercial.decision==='NO_VALUE'
          ? 'CUSTOMER_CONFIRMED_NO_VALUE'
          : 'CUSTOMER_CONFIRMED'
      : 'READY_FOR_REVIEW',
    application:{
      applicationId:applicationCard.applicationId,
      name:applicationCard.name,
      domain:applicationCard.domain,
      framework:applicationCard.framework,
      environment:applicationCard.environment,
      authorization:applicationCard.authorization,
      criticalWorkflow:{...workflow},
      applicationCardFingerprint:applicationCard.fingerprint
    },
    executiveSummary:{
      problem:engagement.objective,
      workflow:engagement.criticalWorkflowId,
      customerOutcomeStatus:engagement.outcome.status,
      customerConfirmed:engagement.outcome.customerConfirmed,
      customerConfirmation:valueProof?.outcome?.confirmation||null,
      commercialDecision:engagement.commercial.decision,
      valueProofStatus:valueProof?.status||null,
      customerValueStatement:summary?.customerValueStatement||null,
      limitations:[...applicationCard.knownLimitations]
    },
    technicalEvidence:{
      witnessRuns:engagement.witnessRuns.map(run=>({...run})),
      evidenceReferences:[...engagement.outcome.evidenceReferences],
      valueProofReference:engagement.outcome.valueProofReference||null
    },
    setupFriction:friction
      ? summarizeProofFriction(friction)
      : {schema:PROOF_FRICTION_SCHEMA,effortStatus:'NOT_MEASURED',commercialReadiness:'NOT_MEASURED',customerChangesRequired:false,witnessSetupElapsedSeconds:null,frictionEventCount:0,byClassification:{},bySource:{},fingerprint:null},
    customerOutcome:{
      status:engagement.outcome.status,
      confirmed:engagement.outcome.customerConfirmed,
      baseline:{...engagement.baseline},
      evidenceReferences:[...engagement.outcome.evidenceReferences]
    },
    commercial:{
      plan:engagement.commercial.plan,
      priceUsd:engagement.commercial.priceUsd,
      decision:engagement.commercial.decision
    },
    evidenceBoundary:'Technical observations are WITNESS evidence. Customer outcome, baseline, economics and commercial decision are customer-supplied or attested unless separately verified.'
  };

  if(valueProof!==null){
    report.valueProof={
      schema:VALUE_PROOF_SCHEMA,
      status:valueProof.status,
      evidence:{...valueProof.evidence},
      economics:{...valueProof.economics},
      fingerprint:valueProof.fingerprint
    };
  }

  return {...report,fingerprint:fingerprint(report)};
}

export function buildProofReportFromExecution({
  applicationCard,
  engagement,
  execution,
  valueProof = null,
  friction = null,
  summary = null
} = {}) {
  if (!verifyRealWorldExecutionRecord(execution)) {
    throw new Error('execution must be a valid witness-real-world-execution.v1 artifact.');
  }
  if (execution.application?.applicationId !== applicationCard?.applicationId ||
      execution.application?.fingerprint !== applicationCard?.fingerprint) {
    throw new Error('execution is not bound to the supplied application card.');
  }
  if (execution.criticalWorkflow?.workflowId !== engagement?.criticalWorkflowId) {
    throw new Error('execution critical workflow does not match the proof engagement.');
  }
  if (execution.execution?.runId == null) {
    throw new Error('execution record is missing a run id.');
  }

  const run = {
    runId: execution.execution.runId,
    repositoryHead: execution.execution.repositoryHead ?? null,
    bundleReference: execution.evidence?.bundleReference ?? null,
    resultStatus: execution.execution.outcomeStatus ?? null,
    repeatOfRunId: execution.execution.repeatOfRunId ?? null
  };
  const witnessRuns = [...(engagement.witnessRuns || [])];
  const existing = witnessRuns.findIndex(item => item.runId === run.runId);
  if (existing >= 0) witnessRuns[existing] = run;
  else witnessRuns.push(run);

  const updatedEngagement=buildProofEngagement({
    engagementId:engagement.engagementId,
    applicationCard,
    criticalWorkflowId:engagement.criticalWorkflowId,
    objective:engagement.objective,
    baseline:engagement.baseline,
    witnessRuns,
    outcome:engagement.outcome,
    commercial:engagement.commercial
  });

  return buildProofReport({
    applicationCard,
    engagement:updatedEngagement,
    valueProof,
    friction,
    summary
  });
}

export function verifyProofReport(report){
  if(!report||report.schema!==PROOF_REPORT_SCHEMA||report.version!==1||!report.fingerprint) return false;
  try{return fingerprint({...report,fingerprint:undefined})===report.fingerprint;}catch{return false;}
}
