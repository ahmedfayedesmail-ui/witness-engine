import { createHash } from 'node:crypto';
import { PROCESS_ANALYSIS_SCHEMA } from './process-mining.js';
import { PROCESS_CONFORMANCE_SCHEMA } from './process-conformance.js';
import { PROCESS_VARIANT_DRIFT_SCHEMA } from './process-variant-drift.js';

export const PROCESS_INSIGHTS_SCHEMA = 'witness-process-insights.v1';
export const DEFAULT_INSIGHT_MINIMUM_CASES = 10;

const COPY = {
  en: {
    noTitle: 'Process overview',
    incompleteTitle: 'Do not trust operational conclusions yet',
    incompleteBody: (count, issues) => `The event log is not comparable (${count} data-quality issue(s); ${issues || 'no issue codes supplied'}). Operational performance and path recommendations have been withheld.`,
    incompleteAction: 'Correct the source data or event-order ambiguity, regenerate the event log, and analyze it again before comparing runs or setting a baseline.',
    overview: (cases, events, variants) => `Data coverage: ${cases} case(s), ${events} accepted event(s), ${variants} observed path variant(s).`,
    smallSample: (cases, minimum) => `Available case count: ${cases}. The configured minimum for operational pattern recommendations is ${minimum}. The report describes coverage but does not infer recurring performance patterns from a smaller sample.`,
    smallSampleAction: 'Collect additional complete cases before relying on recurring-pattern thresholds.',
    reworkTitle: 'Repeated activities are common',
    reworkBody: (repeated, cases, share) => `${repeated} of ${cases} cases (${share}%) repeat at least one activity. This is an observed pattern, not proof of a defect.`,
    reworkAction: 'Review which activities repeat and segment the affected cases by path and relevant business attributes before changing the process.',
    longTailTitle: 'Some cases take much longer than typical',
    longTailBody: (p95, p50, ratio) => `The 95th-percentile cycle time is ${p95}, compared with a median of ${p50} (${ratio}× the median). This identifies a long tail but does not explain its cause.`,
    longTailAction: 'Inspect the longest-running cases and compare their paths, waiting intervals, and available business attributes; validate the suspected mechanism before acting.',
    dominantTitle: 'One process path dominates the observed cases',
    dominantBody: (share, cases, steps) => `The most frequent path accounts for ${share}% of ${cases} cases and contains ${steps} activity step(s). Frequency alone does not determine whether the path is good or bad.`,
    dominantAction: 'Confirm whether this is the intended standard path, then compare its outcomes and performance against the alternatives.',
    waitTitle: 'A recurring transition has a long waiting-time tail',
    waitBody: (from, to, p95, p50, ratio, samples) => `For the observed transition “${from} → ${to}”, the 95th-percentile inter-event wait is ${p95}, versus a median of ${p50} (${ratio}×; ${samples} observations). This is a queue/wait candidate, not a proven root cause.`,
    waitAction: 'Inspect cases using this transition, confirm the timestamp semantics and operational calendar, and check relevant ownership, queues, or hand-off data if available.',
    conformanceTitle: 'Observed paths deviate from the supplied reference model',
    conformanceBody: (bad, total, rawRate, policyRate, allowed, notAllowed) => `${bad} of ${total} cases deviate from the supplied model (${rawRate}% raw conformance). Policy conformance is ${policyRate}%; active-allowlist deviations: ${allowed}; deviations without an active exception: ${notAllowed}.`,
    conformanceAction: 'Review the highest-frequency deviation types against the approved process definition. Confirm whether the reference model is current and whether any exception has a valid approval.',
    conformanceOnlyAllowedTitle: 'Observed deviations are covered by the current allowlist',
    conformanceOnlyAllowedBody: (allowed, rawRate, policyRate) => `Active-allowlist deviations: ${allowed}. Raw conformance is ${rawRate}% while policy conformance is ${policyRate}%. The original deviations remain in the evidence.`,
    conformanceOnlyAllowedAction: 'Review the exception approvals and expiry dates periodically; do not treat an allowlisted deviation as a conforming path in the original model.',
    perfGapTitle: 'Performance differs between conforming and deviating cases',
    perfGapBody: (p50c, p50d, diff, countC, countD) => `Median cycle time is ${p50c} for conforming cases and ${p50d} for deviating cases (${diff}% difference relative to conforming cases; cohorts ${countC} and ${countD}). This is a descriptive association, not evidence that deviation caused the difference.`,
    perfGapAction: 'Check whether the groups are comparable and segment by volume, case type, priority, and calendar time before testing a causal explanation.',
    driftTitle: 'Process paths changed between the two analyses',
    driftBody: (newCount, absent, shifted, changed) => `The comparison found ${newCount} new path variant(s), ${absent} previously observed variant(s) now absent, ${shifted} variant(s) with material share shifts, and ${changed} variant(s) with frequency changes.`,
    driftAction: 'Review the changed paths against a known release, policy, source-system, or workload change before treating the drift as regression.',
    noAlerts: 'No configured operational insight threshold was triggered by the supplied comparable analysis. This is not a guarantee that the process is healthy.',
    priority: { critical: 'Critical', high: 'High', medium: 'Medium', info: 'Information' },
    caveatNoCause: 'The pattern is descriptive. It does not establish causation.',
    sourceAnalysis: 'Process analysis', sourceConformance: 'Conformance report', sourceDrift: 'Variant drift report',
    insufficientConformance: 'The supplied conformance report is not comparable; no conformance conclusion is drawn.',
    insufficientDrift: 'The supplied drift report is not comparable; no drift conclusion is drawn.',
    evidenceQuality: 'Data quality',
    sampleCaveat: 'Threshold-based patterns are suppressed when the sample is below the configured minimum.',
    limitations: [
      'Insights are deterministic threshold-based summaries, not a replacement for domain review.',
      'A pattern or performance difference does not by itself establish a root cause or causal effect.',
      'Conformance conclusions apply only to the supplied reference model and the checker method used by that report.',
      'Business-process interpretation requires trustworthy case correlation, event semantics, and source timestamps.'
    ]
  },
  es: {
    noTitle: 'Resumen del proceso',
    incompleteTitle: 'Aún no deben aceptarse conclusiones operativas',
    incompleteBody: (count, issues) => `El registro de eventos no es comparable (${count} problema(s) de calidad; ${issues || 'sin códigos de incidencia'}). Se han omitido las recomendaciones operativas.`,
    incompleteAction: 'Corrija los datos de origen o la ambigüedad del orden de eventos, genere de nuevo el registro y vuelva a analizarlo antes de comparar ejecuciones o crear una línea base.',
    overview: (cases, events, variants) => `Cobertura de datos: ${cases} caso(s), ${events} evento(s) aceptado(s) y ${variants} variante(s) de recorrido observada(s).`,
    smallSample: (cases, minimum) => `Casos disponibles: ${cases}. El mínimo configurado para recomendar patrones operativos es ${minimum}. Se describe la cobertura, pero no se infieren patrones recurrentes de rendimiento con una muestra menor.`,
    smallSampleAction: 'Añada más casos completos antes de confiar en los umbrales de patrones recurrentes.',
    reworkTitle: 'Se repiten actividades con frecuencia',
    reworkBody: (repeated, cases, share) => `${repeated} de ${cases} casos (${share} %) repiten al menos una actividad. Es un patrón observado, no una prueba de defecto.`,
    reworkAction: 'Revise qué actividades se repiten y segmente los casos afectados por recorrido y atributos de negocio relevantes antes de cambiar el proceso.',
    longTailTitle: 'Algunos casos tardan mucho más de lo habitual',
    longTailBody: (p95, p50, ratio) => `El tiempo de ciclo del percentil 95 es ${p95}, frente a una mediana de ${p50} (${ratio}× la mediana). Esto identifica una cola larga, pero no explica su causa.`,
    longTailAction: 'Inspeccione los casos más largos y compare sus recorridos, esperas y atributos disponibles; valide el mecanismo sospechado antes de intervenir.',
    dominantTitle: 'Un recorrido domina los casos observados',
    dominantBody: (share, cases, steps) => `El recorrido más frecuente representa el ${share} % de ${cases} casos y contiene ${steps} paso(s). La frecuencia por sí sola no determina si el recorrido es bueno o malo.`,
    dominantAction: 'Confirme si es el recorrido estándar esperado y compare sus resultados y rendimiento con las alternativas.',
    waitTitle: 'Una transición recurrente presenta esperas prolongadas',
    waitBody: (from, to, p95, p50, ratio, samples) => `Para la transición “${from} → ${to}”, la espera entre eventos del percentil 95 es ${p95}, frente a una mediana de ${p50} (${ratio}×; ${samples} observaciones). Es una candidata a análisis de cola, no una causa raíz demostrada.`,
    waitAction: 'Inspeccione los casos que usan esta transición, valide los significados temporales y el calendario operativo, y revise colas o traspasos si hay datos disponibles.',
    conformanceTitle: 'Los recorridos observados se desvían del modelo de referencia',
    conformanceBody: (bad, total, rawRate, policyRate, allowed, notAllowed) => `${bad} de ${total} casos se desvían del modelo (${rawRate} % de conformidad original). La conformidad según la política es ${policyRate} %; desviaciones con excepción activa: ${allowed}; desviaciones sin excepción activa: ${notAllowed}.`,
    conformanceAction: 'Revise los tipos de desviación más frecuentes frente al proceso aprobado. Confirme que el modelo esté actualizado y que cada excepción tenga una aprobación válida.',
    conformanceOnlyAllowedTitle: 'Las desviaciones observadas están cubiertas por la lista de excepciones',
    conformanceOnlyAllowedBody: (allowed, rawRate, policyRate) => `Desviaciones cubiertas por excepciones activas: ${allowed}. La conformidad original es ${rawRate} % y la conformidad según la política es ${policyRate} %. Las desviaciones originales permanecen en la evidencia.`,
    conformanceOnlyAllowedAction: 'Revise periódicamente las aprobaciones y caducidades; una desviación autorizada no se convierte en un recorrido conforme al modelo original.',
    perfGapTitle: 'El rendimiento difiere entre casos conformes y desviados',
    perfGapBody: (p50c, p50d, diff, countC, countD) => `La mediana del tiempo de ciclo es ${p50c} en los casos conformes y ${p50d} en los desviados (${diff} % de diferencia respecto a los conformes; cohortes de ${countC} y ${countD}). Es una asociación descriptiva, no una prueba de causalidad.`,
    perfGapAction: 'Compruebe si los grupos son comparables y segmente por volumen, tipo de caso, prioridad y calendario antes de probar una explicación causal.',
    driftTitle: 'Los recorridos del proceso han cambiado entre análisis',
    driftBody: (newCount, absent, shifted, changed) => `La comparación encontró ${newCount} variantes nuevas, ${absent} variantes antes observadas que ahora no aparecen, ${shifted} variantes con cambios relevantes de cuota y ${changed} variantes con cambios de frecuencia.`,
    driftAction: 'Compare los recorridos cambiados con versiones, políticas, fuentes o cargas de trabajo conocidas antes de considerar la variación una regresión.',
    noAlerts: 'El análisis comparable no activó los umbrales operativos configurados. Esto no garantiza que el proceso esté sano.',
    priority: { critical: 'Crítica', high: 'Alta', medium: 'Media', info: 'Información' },
    caveatNoCause: 'El patrón es descriptivo. No demuestra causalidad.',
    sourceAnalysis: 'Análisis del proceso', sourceConformance: 'Informe de conformidad', sourceDrift: 'Informe de deriva de variantes',
    insufficientConformance: 'El informe de conformidad no es comparable; no se extrae una conclusión de conformidad.',
    insufficientDrift: 'El informe de deriva no es comparable; no se extrae una conclusión de deriva.',
    evidenceQuality: 'Calidad de datos',
    sampleCaveat: 'Los patrones por umbral se omiten si la muestra es inferior al mínimo configurado.',
    limitations: [
      'Los resultados son resúmenes deterministas basados en umbrales, no sustituyen la revisión del dominio.',
      'Un patrón o una diferencia de rendimiento no demuestra por sí mismo una causa raíz ni un efecto causal.',
      'La conformidad se limita al modelo de referencia suministrado y al método del informe.',
      'La interpretación empresarial requiere correlación fiable de casos, semántica de eventos y marcas de tiempo de origen.'
    ]
  },
  ar: {
    noTitle: 'ملخص العملية',
    incompleteTitle: 'لا تعتمد على الاستنتاجات التشغيلية حتى الآن',
    incompleteBody: (count, issues) => `سجل الأحداث غير قابل للمقارنة (${count} مشكلة جودة؛ ${issues || 'لم تُقدَّم رموز للمشكلات'}). لذلك حُجبت توصيات الأداء والمسارات التشغيلية.`,
    incompleteAction: 'صحّح بيانات المصدر أو غموض ترتيب الأحداث، ثم أعد إنشاء سجل الأحداث وتحليله قبل مقارنة التشغيلات أو إنشاء خط أساس.',
    overview: (cases, events, variants) => `ملخص البيانات: الحالات ${cases}؛ الأحداث المقبولة ${events}؛ أنماط المسار المختلفة ${variants}.`,
    smallSample: (cases, minimum) => `عدد الحالات المتاحة ${cases}، والحد الأدنى المحدد لاستخلاص الأنماط التشغيلية ${minimum}. سيعرض التقرير حجم البيانات، لكنه لن يستنتج أنماط أداء متكررة من عينة أصغر.`,
    smallSampleAction: 'اجمع حالات مكتملة إضافية قبل الاعتماد على حدود الأنماط المتكررة.',
    reworkTitle: 'تكرار الأنشطة ملحوظ',
    reworkBody: (repeated, cases, share) => `${repeated} من أصل ${cases} حالة (${share}٪) تكرر نشاطًا واحدًا على الأقل. هذا نمط مرصود، وليس دليلًا وحده على وجود خلل.`,
    reworkAction: 'افحص الأنشطة المتكررة، وقارن مسارات الحالات المتأثرة وخصائصها التشغيلية قبل تغيير العملية.',
    longTailTitle: 'بعض الحالات تستغرق وقتًا أطول بكثير من المعتاد',
    longTailBody: (p95, p50, ratio) => `الزمن عند المئين 95 لدورة العملية هو ${p95}، مقابل وسيط قدره ${p50} (أي ${ratio} ضعف الوسيط). يشير ذلك إلى ذيل زمني طويل، لكنه لا يحدد سببه.`,
    longTailAction: 'افحص الحالات الأطول زمنًا، وقارن مساراتها وفترات الانتظار وخصائصها المتاحة، ثم اختبر التفسير المحتمل قبل اتخاذ إجراء.',
    dominantTitle: 'مسار واحد يستحوذ على معظم الحالات المرصودة',
    dominantBody: (share, cases, steps) => `يمثل المسار الأكثر تكرارًا ${share}٪ من أصل ${cases} حالة، وعدد خطواته ${steps}. كثرة التكرار وحدها لا تعني أن المسار صحيح أو خاطئ.`,
    dominantAction: 'تحقق مما إذا كان هذا هو المسار القياسي المتوقع، ثم قارن نتائجه وأداءه بالمسارات البديلة.',
    waitTitle: 'انتظار طويل في انتقال متكرر بين نشاطين',
    waitBody: (from, to, p95, p50, ratio, samples) => `في الانتقال المرصود من «${from}» إلى «${to}»، تبلغ فترة الانتظار عند المئين 95 ${p95} مقابل وسيط ${p50} (${ratio} ضعفًا؛ ${samples} ملاحظة). هذه نقطة تستحق الفحص، وليست سببًا جذريًا مثبتًا.`,
    waitAction: 'افحص الحالات التي تستخدم هذا الانتقال، وتحقق من معنى التوقيتات وساعات العمل، ثم راجع الطوابير أو عمليات التسليم إن كانت بياناتها متاحة.',
    conformanceTitle: 'المسارات المرصودة تخالف النموذج المرجعي المقدم',
    conformanceBody: (bad, total, rawRate, policyRate, allowed, notAllowed) => `${bad} من أصل ${total} حالة تخالف النموذج المقدم (نسبة الالتزام الأصلية ${rawRate}٪). نسبة الالتزام وفق السياسة ${policyRate}٪. عدد المخالفات المشمولة باستثناء نشط: ${allowed}؛ وغير المشمولة باستثناء نشط: ${notAllowed}.`,
    conformanceAction: 'راجع أنواع المخالفات الأكثر تكرارًا مقارنةً بالعملية المعتمدة، وتأكد من أن النموذج حديث وأن لكل استثناء موافقة صالحة.',
    conformanceOnlyAllowedTitle: 'المخالفات المرصودة مشمولة بقائمة الاستثناءات الحالية',
    conformanceOnlyAllowedBody: (allowed, rawRate, policyRate) => `عدد المخالفات المشمولة باستثناء نشط: ${allowed}. الالتزام بالنموذج الأصلي ${rawRate}٪، والالتزام وفق السياسة ${policyRate}٪. تظل المخالفات الأصلية محفوظة في الأدلة.`,
    conformanceOnlyAllowedAction: 'راجع الموافقات وتواريخ انتهائها دوريًا؛ الاستثناء لا يحوّل المسار المخالف إلى مسار مطابق للنموذج الأصلي.',
    perfGapTitle: 'يوجد اختلاف في الأداء بين الحالات المطابقة والمخالفة',
    perfGapBody: (p50c, p50d, diff, countC, countD) => `وسيط زمن الدورة للحالات المطابقة ${p50c} وللحالات المخالفة ${p50d} (فرق ${diff}٪ نسبةً إلى الحالات المطابقة؛ أحجام المجموعتين ${countC} و${countD}). هذه علاقة وصفية وليست إثباتًا للسببية.`,
    perfGapAction: 'تحقق من قابلية مقارنة المجموعتين، وقسّمهما حسب حجم العملية ونوع الحالة والأولوية والفترة الزمنية قبل اختبار تفسير سببي.',
    driftTitle: 'مسارات العملية تغيّرت بين التحليلين',
    driftBody: (newCount, absent, shifted, changed) => `أظهرت المقارنة الآتي: المسارات الجديدة ${newCount}؛ المسارات السابقة التي لم تعد مرصودة ${absent}؛ المسارات التي تغيرت حصتها بصورة ملحوظة ${shifted}؛ المسارات التي تغير تكرارها ${changed}.`,
    driftAction: 'قارن المسارات المتغيرة مع إصدارات النظام والسياسات ومصادر البيانات وحجم العمل قبل اعتبار التغير تراجعًا أو خللًا.',
    noAlerts: 'لم تتجاوز البيانات القابلة للمقارنة أيًا من عتبات التنبيه التشغيلية المضبوطة. هذا لا يضمن خلو العملية من المشكلات.',
    priority: { critical: 'حرج', high: 'مرتفع', medium: 'متوسط', info: 'معلومة' },
    caveatNoCause: 'هذا نمط وصفي ولا يثبت علاقة سببية.',
    sourceAnalysis: 'تحليل العملية', sourceConformance: 'تقرير الالتزام', sourceDrift: 'تقرير تغير المسارات',
    insufficientConformance: 'تقرير الالتزام المقدم غير قابل للمقارنة؛ لن نستخلص حكمًا بشأن الالتزام.',
    insufficientDrift: 'تقرير تغير المسارات المقدم غير قابل للمقارنة؛ لن نستخلص حكمًا بشأن تغير المسارات.',
    evidenceQuality: 'جودة البيانات',
    sampleCaveat: 'تُحجب الأنماط المعتمدة على العتبات إذا كان حجم العينة أقل من الحد الأدنى المحدد.',
    limitations: [
      'هذه ملخصات حتمية قائمة على عتبات، ولا تغني عن مراجعة خبير المجال.',
      'النمط أو فرق الأداء لا يثبت بمفرده سببًا جذريًا أو أثرًا سببيًا.',
      'حكم الالتزام محدود بالنموذج المرجعي المقدم وطريقة الفحص المستخدمة في التقرير.',
      'يتطلب تفسير العملية التجارية ربطًا موثوقًا للحالات، ومعنى واضحًا للأحداث، وتوقيتات صحيحة من المصدر.'
    ]
  }
};

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function sha(value) { return createHash('sha256').update(stableJson(value)).digest('hex'); }
function nonNegativeInteger(value) { return Number.isSafeInteger(value) && value >= 0; }
function pct(value) { return Number.isFinite(value) ? Number((value * 100).toFixed(1)) : null; }
function ratioText(value) { return Number.isFinite(value) ? Number(value.toFixed(1)).toString() : 'unknown'; }
function prettyDuration(ms, locale) {
  if (!Number.isFinite(ms) || ms < 0) return 'unavailable';
  let value;
  let singular;
  let plural;
  if (ms < 60_000) {
    value = Math.round(ms / 1000);
    singular = ['second', 'segundo', 'ثانية واحدة'];
    plural = ['seconds', 'segundos', 'ثوانٍ'];
    if (locale === 'ar') {
      if (value === 2) return 'ثانيتان';
      if (value >= 3 && value <= 10) return `${value} ثوانٍ`;
      return `${value} ثانية`;
    }
  } else if (ms < 3_600_000) {
    value = Number((ms / 60_000).toFixed(1));
    singular = ['minute', 'minuto', 'دقيقة واحدة'];
    plural = ['minutes', 'minutos', 'دقائق'];
    if (locale === 'ar') {
      if (value === 1) return 'دقيقة واحدة';
      if (value === 2) return 'دقيقتان';
      if (value >= 3 && value <= 10 && Number.isInteger(value)) return `${value} دقائق`;
      return `${value} دقيقة`;
    }
  } else if (ms < 172_800_000) {
    value = Number((ms / 3_600_000).toFixed(1));
    singular = ['hour', 'hora', 'ساعة واحدة'];
    plural = ['hours', 'horas', 'ساعات'];
    if (locale === 'ar') {
      if (value === 1) return 'ساعة واحدة';
      if (value === 2) return 'ساعتان';
      if (value >= 3 && value <= 10 && Number.isInteger(value)) return `${value} ساعات`;
      return `${value} ساعة`;
    }
  } else {
    value = Number((ms / 86_400_000).toFixed(1));
    singular = ['day', 'día', 'يوم واحد'];
    plural = ['days', 'días', 'أيام'];
    if (locale === 'ar') {
      if (value === 1) return 'يوم واحد';
      if (value === 2) return 'يومان';
      if (value >= 3 && value <= 10 && Number.isInteger(value)) return `${value} أيام`;
      return `${value} يوم`;
    }
  }
  const index = locale === 'en' ? 0 : 1;
  return `${value} ${value === 1 ? singular[index] : plural[index]}`;
}

