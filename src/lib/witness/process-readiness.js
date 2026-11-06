import { createHash } from 'node:crypto';
import { analyzeProcessEventLog, PROCESS_EVENT_LOG_SCHEMA, MAX_PROCESS_EVENTS, MAX_PROCESS_CASES } from './process-mining.js';
import { checkProcessConformance, PROCESS_REFERENCE_MODEL_SCHEMA } from './process-conformance.js';

export const PROCESS_READINESS_SCHEMA = 'witness-process-readiness.v1';
export const DEFAULT_MIN_EVENTS = 30;
export const DEFAULT_MIN_CASES = 10;
export const DEFAULT_MIN_ACTIVITIES = 2;
export const DEFAULT_MIN_BOUNDARY_COVERAGE = 0.95;

const MESSAGES = {
  en: {
    nonComparable: 'The event log has structural data-quality or ordering issues. Do not use this output for process conclusions or baseline comparison.',
    smallSample: (events, cases, minEvents, minCases) => `The dataset has ${events} event(s) across ${cases} case(s); the configured exploratory threshold is ${minEvents} events and ${minCases} cases.`,
    lowActivity: (count, min) => `Only ${count} distinct activities were observed; at least ${min} are configured for useful path analysis.`,
    sourceMissing: 'Source lineage metadata is missing or incomplete. The report cannot establish where the data came from or whether the extraction is authoritative.',
    sourcePresent: 'Source lineage metadata is present, but metadata presence alone does not authenticate the source or prove extraction completeness.',
    modelMissing: 'No reference model was supplied. Process boundaries and conformance to an intended process are therefore unverified.',
    boundariesMatch: (matched, total, pct) => `${matched} of ${total} cases have observed first and last activities that match the supplied reference model boundaries (${pct}%). This does not prove that no intermediate events are missing.`,
    boundariesFail: (matched, total, pct, threshold) => `Only ${matched} of ${total} cases match the supplied start/end boundaries (${pct}%); the configured minimum is ${(threshold * 100).toFixed(1)}%. Review the process model, extraction scope, or case correlation.`,
    boundaryUnknown: 'End-to-end lifecycle completeness cannot be established from timestamps and activity labels alone. Cycle time currently means the span between the first and last recorded events for each case.',
    ready: 'The log passed structural validation and configured exploratory sample thresholds. This is exploratory readiness, not production or decision-grade certification.',
    review: 'Some readiness checks need review before relying on automated operational interpretations.',
    blocked: 'Analysis is blocked because the event log is non-comparable.',
    sourceNext: 'Record the source system, extraction query/window, event-time semantics, and a stable source fingerprint in the adapter metadata.',
    scopeNext: 'Provide a reviewed reference model with intended start/end activities and verify extraction coverage against the source system.',
    sampleNext: 'Provide more representative cases and confirm the sample covers the relevant process segments and observation period.',
    qualityNext: 'Resolve each reported data-quality issue; do not fill missing event timestamps with ingestion or report-generation time.',
    conformanceNext: 'Review the reported deviations against the process owner-approved model; do not automatically treat deviations as defects.'
  },
  es: {
    nonComparable: 'El registro de eventos contiene problemas de calidad estructural o de orden. No use este resultado para conclusiones del proceso ni para comparar líneas base.',
    smallSample: (events, cases, minEvents, minCases) => `El conjunto contiene ${events} evento(s) en ${cases} caso(s); el umbral exploratorio configurado es de ${minEvents} eventos y ${minCases} casos.`,
    lowActivity: (count, min) => `Solo se observaron ${count} actividades distintas; se requieren al menos ${min} para un análisis útil de rutas.`,
    sourceMissing: 'Faltan metadatos de procedencia o están incompletos. El informe no puede establecer el origen ni la autoridad de la extracción.',
    sourcePresent: 'Hay metadatos de procedencia, pero su presencia no autentica la fuente ni demuestra que la extracción esté completa.',
    modelMissing: 'No se proporcionó un modelo de referencia. Los límites del proceso y la conformidad con el proceso esperado no están verificados.',
    boundariesMatch: (matched, total, pct) => `${matched} de ${total} casos tienen actividades iniciales y finales observadas que coinciden con el modelo (${pct}%). Esto no demuestra que no falten eventos intermedios.`,
    boundariesFail: (matched, total, pct, threshold) => `Solo ${matched} de ${total} casos coinciden con los límites del modelo (${pct}%); el mínimo configurado es ${(threshold * 100).toFixed(1)}%. Revise el modelo, la extracción o la correlación de casos.`,
    boundaryUnknown: 'La integridad del ciclo completo no puede deducirse únicamente de marcas temporales y actividades. El tiempo de ciclo representa el intervalo entre el primer y último evento registrado.',
    ready: 'El registro superó la validación estructural y los umbrales exploratorios configurados. Esto no certifica preparación para producción ni decisiones críticas.',
    review: 'Algunas comprobaciones requieren revisión antes de confiar en interpretaciones operativas automáticas.',
    blocked: 'El análisis está bloqueado porque el registro no es comparable.',
    sourceNext: 'Registre el sistema de origen, la consulta/ventana de extracción, el significado del tiempo del evento y una huella estable.',
    scopeNext: 'Proporcione un modelo de referencia revisado con actividades iniciales/finales y contraste la cobertura con el sistema de origen.',
    sampleNext: 'Proporcione más casos representativos y confirme que la muestra cubre los segmentos y el periodo relevantes.',
    qualityNext: 'Resuelva los problemas de calidad informados; no sustituya tiempos de evento ausentes por tiempos de ingestión o generación del informe.',
    conformanceNext: 'Revise las desviaciones con el responsable del proceso; no las clasifique automáticamente como defectos.'
  },
  ar: {
    nonComparable: 'يحتوي سجل الأحداث على مشكلات في جودة البيانات أو ترتيب الأحداث. لا تستخدم هذه النتيجة لاستنتاجات العملية أو مقارنة خط أساس.',
    smallSample: (events, cases, minEvents, minCases) => `تحتوي البيانات على ${events} حدثًا عبر ${cases} حالة؛ والحد الاستكشافي المضبوط هو ${minEvents} حدثًا و${minCases} حالة.`,
    lowActivity: (count, min) => `رُصدت ${count} أنشطة متميزة فقط؛ والحد المضبوط لتحليل المسارات المفيد هو ${min}.`,
    sourceMissing: 'بيانات مصدر السجلات ناقصة أو غير موجودة. لا يستطيع التقرير إثبات مصدر البيانات أو موثوقية الاستخراج.',
    sourcePresent: 'توجد بيانات وصفية عن المصدر، لكن وجودها وحده لا يوثّق المصدر ولا يثبت اكتمال الاستخراج.',
    modelMissing: 'لم يُقدَّم نموذج مرجعي؛ لذلك لا تزال حدود العملية والالتزام بالعملية المقصودة غير متحقق منهما.',
    boundariesMatch: (matched, total, pct) => `تتوافق الأنشطة الأولى والأخيرة المرصودة في ${matched} من ${total} حالات مع حدود النموذج المرجعي (${pct}٪). هذا لا يثبت عدم فقد أحداث وسيطة.`,
    boundariesFail: (matched, total, pct, threshold) => `تتوافق حدود ${matched} من ${total} حالات فقط مع النموذج (${pct}٪)، بينما الحد المضبوط هو ${(threshold * 100).toFixed(1)}٪. راجع النموذج أو نطاق الاستخراج أو ربط الحالات.`,
    boundaryUnknown: 'لا يمكن إثبات اكتمال دورة الحياة من التوقيتات وأسماء الأنشطة وحدها. زمن الدورة هنا هو المدة بين أول وآخر حدث مسجل لكل حالة.',
    ready: 'اجتاز السجل التحقق البنيوي وحدود حجم العينة الاستكشافية. هذا لا يعني الجاهزية للإنتاج أو اعتماد القرارات الحرجة.',
    review: 'تحتاج بعض فحوص الجاهزية إلى مراجعة قبل الاعتماد على التفسيرات التشغيلية التلقائية.',
    blocked: 'تم حجب التحليل لأن سجل الأحداث غير قابل للمقارنة.',
    sourceNext: 'سجّل نظام المصدر واستعلام/نافذة الاستخراج ومعنى توقيت الحدث وبصمة ثابتة للمصدر في بيانات الموصل.',
    scopeNext: 'قدّم نموذجًا مرجعيًا تمت مراجعته يحدد أنشطة البداية والنهاية، وتحقق من تغطية الاستخراج مقارنةً بالنظام المصدر.',
    sampleNext: 'وفّر عددًا أكبر من الحالات الممثلة، وتأكد من أن العينة تغطي أجزاء العملية والفترة الزمنية المطلوبة.',
    qualityNext: 'عالج مشكلات جودة البيانات المسجلة؛ لا تستبدل توقيت الحدث المفقود بوقت الإدخال أو إنشاء التقرير.',
    conformanceNext: 'راجع الانحرافات مع مالك العملية والنموذج المعتمد؛ لا تعتبر كل انحراف عيبًا تلقائيًا.'
  }
};

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function fingerprint(value) { return createHash('sha256').update(stableJson(value)).digest('hex'); }
function validateInteger(name, value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new TypeError(`${name} must be an integer between ${min} and ${max}.`);
}
function provenanceSummary(eventLog) {
  const source = isRecord(eventLog.source) ? eventLog.source : {};
  const extraction = isRecord(eventLog.extraction) ? eventLog.extraction : {};
  const adapter = typeof source.adapterSchema === 'string' ? source.adapterSchema : null;
  const format = typeof source.format === 'string' ? source.format : null;
  const inputSha256 = typeof source.inputSha256 === 'string' && /^[a-f0-9]{64}$/.test(source.inputSha256) ? source.inputSha256 : null;
  return {
    metadataPresent: Boolean(adapter || format || inputSha256),
    adapterSchema: adapter,
    format,
    inputSha256Declared: Boolean(inputSha256),
    extractionStatus: typeof extraction.status === 'string' ? extraction.status : null,
    authenticityVerified: false,
    completenessVerified: false,
    note: 'This report records metadata presence only. It does not cryptographically authenticate the source or prove that the source extraction is complete.'
  };
}

