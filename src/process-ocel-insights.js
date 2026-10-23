export const PROCESS_OCEL_INSIGHTS_SCHEMA = 'witness-process-ocel-insights.v1';
export const DEFAULT_MAX_OBJECT_TYPES = 500;
export const DEFAULT_MAX_LIFECYCLE_VARIANTS = 20;
export const DEFAULT_MAX_INTERACTION_PAIRS = 500;
export const DEFAULT_MAX_OBJECT_PAIR_COMPARISONS = 2_000_000;
export const HARD_MAX_OBJECT_PAIR_COMPARISONS = 5_000_000;

const MESSAGES = {
  en: {
    title: 'Object-centric process overview',
    unavailableTitle: 'Object-centric insights are withheld',
    unavailableBody: 'The OCEL source is incomplete or failed structural validation. Relationships and lifecycle order cannot be treated as comparable evidence.',
    noInteractions: 'No cross-object event relationships were observed in this dataset. This does not prove that the underlying business process has no cross-object interactions.',
    unlinkedObjectsTitle: 'Some objects have no linked events',
    unlinkedObjectsBody: (count, total, type) => `${count} of ${total} ${type} objects have no linked events in this extraction. This may reflect extraction scope, source filtering or genuinely inactive objects; the cause is not established.`,
    unlinkedObjectsAction: 'Check the extraction window, object filters and event-to-object relationship mapping before interpreting these objects as inactive.',
    lifecycleVariationTitle: 'Object lifecycles follow multiple observed paths',
    lifecycleVariationBody: (type, variants, objects) => `${type} objects show ${variants} distinct observed activity sequences across ${objects} objects with unambiguous event order. These are observed variants, not automatically defects.`,
    lifecycleVariationAction: 'Compare frequent and rare sequences against the intended lifecycle and business outcomes before classifying any path as undesirable.',
    crossObjectTitle: 'Events connect multiple object types',
    crossObjectBody: (pairs, events) => `${pairs} cross-object type pair(s) occur across ${events} event(s). This indicates observed relationships between object types; it does not establish causal influence or a process handoff by itself.`,
    crossObjectAction: 'Inspect the event meanings and relationship qualifiers to determine whether these links represent a business handoff, shared event or technical association.',
    longSpanTitle: 'Observed object spans vary substantially',
    longSpanBody: (type, median, p95, ratio, count) => `For ${type} objects with at least two uniquely ordered events, the median observed span is ${median} and the 95th percentile is ${p95} (${ratio}× the median; ${count} objects). This span can be truncated by the extraction window and is not automatically end-to-end cycle time.`,
    longSpanAction: 'Validate lifecycle start/end coverage, event-time semantics, business calendars and object scope before using the span as a service-level measure.',
    limitations: [
      'OCEL object relationships are preserved; no single case notion is guessed or applied.',
      'Objects with equal timestamps for multiple linked events have ambiguous within-object event order and are excluded from sequence-variant and observed-span calculations.',
      'Observed spans are not proof of complete business lifecycle or service-level cycle time.',
      'Cross-object co-occurrence is descriptive and does not establish causation.',
      'Input completeness is only assessed against the supplied OCEL artifact; it does not prove the source-system extraction is complete or authentic.'
    ]
  },
  es: {
    title: 'Resumen de procesos centrado en objetos',
    unavailableTitle: 'Se omiten los análisis centrados en objetos',
    unavailableBody: 'La fuente OCEL está incompleta o no superó la validación estructural. Las relaciones y el orden del ciclo de vida no se consideran evidencia comparable.',
    noInteractions: 'No se observaron relaciones entre tipos de objeto en este conjunto de datos. Esto no demuestra que el proceso subyacente carezca de interacciones entre objetos.',
    unlinkedObjectsTitle: 'Hay objetos sin eventos vinculados',
    unlinkedObjectsBody: (count, total, type) => `${count} de ${total} objetos de tipo ${type} no tienen eventos vinculados en esta extracción. La causa no está demostrada.`,
    unlinkedObjectsAction: 'Revise la ventana de extracción, los filtros y el mapeo de relaciones antes de considerar inactivos esos objetos.',
    lifecycleVariationTitle: 'Los ciclos de vida observados siguen varias rutas',
    lifecycleVariationBody: (type, variants, objects) => `Los objetos ${type} muestran ${variants} secuencias de actividad distintas entre ${objects} objetos con orden de eventos no ambiguo. Una variante no es automáticamente un defecto.`,
    lifecycleVariationAction: 'Compare las secuencias con el ciclo de vida esperado y los resultados antes de clasificar una ruta como indeseable.',
    crossObjectTitle: 'Los eventos conectan varios tipos de objeto',
    crossObjectBody: (pairs, events) => `Se observaron ${pairs} pares de tipos de objeto en ${events} eventos. Esto describe relaciones observadas, pero no demuestra causalidad ni traspaso de proceso.`,
    crossObjectAction: 'Revise el significado de los eventos y los calificadores de relación para interpretar estos vínculos.',
    longSpanTitle: 'La duración observada de los objetos varía',
    longSpanBody: (type, median, p95, ratio, count) => `Para objetos ${type} con al menos dos eventos ordenados de forma inequívoca, la mediana del intervalo observado es ${median} y el percentil 95 es ${p95} (${ratio}×; ${count} objetos). El intervalo puede estar truncado por la extracción y no equivale automáticamente al tiempo de ciclo completo.`,
    longSpanAction: 'Valide la cobertura del ciclo de vida, el significado temporal, los calendarios y el ámbito del objeto antes de usar este intervalo como SLA.',
    limitations: [
      'Se preservan las relaciones OCEL; no se adivina una única noción de caso.',
      'Los objetos con varios eventos vinculados a la misma hora tienen un orden ambiguo y se excluyen de las variantes y los intervalos observados.',
      'Los intervalos observados no prueban un ciclo de vida completo ni un tiempo de ciclo de extremo a extremo.',
      'La coocurrencia entre objetos es descriptiva y no demuestra causalidad.',
      'La integridad se evalúa frente al artefacto OCEL suministrado; no autentica ni demuestra la integridad de la extracción original.'
    ]
  },
  ar: {
    title: 'ملخص العمليات المرتبطة بالكائنات',
    unavailableTitle: 'تم حجب التحليلات المرتبطة بالكائنات',
    unavailableBody: 'مصدر OCEL غير مكتمل أو لم يجتز التحقق البنيوي؛ لذلك لا يمكن اعتبار العلاقات وترتيب دورة الحياة أدلة قابلة للمقارنة.',
    noInteractions: 'لم تُرصد علاقات أحداث تربط أنواعًا مختلفة من الكائنات في هذه البيانات. هذا لا يثبت أن العملية الأصلية تخلو من التفاعلات بين الكائنات.',
    unlinkedObjectsTitle: 'توجد كائنات بلا أحداث مرتبطة',
    unlinkedObjectsBody: (count, total, type) => `${count} من أصل ${total} كائنًا من النوع ${type} لا ترتبط بها أحداث في الاستخراج الحالي. لا يثبت ذلك أنها غير نشطة؛ فقد يكون السبب نطاق الاستخراج أو الفلاتر أو نقص العلاقات.`,
    unlinkedObjectsAction: 'راجع نافذة الاستخراج والفلاتر وربط الأحداث بالكائنات قبل تفسير هذه الكائنات على أنها غير نشطة.',
    lifecycleVariationTitle: 'لدورة حياة الكائنات عدة مسارات مرصودة',
    lifecycleVariationBody: (type, variants, objects) => `تُظهر كائنات ${type} عدد ${variants} من تسلسلات الأنشطة المختلفة عبر ${objects} كائنًا كان ترتيب أحداثها غير ملتبس. اختلاف المسار ليس عيبًا تلقائيًا.`,
    lifecycleVariationAction: 'قارن المسارات المتكررة والنادرة بدورة الحياة المطلوبة ونتائج الأعمال قبل تصنيف أي مسار على أنه غير مرغوب.',
    crossObjectTitle: 'أحداث تربط أنواعًا متعددة من الكائنات',
    crossObjectBody: (pairs, events) => `رُصدت ${pairs} علاقة بين أزواج من أنواع الكائنات عبر ${events} حدثًا. هذا يصف علاقات مرصودة، لكنه لا يثبت السببية أو انتقال المسؤولية بين مراحل العملية.`,
    crossObjectAction: 'افحص معنى الأحداث ومحددات العلاقة لتحديد ما إذا كانت الروابط تمثل انتقالًا تجاريًا أو حدثًا مشتركًا أو ارتباطًا تقنيًا.',
    longSpanTitle: 'تفاوت في المدى الزمني المرصود للكائنات',
    longSpanBody: (type, median, p95, ratio, count) => `للكائنات من النوع ${type} التي لديها حدثان على الأقل بترتيب غير ملتبس، يبلغ وسيط المدى الزمني المرصود ${median} والمئين 95 ${p95} (${ratio} ضعفًا؛ ${count} كائنًا). قد يكون هذا المدى مبتورًا بسبب نافذة الاستخراج، ولا يمثل تلقائيًا زمن دورة تجارية كاملة.`,
    longSpanAction: 'تحقق من تغطية بداية ونهاية دورة الحياة، ومعنى التوقيتات وتقويم العمل ونطاق الكائن قبل استخدام هذا المدى كمؤشر خدمة.',
    limitations: [
      'تحافظ النتيجة على علاقات OCEL ولا تفترض معرّف حالة واحدًا للعملية كلها.',
      'الكائنات التي لديها أحداث متعددة مرتبطة بالتوقيت نفسه يكون ترتيب أحداثها ملتبسًا، وتُستبعد من حساب اختلاف المسارات والمدد المرصودة.',
      'المدد المرصودة لا تثبت اكتمال دورة الحياة أو زمن دورة الخدمة من البداية للنهاية.',
      'اجتماع الكائنات في حدث واحد وصفٌ للعلاقة وليس إثباتًا للسببية.',
      'فحص الاكتمال يتعلق بملف OCEL المقدم فقط؛ ولا يثبت أصالة المصدر الأصلي أو اكتمال استخراجه.'
    ]
  }
};

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validatePositiveInteger(name, value, maximum) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`${name} must be an integer between 1 and ${maximum}.`);
}
function compareText(left, right) { return left < right ? -1 : left > right ? 1 : 0; }
function quantile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}
function formatDuration(milliseconds) {
  if (milliseconds < 60_000) return `${Number((milliseconds / 1000).toFixed(1))} s`;
  if (milliseconds < 3_600_000) return `${Number((milliseconds / 60_000).toFixed(1))} min`;
  if (milliseconds < 86_400_000) return `${Number((milliseconds / 3_600_000).toFixed(1))} h`;
  return `${Number((milliseconds / 86_400_000).toFixed(1))} d`;
}
function byCountThenName(left, right) { return right.count - left.count || compareText(left.eventType, right.eventType); }
function variantLabel(activities) { return activities.map((activity) => `${activity.length}:${activity}`).join('|'); }
function pairLabel(typeA, typeB) { return [typeA, typeB].sort(compareText).join(' ↔ '); }