function addInsight(state, item) {
  const identity = `${item.type}|${stableJson(item.evidence.map(({ source, path, value }) => ({ source, path, value })))}`;
  item.id = `pi-${createHash('sha256').update(identity).digest('hex').slice(0, 16)}`;
  state.insights.push(item);
}
function evidence(source, path, value) { return { source, path, value }; }
function validAnalysis(value) {
  if (!isRecord(value) || value.schema !== PROCESS_ANALYSIS_SCHEMA) throw new TypeError(`analysis must use schema ${PROCESS_ANALYSIS_SCHEMA}.`);
  if (typeof value.comparable !== 'boolean') throw new TypeError('analysis.comparable must be explicitly boolean.');
  if (value.comparable && (value.status !== 'complete' || value.dataQuality?.complete !== true || value.dataQuality?.status !== 'complete')) {
    throw new TypeError('analysis comparability contradicts its status or dataQuality fields.');
  }
  if (!isRecord(value.summary) || !nonNegativeInteger(value.summary.totalCases) || !nonNegativeInteger(value.summary.totalEvents) || !nonNegativeInteger(value.summary.variantCount)) {
    throw new TypeError('analysis.summary must contain non-negative integer totalCases, totalEvents and variantCount.');
  }
  if (value.comparable) {
    if (!Array.isArray(value.variants) || value.variants.length !== value.summary.variantCount) {
      throw new TypeError('A comparable analysis must contain variants matching summary.variantCount.');
    }
    let cases = 0;
    const ids = new Set();
    for (const [index, variant] of value.variants.entries()) {
      if (!isRecord(variant) || typeof variant.variantId !== 'string' || !variant.variantId.trim()
        || !Array.isArray(variant.activities) || !variant.activities.every((activity) => typeof activity === 'string' && activity.trim())
        || !nonNegativeInteger(variant.frequency)) {
        throw new TypeError(`Comparable analysis variant ${index} is malformed.`);
      }
      if (ids.has(variant.variantId)) throw new TypeError(`Comparable analysis contains duplicate variantId ${variant.variantId}.`);
      ids.add(variant.variantId);
      cases += variant.frequency;
      if (!Number.isSafeInteger(cases)) throw new TypeError('Comparable analysis variant frequencies exceed the safe integer range.');
    }
    if (cases !== value.summary.totalCases) throw new TypeError('Comparable analysis variant frequencies do not match summary.totalCases.');
  }
}
function validOptionalArtifact(value, expectedSchema, label) {
  if (value === null || value === undefined) return;
  if (!isRecord(value) || value.schema !== expectedSchema || typeof value.comparable !== 'boolean') {
    throw new TypeError(`${label} must use schema ${expectedSchema} and an explicit comparable flag.`);
  }
  if (value.comparable && value.status === 'NON_COMPARABLE') throw new TypeError(`${label}.comparable contradicts its NON_COMPARABLE status.`);
  if (!value.comparable && value.status !== 'NON_COMPARABLE') throw new TypeError(`${label} is marked non-comparable but its status is not NON_COMPARABLE.`);
  if (value.comparable && expectedSchema === PROCESS_CONFORMANCE_SCHEMA) {
    const summary = value.summary;
    const integerFields = ['caseCount', 'conformingCaseCount', 'deviatingCaseCount', 'deviationCount', 'allowlistedDeviationCount', 'unallowlistedDeviationCount'];
    if (!isRecord(summary) || integerFields.some((field) => !nonNegativeInteger(summary[field]))) {
      throw new TypeError('Comparable conformance summary contains missing or invalid counts.');
    }
    if (summary.conformingCaseCount + summary.deviatingCaseCount !== summary.caseCount
      || summary.allowlistedDeviationCount + summary.unallowlistedDeviationCount !== summary.deviationCount) {
      throw new TypeError('Conformance summary counts are internally inconsistent.');
    }
    for (const field of ['conformanceRate', 'policyConformanceRate']) {
      const rate = summary[field];
      if (summary.caseCount === 0 ? rate !== null : (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1)) {
        throw new TypeError(`Conformance ${field} is invalid for the reported case count.`);
      }
    }
  }
  if (value.comparable && expectedSchema === PROCESS_VARIANT_DRIFT_SCHEMA) {
    const summary = value.summary;
    if (!isRecord(summary) || !nonNegativeInteger(summary.entryCount)
      || !nonNegativeInteger(summary.newVariants) || !nonNegativeInteger(summary.absentVariants)
      || !nonNegativeInteger(summary.frequencyChanged) || !nonNegativeInteger(summary.shareShifted)
      || !Array.isArray(value.entries) || value.entries.length !== summary.entryCount) {
      throw new TypeError('Comparable drift report has missing or inconsistent summary entries.');
    }
  }
}
function severityOrder(value) { return ({ critical: 0, high: 1, medium: 2, info: 3 })[value] ?? 4; }