/**
 * Assess whether an event log is structurally usable and sufficiently sampled for exploratory work.
 * A pass never means production readiness. Case-boundary matches are only a check against a supplied
 * model; they cannot prove that unseen events are absent from the underlying source system.
 */
export function assessProcessReadiness(eventLog, {
  referenceModel = null,
  minEvents = DEFAULT_MIN_EVENTS,
  minCases = DEFAULT_MIN_CASES,
  minActivities = DEFAULT_MIN_ACTIVITIES,
  minBoundaryCoverage = DEFAULT_MIN_BOUNDARY_COVERAGE,
  locale = 'en'
} = {}) {
  validateInteger('minEvents', minEvents, 1, MAX_PROCESS_EVENTS);
  validateInteger('minCases', minCases, 1, MAX_PROCESS_CASES);
  validateInteger('minActivities', minActivities, 1, 100_000);
  if (typeof minBoundaryCoverage !== 'number' || !Number.isFinite(minBoundaryCoverage) || minBoundaryCoverage < 0 || minBoundaryCoverage > 1) {
    throw new TypeError('minBoundaryCoverage must be a finite number between 0 and 1.');
  }
  if (!Object.hasOwn(MESSAGES, locale)) throw new TypeError('locale must be one of: en, es, ar.');
  if (!isRecord(eventLog) || eventLog.schema !== PROCESS_EVENT_LOG_SCHEMA || !Array.isArray(eventLog.events)) {
    throw new TypeError(`eventLog must use ${PROCESS_EVENT_LOG_SCHEMA} and contain an events array.`);
  }
  if (referenceModel !== null && (!isRecord(referenceModel) || referenceModel.schema !== PROCESS_REFERENCE_MODEL_SCHEMA)) {
    throw new TypeError(`referenceModel must use ${PROCESS_REFERENCE_MODEL_SCHEMA} when supplied.`);
  }

  const analysis = analyzeProcessEventLog(eventLog);
  const msg = MESSAGES[locale];
  const checks = [];
  const warnings = [];
  const nextActions = [];
  const addCheck = (code, status, message, action = null) => {
    checks.push({ code, status, message });
    if (status === 'WARN') warnings.push({ code, message });
    if (action && status !== 'PASS') nextActions.push({ code, priority: status === 'BLOCK' ? 'high' : 'medium', action });
  };

  const qualityOkay = analysis.comparable === true
    && analysis.status === 'complete'
    && analysis.dataQuality?.complete === true
    && analysis.dataQuality?.issueCount === 0;
  addCheck('STRUCTURAL_DATA_QUALITY', qualityOkay ? 'PASS' : 'BLOCK', qualityOkay ? 'Structural event-log validation passed.' : msg.nonComparable, qualityOkay ? null : msg.qualityNext);

  const source = provenanceSummary(eventLog);
  addCheck('SOURCE_LINEAGE_METADATA', source.metadataPresent ? 'PASS' : 'WARN', source.metadataPresent ? msg.sourcePresent : msg.sourceMissing, source.metadataPresent ? null : msg.sourceNext);

  const summary = analysis.summary;
  const adequateEvents = summary.totalEvents >= minEvents;
  const adequateCases = summary.totalCases >= minCases;
  const adequateActivities = summary.activityCount >= minActivities;
  const sampleOkay = adequateEvents && adequateCases && adequateActivities;
  addCheck('EXPLORATORY_SAMPLE_SIZE', sampleOkay ? 'PASS' : 'WARN', sampleOkay
    ? `Sample meets configured thresholds (${summary.totalEvents} events, ${summary.totalCases} cases, ${summary.activityCount} activities).`
    : msg.smallSample(summary.totalEvents, summary.totalCases, minEvents, minCases), sampleOkay ? null : msg.sampleNext);
  addCheck('ACTIVITY_DIVERSITY', adequateActivities ? 'PASS' : 'WARN', adequateActivities ? `${summary.activityCount} distinct activities were observed.` : msg.lowActivity(summary.activityCount, minActivities), adequateActivities ? null : msg.sampleNext);

  let conformance = null;
  let boundaryScope;
  let boundaryOkay = false;
  if (referenceModel !== null && !analysis.comparable) {
    boundaryScope = { status: 'NOT_ASSESSED_NON_COMPARABLE', caseCount: summary.totalCases, boundaryMatchingCaseCount: null, boundaryCoverage: null, threshold: minBoundaryCoverage };
    addCheck('REFERENCE_MODEL_BOUNDARY_COVERAGE', 'WARN', msg.nonComparable, msg.scopeNext);
  } else if (referenceModel !== null && analysis.comparable) {
    conformance = checkProcessConformance(eventLog, referenceModel);
    if (!conformance.comparable) {
      boundaryScope = { status: 'NON_COMPARABLE', caseCount: summary.totalCases, boundaryMatchingCaseCount: null, boundaryCoverage: null, threshold: minBoundaryCoverage };
      addCheck('REFERENCE_MODEL_BOUNDARY_COVERAGE', 'WARN', msg.nonComparable, msg.scopeNext);
    } else {
      const startSet = new Set(conformance.referenceModel.startActivities);
      const endSet = new Set(conformance.referenceModel.endActivities);
      const matched = conformance.cases.filter((item) => item.activities.length > 0
        && startSet.has(item.activities[0]) && endSet.has(item.activities.at(-1))).length;
      const total = conformance.cases.length;
      const rate = total > 0 ? matched / total : null;
      boundaryOkay = rate !== null && rate >= minBoundaryCoverage;
      boundaryScope = {
        status: boundaryOkay ? 'BOUNDARIES_MATCH_REFERENCE_MODEL' : 'BOUNDARY_COVERAGE_BELOW_THRESHOLD',
        caseCount: total,
        boundaryMatchingCaseCount: matched,
        boundaryCoverage: rate,
        threshold: minBoundaryCoverage,
        modelId: conformance.modelId,
        modelMethod: conformance.method,
        limitation: 'Boundary agreement is not proof of complete extraction; intermediate events can still be missing.'
      };
      addCheck('REFERENCE_MODEL_BOUNDARY_COVERAGE', boundaryOkay ? 'PASS' : 'WARN', boundaryOkay
        ? msg.boundariesMatch(matched, total, Number((rate * 100).toFixed(1)))
        : msg.boundariesFail(matched, total, Number(((rate ?? 0) * 100).toFixed(1)), minBoundaryCoverage), boundaryOkay ? null : msg.scopeNext);
      if (conformance.status === 'DEVIATIONS_FOUND') {
        addCheck('REFERENCE_MODEL_CONFORMANCE', 'WARN', `${conformance.summary.deviationCount} deviation(s) were found against the supplied reference model.`, msg.conformanceNext);
      } else {
        addCheck('REFERENCE_MODEL_CONFORMANCE', 'PASS', 'Observed traces passed the supplied direct-transition and boundary checks. This is limited to the supplied model.', null);
      }
    }
  } else if (referenceModel === null) {
    boundaryScope = {
      status: 'UNVERIFIED', caseCount: summary.totalCases, boundaryMatchingCaseCount: null,
      boundaryCoverage: null, threshold: minBoundaryCoverage,
      limitation: 'No reference model was supplied. Event-log completeness does not establish full business lifecycle coverage.'
    };
    addCheck('REFERENCE_MODEL_BOUNDARY_COVERAGE', 'WARN', msg.modelMissing, msg.scopeNext);
  }
  addCheck('LIFECYCLE_COMPLETENESS_LIMIT', 'WARN', msg.boundaryUnknown, msg.scopeNext);

  const blockers = checks.filter((item) => item.status === 'BLOCK').map((item) => item.code);
  const sampleReview = !sampleOkay;
  const boundaryReview = referenceModel !== null && analysis.comparable && !boundaryOkay;
  let status;
  if (!qualityOkay) status = 'BLOCKED_NON_COMPARABLE';
  else if (sampleReview || boundaryReview) status = 'REVIEW_REQUIRED';
  else status = 'READY_FOR_EXPLORATORY_ANALYSIS';

  const hasSourceScope = typeof eventLog.source?.semanticScope === 'string' || typeof eventLog.source?.scope === 'string';
  const report = {
    schema: PROCESS_READINESS_SCHEMA,
    status,
    analysisComparable: analysis.comparable,
    input: {
      schema: eventLog.schema,
      runId: typeof eventLog.runId === 'string' ? eventLog.runId : null,
      sourceSemanticScopeDeclared: hasSourceScope,
      eventCount: summary.totalEvents,
      caseCount: summary.totalCases,
      activityCount: summary.activityCount,
      variantCount: summary.variantCount,
      inputFingerprint: fingerprint(eventLog)
    },
    thresholds: { minEvents, minCases, minActivities, minBoundaryCoverage },
    sourceLineage: source,
    lifecycleScope: boundaryScope,
    checks,
    warnings,
    nextActions,
    decision: {
      exploratoryAnalysisAllowed: analysis.comparable === true,
      baselineComparisonEligible: analysis.comparable === true,
      automatedOperationalPatternInsightsAllowed: status === 'READY_FOR_EXPLORATORY_ANALYSIS',
      businessProcessConformanceEvaluated: conformance?.comparable === true,
      endToEndLifecycleCompletenessEstablished: false,
      endToEndCycleTimeClaimAllowed: false,
      productionReady: false,
      blockers,
      rationale: status === 'BLOCKED_NON_COMPARABLE' ? msg.blocked : status === 'REVIEW_REQUIRED' ? msg.review : msg.ready
    },
    linkedReports: {
      processAnalysisSchema: analysis.schema,
      processConformanceSchema: conformance?.schema ?? null,
      processConformanceStatus: conformance?.status ?? null,
      processConformanceSummary: conformance?.summary ?? null
    },
    limitations: [
      'Exploratory readiness is not production, compliance, or decision-grade certification.',
      'Structural data quality does not prove that the extraction includes every event from the underlying process.',
      'Matching the first and last observed activities to a reference model does not prove that intermediate events are complete.',
      'Case cycle time means max recorded event time minus min recorded event time; it may not be end-to-end business lifecycle time.',
      'Source metadata presence does not cryptographically authenticate the source or prove extraction completeness.',
      'Conformance is limited to the supplied transition model and is not Petri-net token replay or optimal alignment.'
    ]
  };
  report.fingerprint = fingerprint(report);
  return report;
}