/**
 * Build conservative object-centric insights directly from a validated OCEL 2.0 analysis.
 * This function never projects all events to a guessed case notion and never claims causality.
 */
export function buildObjectCentricProcessInsights(ocelArtifact, {
  locale = 'en',
  maxObjectTypes = DEFAULT_MAX_OBJECT_TYPES,
  maxLifecycleVariants = DEFAULT_MAX_LIFECYCLE_VARIANTS,
  maxInteractionPairs = DEFAULT_MAX_INTERACTION_PAIRS,
  maxObjectPairComparisons = DEFAULT_MAX_OBJECT_PAIR_COMPARISONS,
  minimumObjectsForPattern = 3
} = {}) {
  if (!isRecord(ocelArtifact) || ocelArtifact.schema !== 'witness-process-ocel2-analysis.v1' || !isRecord(ocelArtifact.objectCentricLog)) {
    throw new TypeError('ocelArtifact must be a witness-process-ocel2-analysis.v1 artifact with objectCentricLog.');
  }
  if (!Object.hasOwn(MESSAGES, locale)) throw new TypeError('locale must be one of: en, es, ar.');
  validatePositiveInteger('maxObjectTypes', maxObjectTypes, DEFAULT_MAX_OBJECT_TYPES);
  validatePositiveInteger('maxLifecycleVariants', maxLifecycleVariants, DEFAULT_MAX_LIFECYCLE_VARIANTS);
  validatePositiveInteger('maxInteractionPairs', maxInteractionPairs, DEFAULT_MAX_INTERACTION_PAIRS);
  validatePositiveInteger('maxObjectPairComparisons', maxObjectPairComparisons, HARD_MAX_OBJECT_PAIR_COMPARISONS);
  validatePositiveInteger('minimumObjectsForPattern', minimumObjectsForPattern, 1_000_000);
  const msg = MESSAGES[locale];
  const log = ocelArtifact.objectCentricLog;
  if (!Array.isArray(log.events) || !Array.isArray(log.objects)) throw new TypeError('objectCentricLog must contain events and objects arrays.');
  const sourceFingerprint = typeof ocelArtifact.provenance?.contentFingerprint === 'string' ? ocelArtifact.provenance.contentFingerprint : null;
  const objectTypes = Array.isArray(log.objectTypes) ? log.objectTypes : [];
  const eventCount = log.events.length;
  const objectCount = log.objects.length;
  const base = {
    schema: PROCESS_OCEL_INSIGHTS_SCHEMA,
    status: ocelArtifact.comparable === true ? 'ANALYZED' : 'BLOCKED_NON_COMPARABLE',
    comparable: ocelArtifact.comparable === true,
    locale,
    source: { schema: ocelArtifact.schema, format: ocelArtifact.source?.format ?? 'ocel2-json', contentFingerprint: sourceFingerprint },
    summary: {
      eventCount,
      objectCount,
      objectTypeCount: objectTypes.length,
      eventTypeCount: Array.isArray(log.eventTypes) ? log.eventTypes.length : 0,
      eventObjectRelationshipCount: ocelArtifact.summary?.eventObjectRelationshipCount ?? null,
      objectObjectRelationshipCount: ocelArtifact.summary?.objectObjectRelationshipCount ?? null,
      multiObjectEventCount: ocelArtifact.summary?.multiObjectEventCount ?? null,
      multiObjectTypeEventCount: ocelArtifact.summary?.multiObjectTypeEventCount ?? null,
      lifecycleOrderAmbiguousObjectCount: 0,
      objectsWithoutEventsCount: 0
    },
    objectTypeProfiles: [],
    crossObjectInteractions: [],
    insights: [],
    evidencePolicy: {
      rawObjectIdsEmitted: false,
      sourceEventIdsEmitted: false,
      caseCentricProjectionUsed: false,
      claimsAreCausal: false,
      sourceAuthenticityVerified: false,
      sourceExtractionCompletenessVerified: false
    },
    resourceBudget: { maxObjectTypes, maxLifecycleVariants, maxInteractionPairs, maxObjectPairComparisons, minimumObjectsForPattern, objectPairComparisons: 0 },
    limitations: msg.limitations
  };
  if (ocelArtifact.comparable !== true || ocelArtifact.status !== 'complete' || ocelArtifact.quality?.complete !== true) {
    base.insights.push({ id: 'OCEL_NOT_COMPARABLE', priority: 'high', title: msg.unavailableTitle, explanation: msg.unavailableBody, evidence: { qualityIssueCount: ocelArtifact.quality?.issueCount ?? null, issueCodes: Array.isArray(ocelArtifact.quality?.issueCodes) ? [...ocelArtifact.quality.issueCodes].sort(compareText) : [] }, nextAction: null });
    return base;
  }
  if (objectTypes.length > maxObjectTypes) throw new RangeError(`OCEL contains ${objectTypes.length} object types; configured maximum is ${maxObjectTypes}.`);

  const objectById = new Map();
  const objectsByType = new Map();
  for (const object of log.objects) {
    if (!isRecord(object) || typeof object.id !== 'string' || typeof object.type !== 'string' || objectById.has(object.id)) {
      throw new TypeError('objectCentricLog contains an invalid or duplicate object identity.');
    }
    objectById.set(object.id, object);
    const objectsForType = objectsByType.get(object.type) ?? [];
    objectsForType.push(object);
    objectsByType.set(object.type, objectsForType);
  }
  const eventsByObject = new Map(log.objects.map((object) => [object.id, []]));
  const seenEventIds = new Set();
  const interactionByPair = new Map();
  const interactionEventIds = new Set();
  let objectPairComparisons = 0;
  for (const event of log.events) {
    if (!isRecord(event) || typeof event.id !== 'string' || typeof event.type !== 'string' || !Array.isArray(event.relationships)) {
      throw new TypeError('objectCentricLog contains an invalid event or relationship list.');
    }
    if (seenEventIds.has(event.id)) throw new TypeError('objectCentricLog contains a duplicate event identity.');
    seenEventIds.add(event.id);
    const timestampMs = Date.parse(event.time);
    if (!Number.isFinite(timestampMs)) throw new TypeError('A comparable OCEL event must have a valid source timestamp.');
    const seenObjects = new Set();
    for (const relationship of event.relationships) {
      const objectId = relationship?.objectId;
      if (typeof objectId !== 'string' || !objectById.has(objectId) || seenObjects.has(objectId)) {
        throw new TypeError('OCEL event relationship is invalid or duplicated.');
      }
      seenObjects.add(objectId);
      eventsByObject.get(objectId).push({ id: event.id, type: event.type, time: event.time, timestampMs, relationships: event.relationships });
    }
    const involved = event.relationships.map((relationship) => {
      const object = objectById.get(relationship.objectId);
      return { type: object.type, id: object.id };
    }).sort((a, b) => compareText(a.type, b.type) || compareText(a.id, b.id));
    const typesInEvent = [...new Set(involved.map((item) => item.type))].sort(compareText);
    if (typesInEvent.length > 1) {
      interactionEventIds.add(event.id);
      for (let i = 0; i < typesInEvent.length; i += 1) {
        for (let j = i + 1; j < typesInEvent.length; j += 1) {
          const key = JSON.stringify([typesInEvent[i], typesInEvent[j]]);
          let pair = interactionByPair.get(key);
          if (!pair) {
            if (interactionByPair.size >= maxInteractionPairs) throw new RangeError(`OCEL contains more than ${maxInteractionPairs} cross-object type pairs.`);
            pair = { name: pairLabel(typesInEvent[i], typesInEvent[j]), typeA: typesInEvent[i], typeB: typesInEvent[j], eventCount: 0, eventTypes: new Map(), distinctObjectPairs: new Set() };
            interactionByPair.set(key, pair);
          }
          pair.eventCount += 1;
          pair.eventTypes.set(event.type, (pair.eventTypes.get(event.type) ?? 0) + 1);
          const left = involved.filter((item) => item.type === typesInEvent[i]);
          const right = involved.filter((item) => item.type === typesInEvent[j]);
          objectPairComparisons += left.length * right.length;
          if (objectPairComparisons > maxObjectPairComparisons) throw new RangeError(`OCEL exceeds ${maxObjectPairComparisons} cross-object pair comparisons.`);
          for (const a of left) for (const b of right) pair.distinctObjectPairs.add(JSON.stringify([a.type, a.id, b.type, b.id]));
        }
      }
    }
  }

  const profiles = [];
  const lifecycleVariationEvidence = [];
  const longSpanEvidence = [];
  const noEventEvidence = [];
  for (const type of [...objectTypes].sort(compareText)) {
    const objects = [...(objectsByType.get(type) ?? [])].sort((a, b) => compareText(a.id, b.id));
    const variantCounts = new Map();
    const spans = [];
    let noEvents = 0;
    let ambiguousOrder = 0;
    let sequenceEligibleCount = 0;
    let totalEventsForObjects = 0;
    for (const object of objects) {
      const events = eventsByObject.get(object.id) ?? [];
      totalEventsForObjects += events.length;
      if (events.length === 0) { noEvents += 1; continue; }
      events.sort((a, b) => a.timestampMs - b.timestampMs || compareText(a.id, b.id));
      let hasTie = false;
      for (let index = 1; index < events.length; index += 1) {
        if (events[index - 1].timestampMs === events[index].timestampMs) { hasTie = true; break; }
      }
      if (hasTie) { ambiguousOrder += 1; continue; }
      sequenceEligibleCount += 1;
      const activities = events.map((event) => event.type);
      const key = variantLabel(activities);
      const variant = variantCounts.get(key) ?? { activities, count: 0 };
      variant.count += 1;
      variantCounts.set(key, variant);
      if (events.length >= 2) spans.push(events.at(-1).timestampMs - events[0].timestampMs);
    }
    const variants = [...variantCounts.values()].sort((a, b) => b.count - a.count || compareText(variantLabel(a.activities), variantLabel(b.activities)));
    profiles.push({
      objectType: type,
      objectCount: objects.length,
      objectsWithEventsCount: objects.length - noEvents,
      objectsWithoutEventsCount: noEvents,
      linkedEventCount: totalEventsForObjects,
      lifecycleOrderAmbiguousObjectCount: ambiguousOrder,
      sequenceEligibleObjectCount: sequenceEligibleCount,
      distinctLifecycleVariantCount: variants.length,
      topLifecycleVariants: variants.slice(0, maxLifecycleVariants).map((variant) => ({ activities: variant.activities, objectCount: variant.count, share: sequenceEligibleCount ? Number((variant.count / sequenceEligibleCount).toFixed(6)) : null })),
      observedSpan: {
        objectCountWithSpan: spans.length,
        minimumMs: spans.length ? spans.reduce((minimum, value) => Math.min(minimum, value), Infinity) : null,
        medianMs: quantile(spans, 0.5),
        p95Ms: quantile(spans, 0.95),
        maximumMs: spans.length ? spans.reduce((maximum, value) => Math.max(maximum, value), -Infinity) : null,
        semantics: 'elapsed time from first to last linked source event for this object; extraction may truncate the observed span'
      }
    });
    if (noEvents > 0) noEventEvidence.push({ objectType: type, count: noEvents, total: objects.length });
    if (sequenceEligibleCount >= minimumObjectsForPattern && variants.length >= 2) lifecycleVariationEvidence.push({ objectType: type, distinctVariantCount: variants.length, eligibleObjectCount: sequenceEligibleCount, topVariants: profiles.at(-1).topLifecycleVariants.slice(0, 3) });
    if (spans.length >= minimumObjectsForPattern) {
      const median = quantile(spans, 0.5);
      const p95 = quantile(spans, 0.95);
      if (median > 0 && p95 / median >= 3) longSpanEvidence.push({ objectType: type, objectCount: spans.length, medianMs: median, p95Ms: p95, ratio: Number((p95 / median).toFixed(2)) });
    }
  }

  const interactions = [...interactionByPair.values()]
    .sort((a, b) => b.eventCount - a.eventCount || compareText(a.name, b.name));
  base.objectTypeProfiles = profiles;
  base.crossObjectInteractions = interactions.map((pair) => ({
    name: pair.name,
    typeA: pair.typeA,
    typeB: pair.typeB,
    eventCount: pair.eventCount,
    distinctObjectPairCount: pair.distinctObjectPairs.size,
    eventTypes: [...pair.eventTypes].map(([eventType, count]) => ({ eventType, count })).sort(byCountThenName)
  }));
  base.summary.lifecycleOrderAmbiguousObjectCount = profiles.reduce((sum, profile) => sum + profile.lifecycleOrderAmbiguousObjectCount, 0);
  base.summary.objectsWithoutEventsCount = profiles.reduce((sum, profile) => sum + profile.objectsWithoutEventsCount, 0);
  if (interactions.length === 0) base.insights.push({ id: 'NO_CROSS_OBJECT_INTERACTIONS_OBSERVED', priority: 'info', title: msg.title, explanation: msg.noInteractions, evidence: { eventCount, objectCount }, nextAction: null });
  for (const evidence of noEventEvidence) {
    base.insights.push({ id: `OCEL_OBJECTS_WITHOUT_EVENTS:${evidence.objectType}`, priority: 'medium', title: msg.unlinkedObjectsTitle, explanation: msg.unlinkedObjectsBody(evidence.count, evidence.total, evidence.objectType), evidence, nextAction: msg.unlinkedObjectsAction });
  }
  for (const evidence of lifecycleVariationEvidence) {
    base.insights.push({ id: `OCEL_LIFECYCLE_VARIATION:${evidence.objectType}`, priority: 'medium', title: msg.lifecycleVariationTitle, explanation: msg.lifecycleVariationBody(evidence.objectType, evidence.distinctVariantCount, evidence.eligibleObjectCount), evidence, nextAction: msg.lifecycleVariationAction });
  }
  if (interactions.length > 0) {
    const crossEventCount = interactionEventIds.size;
    base.insights.push({ id: 'OCEL_CROSS_OBJECT_INTERACTIONS', priority: 'info', title: msg.crossObjectTitle, explanation: msg.crossObjectBody(interactions.length, crossEventCount), evidence: { pairCount: interactions.length, eventCount: crossEventCount, pairs: base.crossObjectInteractions.slice(0, 10) }, nextAction: msg.crossObjectAction });
  }
  for (const evidence of longSpanEvidence) {
    base.insights.push({ id: `OCEL_LONG_OBSERVED_SPAN:${evidence.objectType}`, priority: 'medium', title: msg.longSpanTitle, explanation: msg.longSpanBody(evidence.objectType, formatDuration(evidence.medianMs), formatDuration(evidence.p95Ms), evidence.ratio, evidence.objectCount), evidence, nextAction: msg.longSpanAction });
  }
  base.insights.sort((a, b) => ({ high: 0, medium: 1, info: 2 }[a.priority] ?? 3) - ({ high: 0, medium: 1, info: 2 }[b.priority] ?? 3) || compareText(a.id, b.id));
  base.summary.distinctCrossObjectTypePairCount = interactions.length;
  base.summary.objectPairComparisons = objectPairComparisons;
  base.resourceBudget.objectPairComparisons = objectPairComparisons;
  base.summary.eventsWithCrossObjectTypeLinks = interactionEventIds.size;
  return base;
}