/**
 * Build deterministic, evidence-linked, non-expert explanations from already
 * computed WITNESS process artifacts. The function does not infer causality,
 * use an LLM, read raw business records, or override source comparability.
 */
export function buildProcessInsights({ analysis, conformance = null, drift = null, locale = 'en', minimumCases = DEFAULT_INSIGHT_MINIMUM_CASES } = {}) {
  validAnalysis(analysis);
  validOptionalArtifact(conformance, PROCESS_CONFORMANCE_SCHEMA, 'conformance');
  validOptionalArtifact(drift, PROCESS_VARIANT_DRIFT_SCHEMA, 'drift');
  if (!Object.hasOwn(COPY, locale)) throw new TypeError('locale must be one of: en, es, ar.');
  if (!Number.isSafeInteger(minimumCases) || minimumCases < 1 || minimumCases > 100_000) {
    throw new TypeError('minimumCases must be an integer from 1 through 100000.');
  }
  const c = COPY[locale];
  const state = { insights: [] };
  const summary = analysis.summary;
  const dataQuality = analysis.dataQuality ?? {};
  const sources = {
    analysis: { schema: analysis.schema, runId: analysis.runId ?? null, fingerprint: sha(analysis) },
    ...(conformance ? { conformance: { schema: conformance.schema, comparable: conformance.comparable, fingerprint: sha(conformance) } } : {}),
    ...(drift ? { drift: { schema: drift.schema, comparable: drift.comparable, fingerprint: sha(drift) } } : {})
  };
  const evidenceStatus = !analysis.comparable ? 'NON_COMPARABLE'
    : ((conformance && !conformance.comparable) || (drift && !drift.comparable) ? 'PARTIALLY_NON_COMPARABLE' : 'COMPARABLE');

  if (!analysis.comparable) {
    const codes = Array.isArray(dataQuality.issueCodes) ? dataQuality.issueCodes.slice(0, 5) : [];
    addInsight(state, {
      type: 'DATA_QUALITY_BLOCKER', severity: 'critical', priority: 0, confidence: 'high',
      title: c.incompleteTitle,
      explanation: c.incompleteBody(Number.isSafeInteger(dataQuality.issueCount) ? dataQuality.issueCount : 'unknown', codes.join(', ')),
      recommendedAction: c.incompleteAction,
      evidence: [
        evidence('analysis', '$.comparable', false),
        evidence('analysis', '$.dataQuality.issueCount', dataQuality.issueCount ?? null),
        evidence('analysis', '$.dataQuality.issueCodes', codes)
      ],
      caveats: ['No operational insight is derived from an incomplete or ambiguous event log.']
    });
  } else {
    if (summary.totalCases < minimumCases) {
      addInsight(state, {
        type: 'SMALL_SAMPLE', severity: 'info', priority: 80, confidence: 'high',
        title: c.noTitle,
        explanation: c.smallSample(summary.totalCases, minimumCases),
        recommendedAction: c.smallSampleAction,
        evidence: [evidence('analysis', '$.summary.totalCases', summary.totalCases), evidence('insight-config', '$.minimumCases', minimumCases)],
        caveats: [c.sampleCaveat]
      });
    } else {
      const repeated = summary.casesWithRepeatedActivities;
      if (nonNegativeInteger(repeated) && repeated > 0 && (repeated / summary.totalCases) >= 0.2) {
        const share = pct(repeated / summary.totalCases);
        addInsight(state, {
          type: 'REPEATED_ACTIVITY_PATTERN', severity: share >= 40 ? 'high' : 'medium', priority: share >= 40 ? 20 : 35, confidence: 'moderate',
          title: c.reworkTitle,
          explanation: c.reworkBody(repeated, summary.totalCases, share),
          recommendedAction: c.reworkAction,
          evidence: [evidence('analysis', '$.summary.casesWithRepeatedActivities', repeated), evidence('analysis', '$.summary.totalCases', summary.totalCases), evidence('analysis', '$.summary.repeatedActivityOccurrences', summary.repeatedActivityOccurrences ?? null)],
          caveats: ['Repeated activities can be legitimate; review process semantics before labeling them rework.']
        });
      }

      const cycle = analysis.performance?.cycleTime;
      if (isRecord(cycle) && Number.isSafeInteger(cycle.sampleCount) && cycle.sampleCount >= minimumCases && Number.isFinite(cycle.p50Ms) && cycle.p50Ms > 0 && Number.isFinite(cycle.p95Ms) && cycle.p95Ms / cycle.p50Ms >= 2) {
        const ratio = cycle.p95Ms / cycle.p50Ms;
        addInsight(state, {
          type: 'LONG_TAIL_CYCLE_TIME', severity: ratio >= 4 ? 'high' : 'medium', priority: ratio >= 4 ? 15 : 30, confidence: 'moderate',
          title: c.longTailTitle,
          explanation: c.longTailBody(prettyDuration(cycle.p95Ms, locale), prettyDuration(cycle.p50Ms, locale), ratioText(ratio)),
          recommendedAction: c.longTailAction,
          evidence: [evidence('analysis', '$.performance.cycleTime.sampleCount', cycle.sampleCount), evidence('analysis', '$.performance.cycleTime.p50Ms', cycle.p50Ms), evidence('analysis', '$.performance.cycleTime.p95Ms', cycle.p95Ms)],
          caveats: [c.caveatNoCause]
        });
      }

      const variants = Array.isArray(analysis.variants) ? analysis.variants : [];
      const topVariant = [...variants].sort((a, b) => (b.frequency - a.frequency) || String(a.variantId).localeCompare(String(b.variantId)))[0];
      if (topVariant && variants.length > 1 && nonNegativeInteger(topVariant.frequency) && topVariant.frequency / summary.totalCases >= 0.6) {
        const share = pct(topVariant.frequency / summary.totalCases);
        addInsight(state, {
          type: 'DOMINANT_PROCESS_VARIANT', severity: 'info', priority: 70, confidence: 'high',
          title: c.dominantTitle,
          explanation: c.dominantBody(share, summary.totalCases, Array.isArray(topVariant.activities) ? topVariant.activities.length : 'unknown'),
          recommendedAction: c.dominantAction,
          evidence: [evidence('analysis', '$.variants', { variantId: topVariant.variantId, frequency: topVariant.frequency, activityCount: Array.isArray(topVariant.activities) ? topVariant.activities.length : null }), evidence('analysis', '$.summary.totalCases', summary.totalCases)],
          caveats: ['A dominant path is not a defect by itself.']
        });
      }

      const transitions = Array.isArray(analysis.processModel?.transitions) ? analysis.processModel.transitions : [];
      const waitingCandidate = transitions.filter((item) => isRecord(item) && isRecord(item.waitingTime)
        && Number.isSafeInteger(item.waitingTime.sampleCount) && item.waitingTime.sampleCount >= minimumCases
        && Number.isFinite(item.waitingTime.p50Ms) && item.waitingTime.p50Ms > 0
        && Number.isFinite(item.waitingTime.p95Ms) && item.waitingTime.p95Ms / item.waitingTime.p50Ms >= 2)
        .sort((a, b) => (b.waitingTime.p95Ms / b.waitingTime.p50Ms) - (a.waitingTime.p95Ms / a.waitingTime.p50Ms)
          || (b.waitingTime.p95Ms - a.waitingTime.p95Ms)
          || String(a.from).localeCompare(String(b.from)) || String(a.to).localeCompare(String(b.to)))[0];
      if (waitingCandidate) {
        const ratio = waitingCandidate.waitingTime.p95Ms / waitingCandidate.waitingTime.p50Ms;
        addInsight(state, {
          type: 'LONG_TAIL_TRANSITION_WAIT', severity: ratio >= 4 ? 'high' : 'medium', priority: ratio >= 4 ? 18 : 32, confidence: 'moderate',
          title: c.waitTitle,
          explanation: c.waitBody(waitingCandidate.from, waitingCandidate.to, prettyDuration(waitingCandidate.waitingTime.p95Ms, locale), prettyDuration(waitingCandidate.waitingTime.p50Ms, locale), ratioText(ratio), waitingCandidate.waitingTime.sampleCount),
          recommendedAction: c.waitAction,
          evidence: [evidence('analysis', '$.processModel.transitions', { from: waitingCandidate.from, to: waitingCandidate.to, frequency: waitingCandidate.frequency, caseCount: waitingCandidate.caseCount }), evidence('analysis', '$.processModel.transitions[].waitingTime.sampleCount', waitingCandidate.waitingTime.sampleCount), evidence('analysis', '$.processModel.transitions[].waitingTime.p50Ms', waitingCandidate.waitingTime.p50Ms), evidence('analysis', '$.processModel.transitions[].waitingTime.p95Ms', waitingCandidate.waitingTime.p95Ms)],
          caveats: [c.caveatNoCause, 'Calendar time may differ from staffed or business-hours waiting time.']
        });
      }
    }
  }

  if (conformance) {
    if (!conformance.comparable) {
      addInsight(state, { type: 'CONFORMANCE_NON_COMPARABLE', severity: 'high', priority: 10, confidence: 'high', title: c.conformanceTitle, explanation: c.insufficientConformance, recommendedAction: 'Resolve conformance input-quality or ordering issues before interpreting deviations.', evidence: [evidence('conformance', '$.comparable', false), evidence('conformance', '$.reasons', Array.isArray(conformance.reasons) ? conformance.reasons.slice(0, 5) : [])], caveats: ['No conformance conclusion is drawn from this report.'] });
    } else if (isRecord(conformance.summary)) {
      const s = conformance.summary;
      const total = s.caseCount;
      const deviating = s.deviatingCaseCount;
      const unallowed = s.unallowlistedDeviationCount;
      const allowed = s.allowlistedDeviationCount;
      const rawRate = pct(s.conformanceRate);
      const policyRate = pct(s.policyConformanceRate);
      if (Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(deviating) && deviating > 0) {
        const onlyAllowed = Number.isSafeInteger(unallowed) && unallowed === 0 && Number.isSafeInteger(allowed) && allowed > 0;
        addInsight(state, {
          type: onlyAllowed ? 'ALLOWLISTED_CONFORMANCE_DEVIATIONS' : 'PROCESS_CONFORMANCE_DEVIATIONS',
          severity: unallowed > 0 ? 'high' : 'medium', priority: unallowed > 0 ? 5 : 25, confidence: 'high',
          title: onlyAllowed ? c.conformanceOnlyAllowedTitle : c.conformanceTitle,
          explanation: onlyAllowed ? c.conformanceOnlyAllowedBody(allowed, rawRate, policyRate) : c.conformanceBody(deviating, total, rawRate, policyRate, allowed ?? 0, unallowed ?? deviating),
          recommendedAction: onlyAllowed ? c.conformanceOnlyAllowedAction : c.conformanceAction,
          evidence: [evidence('conformance', '$.summary.caseCount', total), evidence('conformance', '$.summary.deviatingCaseCount', deviating), evidence('conformance', '$.summary.conformanceRate', s.conformanceRate), evidence('conformance', '$.summary.policyConformanceRate', s.policyConformanceRate), evidence('conformance', '$.summary.allowlistedDeviationCount', allowed ?? null), evidence('conformance', '$.summary.unallowlistedDeviationCount', unallowed ?? null), evidence('conformance', '$.summary.deviationCounts', Array.isArray(s.deviationCounts) ? s.deviationCounts.slice(0, 5) : [])],
          caveats: ['Conformance means conforming to the supplied reference model and checker method, not to every business rule.', ...(onlyAllowed ? ['Allowlisting changes policy status, not the original conformance classification.'] : [c.caveatNoCause])]
        });
      }

      const perf = conformance.performanceImpact;
      const conforming = perf?.conforming;
      const deviatingGroup = perf?.deviating;
      const c50 = conforming?.medianCycleTimeMs;
      const d50 = deviatingGroup?.medianCycleTimeMs;
      const cn = conforming?.caseCount;
      const dn = deviatingGroup?.caseCount;
      if ([c50, d50].every((value) => Number.isFinite(value) && value > 0)
        && [cn, dn].every((value) => Number.isSafeInteger(value) && value >= minimumCases)) {
        const difference = ((d50 - c50) / c50) * 100;
        if (Math.abs(difference) >= 50) {
          addInsight(state, {
            type: 'CONFORMANCE_COHORT_PERFORMANCE_DIFFERENCE', severity: 'medium', priority: 40, confidence: 'moderate',
            title: c.perfGapTitle,
            explanation: c.perfGapBody(prettyDuration(c50, locale), prettyDuration(d50, locale), Number(difference.toFixed(1)), cn, dn),
            recommendedAction: c.perfGapAction,
            evidence: [evidence('conformance', '$.performanceImpact.conforming.caseCount', cn), evidence('conformance', '$.performanceImpact.deviating.caseCount', dn), evidence('conformance', '$.performanceImpact.conforming.medianCycleTimeMs', c50), evidence('conformance', '$.performanceImpact.deviating.medianCycleTimeMs', d50)],
            caveats: [c.caveatNoCause]
          });
        }
      }
    }
  }

  if (drift) {
    if (!drift.comparable) {
      addInsight(state, { type: 'DRIFT_NON_COMPARABLE', severity: 'medium', priority: 45, confidence: 'high', title: c.driftTitle, explanation: c.insufficientDrift, recommendedAction: 'Resolve data quality, schema, or comparability problems in both analyses before interpreting path drift.', evidence: [evidence('drift', '$.comparable', false), evidence('drift', '$.reasons', Array.isArray(drift.reasons) ? drift.reasons.slice(0, 5) : [])], caveats: ['No path-drift conclusion is drawn from this report.'] });
    } else if (isRecord(drift.summary) && Number.isSafeInteger(drift.summary.entryCount) && drift.summary.entryCount > 0) {
      const s = drift.summary;
      addInsight(state, {
        type: 'PROCESS_VARIANT_DRIFT', severity: (s.newVariants > 0 || s.absentVariants > 0) ? 'high' : 'medium', priority: (s.newVariants > 0 || s.absentVariants > 0) ? 12 : 38, confidence: 'high',
        title: c.driftTitle,
        explanation: c.driftBody(s.newVariants ?? 0, s.absentVariants ?? 0, s.shareShifted ?? 0, s.frequencyChanged ?? 0),
        recommendedAction: c.driftAction,
        evidence: [evidence('drift', '$.previousRunId', drift.previousRunId ?? null), evidence('drift', '$.currentRunId', drift.currentRunId ?? null), evidence('drift', '$.summary', { entryCount: s.entryCount, newVariants: s.newVariants ?? 0, absentVariants: s.absentVariants ?? 0, shareShifted: s.shareShifted ?? 0, frequencyChanged: s.frequencyChanged ?? 0 }), evidence('drift', '$.entries', Array.isArray(drift.entries) ? drift.entries.slice(0, 10).map(({ variantId, driftTypes, previousFrequency, currentFrequency, proportionDelta }) => ({ variantId, driftTypes, previousFrequency, currentFrequency, proportionDelta })) : [])],
        caveats: ['Drift indicates a change in observed frequency or path presence; change is not automatically a regression.']
      });
    }
  }

  state.insights.sort((a, b) => severityOrder(a.severity) - severityOrder(b.severity) || a.priority - b.priority || a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
  const operationalInsights = state.insights.filter((item) => !['SMALL_SAMPLE'].includes(item.type) && !item.type.endsWith('_NON_COMPARABLE') && item.type !== 'DATA_QUALITY_BLOCKER');
  const summaryLine = !analysis.comparable
    ? c.incompleteBody(dataQuality.issueCount ?? 'unknown', Array.isArray(dataQuality.issueCodes) ? dataQuality.issueCodes.slice(0, 5).join(', ') : '')
    : c.overview(summary.totalCases, summary.totalEvents, summary.variantCount);
  const smallSample = analysis.comparable && summary.totalCases < minimumCases;
  if (analysis.comparable && state.insights.length === 0) {
    addInsight(state, { type: 'NO_THRESHOLD_TRIGGERED', severity: 'info', priority: 90, confidence: 'high', title: c.noTitle, explanation: c.noAlerts, recommendedAction: 'Keep monitoring comparable runs and review business-specific thresholds with the process owner.', evidence: [evidence('analysis', '$.summary', { totalCases: summary.totalCases, totalEvents: summary.totalEvents, variantCount: summary.variantCount }), evidence('insight-config', '$.minimumCases', minimumCases)], caveats: [c.sampleCaveat] });
  }

  return {
    schema: PROCESS_INSIGHTS_SCHEMA,
    status: !analysis.comparable ? 'NON_COMPARABLE' : evidenceStatus !== 'COMPARABLE' ? 'PARTIALLY_NON_COMPARABLE' : 'COMPARABLE',
    comparable: analysis.comparable && evidenceStatus === 'COMPARABLE',
    locale,
    executiveSummary: summaryLine,
    decision: {
      operationalRecommendationsAllowed: analysis.comparable,
      sourceEvidenceStatus: evidenceStatus,
      minimumCases,
      sampleIsBelowMinimum: smallSample,
      sourceReports: Object.keys(sources)
    },
    sourceFingerprints: Object.fromEntries(Object.entries(sources).map(([name, item]) => [name, item.fingerprint])),
    sources,
    insightCount: state.insights.length,
    operationalInsightCount: operationalInsights.length,
    insights: state.insights,
    limitations: c.limitations
  };
}
