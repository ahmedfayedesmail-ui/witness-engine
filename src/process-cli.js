import { constants as fsConstants } from 'node:fs';
import { access, lstat, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { analyzeProcessEventLog } from './process-mining.js';
import { buildProcessEventLogFromRun } from './process-log-from-run.js';
import { auditProcessRunEventLog } from './process-provenance-audit.js';
import { parseProcessCsv, readProcessCsvEventLog, readProcessCsvTextFile } from './process-csv-adapter.js';
import { PROCESS_CSV_MAPPING_SCHEMA, suggestProcessCsvMapping } from './process-csv-mapping.js';
import { readProcessXesEventLog, serializeProcessXes } from './process-xes-adapter.js';
import { readOcel2JsonFile } from './process-ocel2-adapter.js';
import { checkProcessConformance } from './process-conformance.js';
import { discoverProcessModel } from './process-model-discovery.js';
import { renderProcessReportHtml } from './process-report.js';
import { compareProcessVariantSimilarity } from './process-variant-similarity.js';
import {
  appendProcessBaseline,
  buildProcessBaselineTimeline,
  compareToProcessBaseline,
  createInitialProcessBaseline,
  loadProcessBaseline,
  saveProcessBaseline
} from './process-baseline.js';
import { compareProcessVariantDrift } from './process-variant-drift.js';
import { buildProcessEngineManifest } from './process-engine-contract.js';
import { buildProcessInsights } from './process-insights.js';
import { assessProcessReadiness } from './process-readiness.js';
import { buildObjectCentricProcessInsights } from './process-ocel-insights.js';
import { discoverDfgWithRust4Pm, probeRust4PmEngine } from './process-rust4pm-adapter.js';

const MAX_PROCESS_JSON_BYTES = 100 * 1024 * 1024;
const BOOLEAN_OPTIONS = new Set(['force', 'include-action-text']);
const ALLOWED_OPTIONS = {
  'auto': new Set(['input', 'output', 'summary-output', 'delimiter', 'sample-size', 'run-id', 'locale', 'force']),
  'import-csv': new Set(['input', 'output', 'case-id-column', 'activity-column', 'timestamp-column', 'event-id-column', 'sequence-column', 'delimiter', 'run-id', 'force']),
  'suggest-csv-mapping': new Set(['input', 'output', 'delimiter', 'sample-size', 'force']),
  'import-csv-auto': new Set(['input', 'mapping', 'output', 'run-id', 'force']),
  'import-xes': new Set(['input', 'output', 'case-id-key', 'activity-key', 'timestamp-key', 'event-id-key', 'sequence-key', 'run-id', 'force']),
  'export-xes': new Set(['input', 'output', 'force']),
  'import-ocel': new Set(['input', 'output', 'case-object-type', 'run-id', 'force']),
  'analyze-ocel': new Set(['input', 'output', 'case-object-type', 'run-id', 'force']),
  'insights-ocel': new Set(['input', 'output', 'locale', 'max-object-types', 'max-lifecycle-variants', 'max-interaction-pairs', 'max-object-pair-comparisons', 'minimum-objects-for-pattern', 'force']),
  conformance: new Set(['input', 'model', 'output', 'allowlist', 'max-cases', 'max-deviations', 'force']),
  'variant-similarity': new Set(['left-analysis', 'right-analysis', 'output', 'threshold', 'max-results', 'max-variants-per-side', 'max-cells', 'force']),
  analyze: new Set(['input', 'output', 'run-id', 'force']),
  'discover-model': new Set(['input', 'output', 'reference-model-output', 'min-transition-cases', 'min-transition-share', 'force']),
  report: new Set(['analysis', 'readiness', 'insights', 'model', 'drift', 'output', 'force']),
  readiness: new Set(['input', 'model', 'output', 'locale', 'min-events', 'min-cases', 'min-activities', 'min-boundary-coverage', 'force']),
  'analyze-run': new Set(['input', 'output', 'event-log-output', 'include-action-text', 'force']),
  'audit-run-log': new Set(['input', 'event-log', 'output', 'include-action-text', 'force']),
  drift: new Set(['previous-analysis', 'current-analysis', 'output', 'stable-share-threshold', 'force']),
  insights: new Set(['analysis', 'conformance', 'drift', 'locale', 'output', 'minimum-cases', 'force'])
};

function parseOptions(tokens, allowed) {
  const result = Object.create(null);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (typeof token !== 'string' || !token.startsWith('--') || token.length < 3) {
      throw new Error(`Unexpected argument: ${String(token)}.`);
    }
    const name = token.slice(2);
    if (!allowed.has(name)) throw new Error(`Unknown option --${name}.`);
    if (Object.hasOwn(result, name)) throw new Error(`Option --${name} was supplied more than once.`);
    if (BOOLEAN_OPTIONS.has(name)) {
      result[name] = true;
      continue;
    }
    const value = tokens[index + 1];
    if (typeof value !== 'string' || value.startsWith('--')) throw new Error(`Option --${name} requires a value.`);
    result[name] = value;
    index += 1;
  }
  return result;
}

function required(options, name, usage) {
  const value = options[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${usage} requires --${name}.`);
  }
  return value;
}

function numericThreshold(options) {
  if (options['stable-share-threshold'] === undefined) return undefined;
  const threshold = Number(options['stable-share-threshold']);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error('--stable-share-threshold must be a finite number between 0 and 1 (for example 0.05).');
  }
  return threshold;
}

async function readJson(filePath, label = 'JSON input') {
  const resolved = path.resolve(filePath);
  let handle;
  let contents;
  try {
    const pathInfo = await lstat(resolved);
    if (pathInfo.isSymbolicLink() || !pathInfo.isFile()) throw new Error('input must be a regular, non-symlink file');
    const noFollow = fsConstants.O_NOFOLLOW ?? 0;
    handle = await open(resolved, fsConstants.O_RDONLY | noFollow);
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('input is not a regular file');
    if (info.size > MAX_PROCESS_JSON_BYTES) {
      throw new Error(`input exceeds ${MAX_PROCESS_JSON_BYTES} bytes`);
    }
    contents = await handle.readFile({ encoding: 'utf8' });
  } catch (error) {
    throw new Error(`Could not safely read ${label} at ${resolved}: ${error.message}`, { cause: error });
  } finally {
    await handle?.close().catch(() => {});
  }
  try {
    return JSON.parse(contents);
  } catch (error) {
    throw new Error(`${label} at ${resolved} is not valid JSON: ${error.message}`, { cause: error });
  }
}

function samePath(left, right) {
  return path.resolve(left) === path.resolve(right);
}

function mappingEvidenceSummary(report) {
  return {
    schema: report.schema,
    status: report.status,
    sourceSha256: report.source?.sha256 ?? null,
    minimumRequiredRoleScore: report.confidence?.minimumRequiredRoleScore ?? null,
    margins: report.confidence?.margins ?? null,
    timezoneExplicitRatio: report.confidence?.timezoneExplicitRatio ?? null,
    autoMapMethod: 'header-aliases-and-bounded-value-profiling-recomputed-at-import'
  };
}

/** Shared source-fingerprint and mapping revalidation for guarded automatic CSV flows. */
async function createVerifiedAutoCsvImport(input, mappingReport, { runId } = {}) {
  if (mappingReport?.schema !== PROCESS_CSV_MAPPING_SCHEMA) {
    throw new Error(`Mapping report schema must be ${PROCESS_CSV_MAPPING_SCHEMA}.`);
  }
  if (mappingReport.autoMapEligible !== true || mappingReport.status !== 'AUTO_MAP_HIGH_CONFIDENCE' || !mappingReport.mapping) {
    throw new Error('Automatic import refused: mapping report is not high-confidence. Review the suggested columns and use explicit import-csv mappings.');
  }

  const source = await readProcessCsvTextFile(input);
  if (source.sha256 !== mappingReport.source?.sha256) {
    throw new Error('Automatic import refused: source SHA-256 differs from the file used to produce this mapping report. Generate a new mapping report.');
  }
  // Do not trust editable report fields as authority: recompute from exact source bytes.
  const freshReport = suggestProcessCsvMapping(source.text, {
    delimiter: mappingReport.source?.delimiter,
    sampleSize: mappingReport.source?.sampleLimit,
    sourceSha256: source.sha256,
    sourceByteLength: source.byteLength
  });
  if (freshReport.autoMapEligible !== true || freshReport.status !== 'AUTO_MAP_HIGH_CONFIDENCE') {
    throw new Error('Automatic import refused: fresh source profiling does not meet the high-confidence mapping gate.');
  }
  if (JSON.stringify(freshReport.mapping) !== JSON.stringify(mappingReport.mapping)
      || JSON.stringify(freshReport.source.headers) !== JSON.stringify(mappingReport.source?.headers)
      || freshReport.source.delimiter !== mappingReport.source?.delimiter
      || freshReport.source.rowCount !== mappingReport.source?.rowCount
      || freshReport.source.sampledRowCount !== mappingReport.source?.sampledRowCount) {
    throw new Error('Automatic import refused: mapping report fields do not match a fresh recommendation computed from the source. Generate a new mapping report.');
  }

  const eventLog = parseProcessCsv(source.text, {
    caseIdColumn: freshReport.mapping.caseIdColumn,
    activityColumn: freshReport.mapping.activityColumn,
    timestampColumn: freshReport.mapping.timestampColumn,
    eventIdColumn: freshReport.mapping.eventIdColumn,
    sequenceColumn: freshReport.mapping.sequenceColumn,
    delimiter: freshReport.source.delimiter,
    runId
  });
  eventLog.source.inputSha256 = source.sha256;
  eventLog.source.mappingSuggestion = mappingEvidenceSummary(freshReport);
  // Validate every row, not just the bounded sample used for mapping confidence.
  const validation = analyzeProcessEventLog(eventLog);
  return { source, mappingReport: freshReport, eventLog, validation };
}

async function pathExists(filePath) {
  try {
    await access(path.resolve(filePath));
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function preflightOutput(outputPath, { force = false, forbidSameAs = [] } = {}) {
  if (typeof outputPath !== 'string' || outputPath.trim().length === 0) {
    throw new Error('A non-empty --output path is required.');
  }
  const resolved = path.resolve(outputPath);
  if (forbidSameAs.some((inputPath) => typeof inputPath === 'string' && samePath(resolved, inputPath))) {
    throw new Error(`Refusing to overwrite an input file: ${resolved}. Choose a separate --output path.`);
  }
  if (!force && await pathExists(resolved)) {
    throw new Error(`Output already exists: ${resolved}. Choose a new path or pass --force to replace a report.`);
  }
  return resolved;
}

async function writeJsonOutput(outputPath, value, { force = false, forbidSameAs = [] } = {}) {
  const target = await preflightOutput(outputPath, { force, forbidSameAs });
  const contents = `${JSON.stringify(value, null, 2)}\n`;
  if (!force) {
    let handle;
    try {
      handle = await open(target, 'wx', 0o600);
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
      await handle.close();
      return { output: target, bytes: Buffer.byteLength(contents, 'utf8') };
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      if (error.code === 'EEXIST') throw new Error(`Output already exists: ${target}. Choose a new path or pass --force to replace a report.`);
      throw new Error(`Could not safely write output ${target}: ${error.message}`, { cause: error });
    }
  }

  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(contents, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, target);
    return { output: target, bytes: Buffer.byteLength(contents, 'utf8') };
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await rm(temporary, { force: true }).catch(() => {});
    throw new Error(`Could not safely write output ${target}: ${error.message}`, { cause: error });
  }
}

async function writeTextOutput(outputPath, contents, { force = false, forbidSameAs = [] } = {}) {
  if (typeof contents !== 'string') throw new TypeError('Text report content must be a string.');
  const target = await preflightOutput(outputPath, { force, forbidSameAs });
  if (!force) {
    let handle;
    try {
      handle = await open(target, 'wx', 0o600);
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
      await handle.close();
      return { output: target, bytes: Buffer.byteLength(contents, 'utf8') };
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      if (error.code === 'EEXIST') throw new Error(`Output already exists: ${target}. Choose a new path or pass --force to replace a report.`);
      throw new Error(`Could not safely write output ${target}: ${error.message}`, { cause: error });
    }
  }

  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(contents, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, target);
    return { output: target, bytes: Buffer.byteLength(contents, 'utf8') };
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await rm(temporary, { force: true }).catch(() => {});
    throw new Error(`Could not safely write output ${target}: ${error.message}`, { cause: error });
  }
}

function safeSummaryText(value, maxLength = 700) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function renderAutomaticProcessSummary(report) {
  const locale = ['en', 'es', 'ar'].includes(report.locale) ? report.locale : 'en';
  const ui = {
    en: {
      title: 'WITNESS — Process Intelligence summary', source: 'Source', result: 'Result', coverage: 'Data coverage',
      mapping: 'Column mapping', findings: 'What the system found', next: 'Recommended next steps', limitations: 'Important limits',
      statuses: {
        READY_FOR_EXPLORATORY_ANALYSIS: 'Ready for exploratory analysis (not production approval)',
        REVIEW_REQUIRED: 'Human review required',
        BLOCKED_NON_COMPARABLE: 'Blocked: the data is not comparable'
      },
      mapAccepted: 'High-confidence automatic mapping was accepted; the full file was validated.',
      mapReview: 'The column meanings were not clear enough to proceed automatically. No process analysis was run.',
      notAvailable: 'Not available', cases: 'cases', events: 'events', activities: 'activities', variants: 'observed path variants',
      suggestions: 'Suggested candidates', noFinding: 'No operational pattern passed the configured thresholds. That does not prove the process is healthy.',
      noActions: 'No additional action was generated.',
      limitsText: 'This is exploratory evidence, not a production certification. Observed patterns do not establish root cause. Validate event-time meaning, case correlation, reference-model boundaries and source completeness before making operational decisions.',
      roles: { caseId: 'Case / transaction identifier', activity: 'Activity / event name', timestamp: 'Source event time' },
      blockers: 'Review reasons'
    },
    es: {
      title: 'WITNESS — Resumen de inteligencia de procesos', source: 'Origen', result: 'Resultado', coverage: 'Cobertura de datos',
      mapping: 'Asignación de columnas', findings: 'Qué encontró el sistema', next: 'Próximos pasos recomendados', limitations: 'Límites importantes',
      statuses: {
        READY_FOR_EXPLORATORY_ANALYSIS: 'Listo para análisis exploratorio (no es aprobación de producción)',
        REVIEW_REQUIRED: 'Se requiere revisión humana',
        BLOCKED_NON_COMPARABLE: 'Bloqueado: los datos no son comparables'
      },
      mapAccepted: 'Se aceptó la asignación automática de alta confianza y se validó todo el archivo.',
      mapReview: 'Los significados de las columnas no eran suficientemente claros. No se ejecutó el análisis del proceso.',
      notAvailable: 'No disponible', cases: 'casos', events: 'eventos', activities: 'actividades', variants: 'variantes de recorrido observadas',
      suggestions: 'Candidatos sugeridos', noFinding: 'Ningún patrón operativo superó los umbrales configurados. Esto no demuestra que el proceso esté sano.',
      noActions: 'No se generaron acciones adicionales.',
      limitsText: 'Esto es evidencia exploratoria, no una certificación para producción. Los patrones observados no demuestran la causa raíz. Valide el significado de las marcas de tiempo, la correlación de casos, los límites del modelo de referencia y la integridad de la fuente antes de tomar decisiones operativas.',
      roles: { caseId: 'Identificador de caso / transacción', activity: 'Actividad / nombre del evento', timestamp: 'Hora del evento de origen' },
      blockers: 'Motivos para revisar'
    },
    ar: {
      title: 'WITNESS — ملخص ذكاء العمليات', source: 'المصدر', result: 'النتيجة', coverage: 'تغطية البيانات',
      mapping: 'تحديد أعمدة البيانات', findings: 'ماذا اكتشف النظام؟', next: 'الخطوات التالية المقترحة', limitations: 'حدود مهمة',
      statuses: {
        READY_FOR_EXPLORATORY_ANALYSIS: 'جاهز للتحليل الاستكشافي فقط — ليس اعتمادًا للإنتاج',
        REVIEW_REQUIRED: 'مطلوب مراجعة بشرية',
        BLOCKED_NON_COMPARABLE: 'تم إيقاف التحليل: البيانات غير قابلة للمقارنة'
      },
      mapAccepted: 'تم قبول تحديد الأعمدة بدرجة ثقة مرتفعة، وفُحص الملف بالكامل.',
      mapReview: 'لم تكن معاني الأعمدة واضحة بما يكفي للمتابعة التلقائية؛ لم يُنفّذ تحليل للعملية.',
      notAvailable: 'غير متاح', cases: 'حالة', events: 'حدث', activities: 'نشاط', variants: 'مسارًا مرصودًا',
      suggestions: 'الحقول المرشحة', noFinding: 'لم يتجاوز أي نمط تشغيلي الحدود المحددة. هذا لا يعني أن العملية سليمة بالضرورة.',
      noActions: 'لم يتم إنشاء خطوات إضافية.',
      limitsText: 'هذه أدلة للتحليل الاستكشافي وليست اعتمادًا للإنتاج. الأنماط المرصودة لا تثبت السبب الجذري. يجب التحقق من معنى أوقات الأحداث، وربط الأحداث بالحالات، وحدود النموذج المرجعي، واكتمال بيانات المصدر قبل اتخاذ قرارات تشغيلية.',
      roles: { caseId: 'معرّف الحالة أو المعاملة', activity: 'اسم النشاط أو الحدث', timestamp: 'وقت الحدث في المصدر' },
      blockers: 'أسباب طلب المراجعة'
    }
  }[locale];

  const lines = [ui.title, '='.repeat(Math.min(64, ui.title.length)), '', `${ui.source}: ${safeSummaryText(report.source?.basename || ui.notAvailable, 180)}`,
    `${ui.result}: ${ui.statuses[report.status] ?? ui.statuses.REVIEW_REQUIRED}`];
  if (report.source?.sha256) lines.push(`SHA-256: ${safeSummaryText(report.source.sha256, 64)}`);
  lines.push('', ui.mapping + ':');
  if (report.mapping?.autoMapEligible === true && report.mapping?.mapping) {
    lines.push(`- ${ui.mapAccepted}`);
    lines.push(`- ${ui.roles.caseId}: ${safeSummaryText(report.mapping.mapping.caseIdColumn, 160)}`);
    lines.push(`- ${ui.roles.activity}: ${safeSummaryText(report.mapping.mapping.activityColumn, 160)}`);
    lines.push(`- ${ui.roles.timestamp}: ${safeSummaryText(report.mapping.mapping.timestampColumn, 160)}`);
  } else {
    lines.push(`- ${ui.mapReview}`);
    for (const [role, label] of [['caseId', ui.roles.caseId], ['activity', ui.roles.activity], ['timestamp', ui.roles.timestamp]]) {
      const candidates = report.mapping?.roleReports?.[role]?.candidates ?? [];
      if (candidates.length) {
        lines.push(`- ${label} — ${ui.suggestions}: ${candidates.slice(0, 2).map((candidate) => `${safeSummaryText(candidate.column, 100)} (${Number(candidate.score) || 0}/100)`).join('; ')}`);
      }
    }
    const blockerCodes = report.mapping?.blockers ?? [];
    if (blockerCodes.length) lines.push(`- ${ui.blockers}: ${blockerCodes.slice(0, 5).map((item) => safeSummaryText(item.code ?? item, 100)).join(', ')}`);
  }

  if (report.eventLogSummary && report.analysis?.summary) {
    const caseCount = report.eventLogSummary.caseCount;
    const eventCount = report.eventLogSummary.eventCount;
    const activityCount = report.eventLogSummary.activityCount;
    const variantCount = report.analysis.summary.variantCount ?? report.analysis.variants?.length ?? 0;
    lines.push('', `${ui.coverage}:`);
    if (locale === 'ar') {
      lines.push(`- عدد الحالات: ${caseCount}؛ عدد الأحداث: ${eventCount}؛ عدد الأنشطة: ${activityCount}؛ عدد المسارات المرصودة: ${variantCount}.`);
    } else if (locale === 'es') {
      lines.push(`- ${caseCount} ${caseCount === 1 ? 'caso' : 'casos'}; ${eventCount} ${eventCount === 1 ? 'evento' : 'eventos'}; ${activityCount} ${activityCount === 1 ? 'actividad' : 'actividades'}; ${variantCount} ${variantCount === 1 ? 'variante de recorrido observada' : 'variantes de recorrido observadas'}.`);
    } else {
      lines.push(`- ${caseCount} ${caseCount === 1 ? 'case' : 'cases'}; ${eventCount} ${eventCount === 1 ? 'event' : 'events'}; ${activityCount} ${activityCount === 1 ? 'activity' : 'activities'}; ${variantCount} ${variantCount === 1 ? 'observed path variant' : 'observed path variants'}.`);
    }
  }

  lines.push('', `${ui.findings}:`);
  const findings = report.insights?.insights ?? [];
  const actionable = findings.filter((item) => item.type !== 'NO_THRESHOLD_TRIGGERED').slice(0, 5);
  if (actionable.length) {
    for (const item of actionable) {
      lines.push(`- ${safeSummaryText(item.title, 180)}: ${safeSummaryText(item.explanation, 600)}`);
      if (item.recommendedAction) lines.push(`  ${safeSummaryText(item.recommendedAction, 600)}`);
    }
  } else if (findings.some((item) => item.type === 'NO_THRESHOLD_TRIGGERED') || report.insights) {
    lines.push(`- ${ui.noFinding}`);
  } else {
    lines.push(`- ${ui.mapReview}`);
  }

  lines.push('', `${ui.next}:`);
  const actions = [...new Set((report.nextActions ?? [])
    .map((item) => typeof item === 'string' ? item : item.action ?? item.message ?? item.code)
    .filter(Boolean)
    .map((item) => safeSummaryText(item, 600)))].slice(0, 5);
  if (actions.length) for (let index = 0; index < actions.length; index += 1) lines.push(`${index + 1}. ${actions[index]}`);
  else lines.push(`- ${ui.noActions}`);
  lines.push('', `${ui.limitations}:`, safeSummaryText(ui.limitsText, 1000), '', `Report schema: ${report.schema}`, '');
  return lines.join('\n');
}

function reportSummary(output, analysis) {
  return {
    output,
    schema: analysis.schema,
    runId: analysis.runId ?? null,
    status: analysis.status,
    comparable: analysis.comparable,
    summary: analysis.summary,
    dataQuality: analysis.dataQuality
  };
}

function printUsage(stdout) {
  stdout(`WITNESS Process Mining commands\n\n  witness process auto --input <events.csv> --output <plain-language-report.json> [--summary-output <human-summary.txt>] [--locale en|es|ar] [--delimiter auto|comma|semicolon|tab|pipe] [--sample-size <10..10000>] [--run-id <id>] [--force]\n  witness process import-xes --input <events.xes> --output <event-log.json> [--case-id-key <key>] [--activity-key <key>] [--timestamp-key <key>] [--event-id-key <key>] [--sequence-key <key>] [--run-id <id>] [--force]\n  witness process export-xes --input <event-log.json> --output <events.xes> [--force]\n  witness process import-ocel --input <ocel2.json> --output <ocel-import.json> [--case-object-type <type>] [--run-id <id>] [--force]\n  witness process analyze-ocel --input <ocel2.json> --output <analysis.json> [--case-object-type <type>] [--run-id <id>] [--force]\n  witness process insights-ocel --input <ocel2.json> --output <insights.json> [--locale en|es|ar] [--minimum-objects-for-pattern <n>] [--max-object-types <n>] [--max-lifecycle-variants <n>] [--max-interaction-pairs <n>] [--max-object-pair-comparisons <n>] [--force]\n  witness process conformance --input <event-log.json> --model <reference-model.json> --output <conformance.json> [--allowlist <allowlist.json>] [--max-cases <n>] [--max-deviations <n>] [--force]\n  witness process variant-similarity --left-analysis <analysis.json> --right-analysis <analysis.json> --output <similarity.json> [--threshold <0..1>] [--max-results <n>] [--max-variants-per-side <n>] [--max-cells <n>] [--force]\n  witness process suggest-csv-mapping --input <events.csv> --output <mapping-report.json> [--delimiter auto|comma|semicolon|tab|pipe] [--sample-size <10..10000>] [--force]\n  witness process import-csv-auto --input <events.csv> --mapping <mapping-report.json> --output <event-log.json> [--run-id <id>] [--force]\n  witness process import-csv --input <events.csv> --output <event-log.json> --case-id-column <name> --activity-column <name> --timestamp-column <name> [--event-id-column <name>] [--sequence-column <name>] [--delimiter comma|semicolon|tab|pipe] [--run-id <id>] [--force]\n  witness process analyze --input <event-log.json> --output <analysis.json> [--run-id <id>] [--force]\n  witness process report --analysis <analysis.json> --output <report.html> [--readiness <readiness.json>] [--insights <insights.json>] [--model <model.json>] [--drift <drift.json>] [--force]\n  witness process discover-model --input <analysis.json> --output <model.json> [--reference-model-output <candidate-model.json>] [--min-transition-cases <n>] [--min-transition-share <0..1>] [--force]\n  witness process readiness --input <event-log.json> --output <readiness.json> [--model <reference-model.json>] [--locale en|es|ar] [--min-events <n>] [--min-cases <n>] [--min-activities <n>] [--min-boundary-coverage <0..1>] [--force]\n  witness process analyze-run --input <result.json> --output <analysis.json> [--event-log-output <event-log.json>] [--include-action-text] [--force]\n  witness process audit-run-log --input <result.json> --event-log <event-log.json> --output <audit.json> [--include-action-text] [--force]\n  witness process insights --analysis <analysis.json> [--conformance <conformance.json>] [--drift <drift.json>] --output <insights.json> [--locale en|es|ar] [--minimum-cases <n>] [--force]\n  witness process drift --previous-analysis <analysis.json> --current-analysis <analysis.json> --output <drift.json> [--stable-share-threshold <0..1>] [--force]\n  witness process baseline init --analysis <analysis.json> --output <baseline.json> [--run-id <id>]\n  witness process baseline append --baseline <baseline.json> --analysis <analysis.json> --output <baseline.json> [--run-id <id>] [--stable-share-threshold <0..1>] [--force]\n  witness process baseline compare --baseline <baseline.json> --analysis <analysis.json> --output <comparison.json> [--run-id <id>] [--stable-share-threshold <0..1>] [--force]\n  witness process baseline timeline --baseline <baseline.json> --output <timeline.json> [--force]\n\nNotes:\n  * auto runs guarded CSV mapping, analysis, readiness and plain-language reporting in one command; ambiguous mappings stop for review.\n  * suggest-csv-mapping profiles CSV headers and bounded value samples; ambiguous mappings require review.\n  * Technical creation/update/ingestion timestamps are not accepted automatically as business event time.\n  * import-csv-auto recomputes the mapping from the same SHA-256-bound source and validates the full event log before writing; non-comparable inputs are refused.\n  * import-csv remains available for explicit case/activity/timestamp mappings.\n  * XES import uses conventional trace/event keys unless explicit key mappings are supplied; DTD and external entities are rejected.\n  * export-xes writes the flat XES subset that import-xes reads back (case, activity, timestamp, event id, sequence, flat attributes); nested or null attributes are counted as skipped, and events without case/activity/timestamp are refused.\n  * OCEL 2.0 import preserves event/object relationships; case-centric projection requires an explicit --case-object-type.\n  * insights-ocel analyzes lifecycles and cross-object interactions without projecting the log to a guessed case notion.\n  * report renders a self-contained, script-free HTML report for people from existing JSON; insights and model inputs must come from the same analysis file (fingerprint-checked), and an incomplete analysis exits 10 with an INCOMPLETE report.\n  * discover-model reports directly-follows structure (branches, merges, loops, cycles, reachability); it cannot separate choice from concurrency, and its candidate reference model is unreviewed.\n  * Conformance checks activity membership, start/end activities and adjacent transitions only; it is not Petri-net alignment.\n  * Variant similarity is sequence-label edit similarity, not semantic or causal equivalence.\n  * readiness separates structural comparability from exploratory sample readiness and declared process-boundary checks; it never certifies production readiness or proves full lifecycle completeness.\n  * Event logs use schema witness-process-event-log.v1 and require timezone-explicit timestamps for comparable analysis.\n  * analyze-run accepts witness-scan.v5 only. It never synthesizes missing observation timestamps.\n  * audit-run-log verifies exact event-log derivation, source pointers, timestamps and sequence metadata; consistency is not authenticity.\n  * insights generates deterministic, evidence-linked, plain-language recommendations in English, Spanish or Arabic; incomplete analysis suppresses operational conclusions.\n  * WITNESS exploratory traces are not business-case histories; business-process conformance requires explicit case correlation.\n  * Exit code 10 means a diagnostic artifact was written but is non-comparable.\n  * Reports do not overwrite existing files unless --force is supplied. Baseline append writes the requested --output atomically.\n  * Rust4PM is optional and never auto-installed; external-engine failures never silently fall back to a different algorithm.\n  * Rust4PM CLI version is not treated as verified unless a future version-pin check explicitly confirms it.\n`);
}

export async function runProcessCommand(argv, { stdout = console.log, processEngine = {} } = {}) {
  if (!Array.isArray(argv)) throw new TypeError('Process command arguments must be an array.');
  const [action, ...tail] = argv;
  if (!action || action === '--help' || action === '-h' || action === 'help') {
    printUsage(stdout);
    return 0;
  }

  if (action === 'engine') {
    const [engineAction, ...engineTail] = tail;
    if (!engineAction || ['help', '--help', '-h'].includes(engineAction)) {
      printUsage(stdout);
      return 0;
    }

    if (engineAction === 'list') {
      if (engineTail.length) throw new Error('process engine list does not accept options.');
      stdout(JSON.stringify(buildProcessEngineManifest(), null, 2));
      return 0;
    }

    if (engineAction === 'probe') {
      const options = parseOptions(engineTail, new Set(['binary', 'timeout-ms']));
      const timeoutMs = options['timeout-ms'] === undefined ? 10_000 : Number(options['timeout-ms']);
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600_000) {
        throw new Error('--timeout-ms must be an integer from 100 through 600000.');
      }
      const probe = await probeRust4PmEngine({
        binaryPath: options.binary,
        timeoutMs,
        spawnImpl: processEngine.spawnImpl,
        env: processEngine.env
      });
      const manifest = buildProcessEngineManifest({ rust4pm: probe });
      stdout(JSON.stringify({ manifest, probe }, null, 2));
      return probe.available && probe.operationalCapabilities.length > 0 ? 0 : 10;
    }

    if (engineAction === 'discover-dfg') {
      const options = parseOptions(engineTail, new Set(['input', 'output', 'binary', 'timeout-ms', 'force']));
      const input = required(options, 'input', 'process engine discover-dfg');
      const output = required(options, 'output', 'process engine discover-dfg');
      if (samePath(input, output)) throw new Error('Refusing to overwrite the XES source. Choose a separate --output path.');
      const timeoutMs = options['timeout-ms'] === undefined ? undefined : Number(options['timeout-ms']);
      if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600_000)) {
        throw new Error('--timeout-ms must be an integer from 100 through 600000.');
      }
      const artifact = await discoverDfgWithRust4Pm(input, {
        binaryPath: options.binary,
        timeoutMs,
        spawnImpl: processEngine.spawnImpl,
        env: processEngine.env,
        tempRoot: processEngine.tempRoot
      });
      const written = await writeJsonOutput(output, artifact, { force: options.force, forbidSameAs: [input] });
      stdout(JSON.stringify({
        output: written.output,
        schema: artifact.schema,
        engineId: artifact.engineId,
        operation: artifact.operation,
        status: artifact.status,
        inputSha256: artifact.input.sha256,
        engineVersionVerified: artifact.versionVerified,
        limitations: artifact.limitations
      }, null, 2));
      return artifact.outputValidation?.schemaValidated === true ? 0 : 10;
    }

    throw new Error(`Unknown process engine action: ${engineAction}. Expected list, probe or discover-dfg.`);
  }

  if (action === 'import-xes') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['import-xes']);
    const input = required(options, 'input', 'process import-xes');
    const output = required(options, 'output', 'process import-xes');
    if (samePath(input, output)) throw new Error('Refusing to overwrite the XES source. Choose a separate --output path.');
    const eventLog = await readProcessXesEventLog(input, {
      caseIdKey: options['case-id-key'], activityKey: options['activity-key'],
      timestampKey: options['timestamp-key'], eventIdKey: options['event-id-key'],
      sequenceKey: options['sequence-key'], runId: options['run-id']
    });
    const written = await writeJsonOutput(output, eventLog, { force: options.force, forbidSameAs: [input] });
    stdout(JSON.stringify({ output: written.output, schema: eventLog.schema, adapterSchema: eventLog.source.adapterSchema, runId: eventLog.runId ?? null, traceCount: eventLog.extraction.traceCount, eventCount: eventLog.extraction.eventCount, extraction: eventLog.extraction }, null, 2));
    return eventLog.extraction.status === 'extracted' ? 0 : 10;
  }

  if (action === 'export-xes') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['export-xes']);
    const input = required(options, 'input', 'process export-xes');
    const output = required(options, 'output', 'process export-xes');
    if (samePath(input, output)) throw new Error('Refusing to overwrite the event log. Choose a separate --output path.');
    const eventLog = await readJson(input, 'event log');
    const { xml, report } = serializeProcessXes(eventLog);
    const written = await writeTextOutput(output, xml, { force: options.force, forbidSameAs: [input] });
    stdout(JSON.stringify({ output: written.output, format: 'xes', ...report }, null, 2));
    return 0;
  }

  if (action === 'import-ocel' || action === 'analyze-ocel') {
    const options = parseOptions(tail, ALLOWED_OPTIONS[action]);
    const input = required(options, 'input', `process ${action}`);
    const output = required(options, 'output', `process ${action}`);
    if (samePath(input, output)) throw new Error(`Refusing to overwrite the OCEL source. Choose a separate --output path.`);
    const artifact = await readOcel2JsonFile(input, { caseObjectType: options['case-object-type'] ?? null, runId: options['run-id'] });
    let outputArtifact = artifact;
    if (action === 'analyze-ocel' && artifact.caseProjection) {
      const caseAnalysis = analyzeProcessEventLog(artifact.caseProjection.eventLog);
      outputArtifact = { ...artifact, processAnalysis: caseAnalysis, status: artifact.comparable && caseAnalysis.comparable ? 'complete' : 'incomplete', comparable: artifact.comparable && caseAnalysis.comparable };
    }
    const written = await writeJsonOutput(output, outputArtifact, { force: options.force, forbidSameAs: [input] });
    stdout(JSON.stringify({ output: written.output, schema: outputArtifact.schema, sourceSchema: outputArtifact.source.adapterSchema, status: outputArtifact.status, comparable: outputArtifact.comparable, summary: outputArtifact.summary, caseObjectType: outputArtifact.caseProjection?.objectType ?? null, processAnalysis: outputArtifact.processAnalysis?.summary ?? null, quality: outputArtifact.quality }, null, 2));
    return outputArtifact.comparable === true ? 0 : 10;
  }

  if (action === 'insights-ocel') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['insights-ocel']);
    const input = required(options, 'input', 'process insights-ocel');
    const output = required(options, 'output', 'process insights-ocel');
    if (samePath(input, output)) throw new Error('OCEL insights output must be different from the source OCEL file.');
    const artifact = await readOcel2JsonFile(input);
    const parsePositiveInteger = (name) => options[name] === undefined ? undefined : Number(options[name]);
    const report = buildObjectCentricProcessInsights(artifact, {
      locale: options.locale ?? 'en',
      maxObjectTypes: parsePositiveInteger('max-object-types'),
      maxLifecycleVariants: parsePositiveInteger('max-lifecycle-variants'),
      maxInteractionPairs: parsePositiveInteger('max-interaction-pairs'),
      maxObjectPairComparisons: parsePositiveInteger('max-object-pair-comparisons'),
      minimumObjectsForPattern: parsePositiveInteger('minimum-objects-for-pattern')
    });
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: [input] });
    stdout(JSON.stringify({ output: written.output, schema: report.schema, status: report.status, comparable: report.comparable, summary: report.summary, insightCount: report.insights.length, caseCentricProjectionUsed: report.evidencePolicy.caseCentricProjectionUsed }, null, 2));
    return report.comparable ? 0 : 10;
  }

  if (action === 'conformance') {
    const options = parseOptions(tail, ALLOWED_OPTIONS.conformance);
    const input = required(options, 'input', 'process conformance');
    const modelFile = required(options, 'model', 'process conformance');
    const output = required(options, 'output', 'process conformance');
    const allowlistFile = options.allowlist ?? null;
    if ([input, modelFile, allowlistFile].filter(Boolean).some((inputPath) => samePath(inputPath, output))) {
      throw new Error('Conformance output must be different from the event log, reference model, and allowlist.');
    }
    const eventLog = await readJson(input, 'event log');
    const referenceModel = await readJson(modelFile, 'reference model');
    const allowlist = allowlistFile ? await readJson(allowlistFile, 'conformance allowlist') : null;
    const report = checkProcessConformance(eventLog, referenceModel, {
      maxCases: options['max-cases'] === undefined ? undefined : Number(options['max-cases']),
      maxDeviations: options['max-deviations'] === undefined ? undefined : Number(options['max-deviations']),
      allowlist
    });
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: [input, modelFile, ...(allowlistFile ? [allowlistFile] : [])] });
    stdout(JSON.stringify({ output: written.output, schema: report.schema, status: report.status, policyStatus: report.policyStatus, comparable: report.comparable, summary: report.summary, performanceImpact: report.performanceImpact }, null, 2));
    return report.comparable ? (report.policyStatus === 'POLICY_CONFORMANT' ? 0 : 9) : 10;
  }

  if (action === 'report') {
    const options = parseOptions(tail, ALLOWED_OPTIONS.report);
    const analysisFile = required(options, 'analysis', 'process report');
    const output = required(options, 'output', 'process report');
    const inputFiles = ['analysis', 'readiness', 'insights', 'model', 'drift'].map((name) => options[name]).filter(Boolean);
    if (inputFiles.some((file) => samePath(file, output))) throw new Error('Report output must be different from every input file.');
    const optional = async (name, label) => (options[name] ? readJson(options[name], label) : null);
    const { html, summary } = renderProcessReportHtml({
      analysis: await readJson(analysisFile, 'process analysis'),
      readiness: await optional('readiness', 'readiness report'),
      insights: await optional('insights', 'insights report'),
      model: await optional('model', 'process model'),
      drift: await optional('drift', 'drift or baseline comparison')
    });
    const written = await writeTextOutput(output, html, { force: options.force, forbidSameAs: inputFiles });
    stdout(JSON.stringify({ output: written.output, ...summary }, null, 2));
    return summary.comparable ? 0 : 10;
  }

  if (action === 'discover-model') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['discover-model']);
    const input = required(options, 'input', 'process discover-model');
    const output = required(options, 'output', 'process discover-model');
    const candidateOutput = options['reference-model-output'] ?? null;
    if (candidateOutput && (samePath(candidateOutput, output) || samePath(candidateOutput, input))) {
      throw new Error('--reference-model-output must be different from both --input and --output.');
    }
    const analysis = await readJson(input, 'process analysis');
    const report = discoverProcessModel(analysis, {
      minTransitionCases: options['min-transition-cases'] === undefined ? undefined : Number(options['min-transition-cases']),
      minTransitionShare: options['min-transition-share'] === undefined ? undefined : Number(options['min-transition-share'])
    });
    const outputPaths = [output, candidateOutput].filter(Boolean);
    for (const candidate of outputPaths) {
      await preflightOutput(candidate, { force: options.force, forbidSameAs: [input, ...outputPaths.filter((other) => other !== candidate)] });
    }
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: [input] });
    let candidateWritten = null;
    if (candidateOutput && report.referenceModelCandidate) {
      candidateWritten = await writeJsonOutput(candidateOutput, report.referenceModelCandidate, { force: options.force, forbidSameAs: [input, output] });
    }
    stdout(JSON.stringify({
      output: written.output,
      schema: report.schema,
      status: report.status,
      comparable: report.comparable,
      reasons: report.reasons,
      complexity: report.complexity,
      rareTransitionCount: report.coverage?.rareTransitionCount ?? 0,
      referenceModelOutput: candidateWritten?.output ?? null,
      referenceModelUnavailableReason: candidateOutput && !candidateWritten ? report.referenceModelUnavailableReason : null
    }, null, 2));
    return report.comparable ? 0 : 10;
  }

  if (action === 'variant-similarity') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['variant-similarity']);
    const leftFile = required(options, 'left-analysis', 'process variant-similarity');
    const rightFile = required(options, 'right-analysis', 'process variant-similarity');
    const output = required(options, 'output', 'process variant-similarity');
    if (samePath(leftFile, output) || samePath(rightFile, output)) throw new Error('Variant-similarity output must be different from both input analyses.');
    const left = await readJson(leftFile, 'left process analysis');
    const right = await readJson(rightFile, 'right process analysis');
    const parseInteger = (name) => options[name] === undefined ? undefined : Number(options[name]);
    const report = compareProcessVariantSimilarity(left, right, {
      threshold: options.threshold === undefined ? undefined : Number(options.threshold),
      maxResults: parseInteger('max-results'),
      maxVariantsPerSide: parseInteger('max-variants-per-side'),
      maxCells: parseInteger('max-cells')
    });
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: [leftFile, rightFile] });
    stdout(JSON.stringify({ output: written.output, schema: report.schema, status: report.status, comparable: report.comparable, summary: report.summary, resourceBudget: report.resourceBudget }, null, 2));
    return report.comparable ? 0 : 10;
  }

  if (action === 'suggest-csv-mapping') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['suggest-csv-mapping']);
    const input = required(options, 'input', 'process suggest-csv-mapping');
    const output = required(options, 'output', 'process suggest-csv-mapping');
    if (samePath(input, output)) throw new Error('Mapping report output must be different from the CSV source.');
    const sampleSize = options['sample-size'] === undefined ? 5000 : Number(options['sample-size']);
    if (!Number.isSafeInteger(sampleSize) || sampleSize < 10 || sampleSize > 10_000) {
      throw new Error('--sample-size must be an integer between 10 and 10000.');
    }
    const source = await readProcessCsvTextFile(input);
    const report = suggestProcessCsvMapping(source.text, {
      delimiter: options.delimiter,
      sampleSize,
      sourceSha256: source.sha256,
      sourceByteLength: source.byteLength
    });
    if (summaryOutput) {
      // Fail before writing either artifact if the second destination is already occupied.
      await preflightOutput(summaryOutput, { force: options.force, forbidSameAs: [input, output] });
    }
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: [input, summaryOutput] });
    const summaryWritten = summaryOutput
      ? await writeTextOutput(summaryOutput, renderAutomaticProcessSummary(report), { force: options.force, forbidSameAs: [input, output] })
      : null;
    stdout(JSON.stringify({
      output: written.output,
      summaryOutput: summaryWritten?.output ?? null,
      schema: report.schema,
      status: report.status,
      autoMapEligible: report.autoMapEligible,
      mapping: report.mapping,
      rowCount: report.source.rowCount,
      sampledRowCount: report.source.sampledRowCount,
      sourceSha256: report.source.sha256,
      blockers: report.blockers
    }, null, 2));
    return report.autoMapEligible ? 0 : 10;
  }

  if (action === 'auto') {
    const options = parseOptions(tail, ALLOWED_OPTIONS.auto);
    const input = required(options, 'input', 'process auto');
    const output = required(options, 'output', 'process auto');
    const summaryOutput = options['summary-output'];
    if (samePath(input, output)) throw new Error('Automatic process report output must be different from the CSV source.');
    if (summaryOutput && (samePath(summaryOutput, input) || samePath(summaryOutput, output))) {
      throw new Error('Human-readable summary output must be different from the CSV source and JSON report.');
    }
    const locale = options.locale ?? 'en';
    if (!['en', 'es', 'ar'].includes(locale)) throw new Error('--locale must be one of: en, es, ar.');
    const sampleSize = options['sample-size'] === undefined ? 5000 : Number(options['sample-size']);
    if (!Number.isSafeInteger(sampleSize) || sampleSize < 10 || sampleSize > 10_000) {
      throw new Error('--sample-size must be an integer between 10 and 10000.');
    }

    const source = await readProcessCsvTextFile(input);
    const mapping = suggestProcessCsvMapping(source.text, {
      delimiter: options.delimiter,
      sampleSize,
      sourceSha256: source.sha256,
      sourceByteLength: source.byteLength
    });
    const report = {
      schema: 'witness-process-automatic-analysis.v1',
      status: 'REVIEW_REQUIRED',
      generatedAt: new Date().toISOString(),
      source: { format: 'csv', basename: path.basename(input), sha256: source.sha256, byteLength: source.byteLength },
      locale,
      runId: null,
      mapping,
      eventLogSummary: null,
      analysis: null,
      readiness: null,
      insights: null,
      decision: {
        automaticMappingUsed: false,
        mappingReviewRequired: true,
        exploratoryAnalysisAllowed: false,
        automatedOperationalPatternInsightsAllowed: false,
        endToEndLifecycleCompletenessEstablished: false,
        productionReady: false,
        rationale: 'No source columns were chosen automatically because the mapping confidence gate was not satisfied.'
      },
      nextActions: mapping.blockers,
      limitations: [
        'Automatic mapping is a structural recommendation, not proof of business semantics.',
        'No analysis is performed until required case, activity and event-time columns pass the high-confidence gate.',
        'Successful exploratory analysis does not certify production readiness or full process-lifecycle completeness.'
      ]
    };

    if (mapping.autoMapEligible === true && mapping.status === 'AUTO_MAP_HIGH_CONFIDENCE') {
      const runId = options['run-id'] ?? `auto-${randomUUID()}`;
      if (typeof runId !== 'string' || runId.trim().length === 0 || runId.length > 256) {
        throw new Error('--run-id must be a non-empty string of at most 256 characters.');
      }
      const verified = await createVerifiedAutoCsvImport(input, mapping, { runId });
      const { eventLog, validation: analysis } = verified;
      if (eventLog.source || eventLog.extraction) {
        analysis.sourceInput = {
          schema: eventLog.source?.adapterSchema ?? null,
          format: eventLog.source?.format ?? null,
          mappedColumns: eventLog.source?.mappedColumns ?? null,
          extraction: eventLog.extraction ?? null
        };
      }
      const readiness = assessProcessReadiness(eventLog, { locale });
      const insights = buildProcessInsights({ analysis, locale });
      report.runId = runId;
      report.mapping = verified.mappingReport;
      report.eventLogSummary = {
        schema: eventLog.schema,
        status: eventLog.extraction?.status ?? (analysis.comparable ? 'extracted' : 'incomplete'),
        eventCount: eventLog.events.length,
        caseCount: analysis.summary.totalCases,
        activityCount: analysis.summary.activityCount,
        inputFingerprint: readiness.input.inputFingerprint,
        extraction: eventLog.extraction ?? null
      };
      report.analysis = analysis;
      report.readiness = readiness;
      report.insights = insights;
      report.status = !analysis.comparable ? 'BLOCKED_NON_COMPARABLE'
        : readiness.status === 'READY_FOR_EXPLORATORY_ANALYSIS' ? 'READY_FOR_EXPLORATORY_ANALYSIS'
          : 'REVIEW_REQUIRED';
      report.decision = {
        automaticMappingUsed: true,
        mappingReviewRequired: false,
        exploratoryAnalysisAllowed: analysis.comparable === true,
        automatedOperationalPatternInsightsAllowed: readiness.decision.automatedOperationalPatternInsightsAllowed === true
          && insights.operationalInsightCount > 0,
        sourceSemanticScopeDeclared: readiness.input.sourceSemanticScopeDeclared,
        businessProcessConformanceEvaluated: readiness.decision.businessProcessConformanceEvaluated,
        endToEndLifecycleCompletenessEstablished: readiness.decision.endToEndLifecycleCompletenessEstablished,
        productionReady: false,
        rationale: readiness.decision.rationale
      };
      report.nextActions = readiness.nextActions;
    }

    if (summaryOutput) {
      // Fail before writing either artifact if the second destination is already occupied.
      await preflightOutput(summaryOutput, { force: options.force, forbidSameAs: [input, output] });
    }
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: [input, summaryOutput] });
    const summaryWritten = summaryOutput
      ? await writeTextOutput(summaryOutput, renderAutomaticProcessSummary(report), { force: options.force, forbidSameAs: [input, output] })
      : null;
    stdout(JSON.stringify({
      output: written.output,
      summaryOutput: summaryWritten?.output ?? null,
      schema: report.schema,
      status: report.status,
      runId: report.runId,
      sourceSha256: source.sha256,
      autoMapEligible: report.mapping.autoMapEligible === true,
      events: report.eventLogSummary?.eventCount ?? 0,
      cases: report.analysis?.summary?.totalCases ?? 0,
      insights: report.insights?.insightCount ?? 0,
      operationalInsightsAllowed: report.decision.automatedOperationalPatternInsightsAllowed,
      productionReady: false
    }, null, 2));
    if (report.status === 'READY_FOR_EXPLORATORY_ANALYSIS') return 0;
    if (report.status === 'REVIEW_REQUIRED') return 9;
    return 10;
  }

  if (action === 'import-csv-auto') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['import-csv-auto']);
    const input = required(options, 'input', 'process import-csv-auto');
    const mappingFile = required(options, 'mapping', 'process import-csv-auto');
    const output = required(options, 'output', 'process import-csv-auto');
    if (samePath(input, output) || samePath(mappingFile, output)) {
      throw new Error('Automatic CSV import output must be different from the source and mapping report.');
    }
    const mappingReport = await readJson(mappingFile, 'CSV mapping report');
    const verified = await createVerifiedAutoCsvImport(input, mappingReport, { runId: options['run-id'] });
    const { source, eventLog, validation } = verified;
    if (!validation.comparable) {
      const issueCodes = validation.dataQuality.issueCodes.slice(0, 8);
      const suffix = issueCodes.length ? ` (${issueCodes.join(', ')})` : '';
      throw new Error(`Automatic import refused: full-file process-data validation is non-comparable${suffix}. Correct the source or use explicit import-csv for a diagnostic log that may remain non-comparable.`);
    }
    const written = await writeJsonOutput(output, eventLog, { force: options.force, forbidSameAs: [input, mappingFile] });
    stdout(JSON.stringify({
      output: written.output,
      schema: eventLog.schema,
      status: 'IMPORTED_WITH_HIGH_CONFIDENCE_MAPPING',
      sourceSha256: source.sha256,
      eventCount: eventLog.events.length,
      mappedColumns: eventLog.source.mappedColumns,
      mappingSuggestion: eventLog.source.mappingSuggestion,
      extraction: eventLog.extraction
    }, null, 2));
    return 0;
  }

  if (action === 'import-csv') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['import-csv']);
    const input = required(options, 'input', 'process import-csv');
    const output = required(options, 'output', 'process import-csv');
    const caseIdColumn = required(options, 'case-id-column', 'process import-csv');
    const activityColumn = required(options, 'activity-column', 'process import-csv');
    const timestampColumn = required(options, 'timestamp-column', 'process import-csv');
    if (samePath(input, output)) throw new Error('Refusing to overwrite the CSV source. Choose a separate --output path.');
    const eventLog = await readProcessCsvEventLog(input, {
      caseIdColumn, activityColumn, timestampColumn,
      eventIdColumn: options['event-id-column'],
      sequenceColumn: options['sequence-column'],
      delimiter: options.delimiter,
      runId: options['run-id']
    });
    const written = await writeJsonOutput(output, eventLog, { force: options.force, forbidSameAs: [input] });
    stdout(JSON.stringify({
      output: written.output, schema: eventLog.schema, runId: eventLog.runId ?? null,
      adapterSchema: eventLog.source.adapterSchema, delimiter: eventLog.source.delimiter,
      mappedColumns: eventLog.source.mappedColumns, eventCount: eventLog.events.length, extraction: eventLog.extraction
    }, null, 2));
    return 0;
  }

  if (action === 'analyze') {
    const options = parseOptions(tail, ALLOWED_OPTIONS.analyze);
    const input = required(options, 'input', 'process analyze');
    const output = required(options, 'output', 'process analyze');
    const raw = path.extname(input).toLowerCase() === '.xes'
      ? await readProcessXesEventLog(input, { runId: options['run-id'] })
      : await readJson(input, 'event log');
    const eventLog = options['run-id'] ? { ...raw, runId: options['run-id'] } : raw;
    const analysis = analyzeProcessEventLog(eventLog);
    if (eventLog.source || eventLog.extraction) {
      analysis.sourceInput = {
        schema: eventLog.source?.adapterSchema ?? null,
        format: eventLog.source?.format ?? null,
        mappedColumns: eventLog.source?.mappedColumns ?? null,
        extraction: eventLog.extraction ?? null
      };
    }
    const written = await writeJsonOutput(output, analysis, { force: options.force, forbidSameAs: [input] });
    stdout(JSON.stringify(reportSummary(written.output, analysis), null, 2));
    return analysis.comparable === true ? 0 : 10;
  }

  if (action === 'readiness') {
    const options = parseOptions(tail, ALLOWED_OPTIONS.readiness);
    const input = required(options, 'input', 'process readiness');
    const output = required(options, 'output', 'process readiness');
    const modelFile = options.model ?? null;
    if ([input, modelFile].filter(Boolean).some((inputPath) => samePath(inputPath, output))) {
      throw new Error('Readiness output must be different from the event log and reference model.');
    }
    const eventLog = await readJson(input, 'event log');
    const referenceModel = modelFile ? await readJson(modelFile, 'reference model') : null;
    const parseNumber = (name) => options[name] === undefined ? undefined : Number(options[name]);
    const report = assessProcessReadiness(eventLog, {
      referenceModel,
      locale: options.locale ?? 'en',
      minEvents: parseNumber('min-events'),
      minCases: parseNumber('min-cases'),
      minActivities: parseNumber('min-activities'),
      minBoundaryCoverage: parseNumber('min-boundary-coverage')
    });
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: [input, ...(modelFile ? [modelFile] : [])] });
    stdout(JSON.stringify({
      output: written.output,
      schema: report.schema,
      status: report.status,
      analysisComparable: report.analysisComparable,
      summary: report.input,
      checkCounts: {
        pass: report.checks.filter((item) => item.status === 'PASS').length,
        warn: report.checks.filter((item) => item.status === 'WARN').length,
        block: report.checks.filter((item) => item.status === 'BLOCK').length
      },
      lifecycleScope: report.lifecycleScope,
      decision: report.decision
    }, null, 2));
    if (report.status === 'BLOCKED_NON_COMPARABLE') return 10;
    if (report.status === 'REVIEW_REQUIRED') return 9;
    return 0;
  }

  if (action === 'analyze-run') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['analyze-run']);
    const input = required(options, 'input', 'process analyze-run');
    const output = required(options, 'output', 'process analyze-run');
    if (options['event-log-output'] && (samePath(options['event-log-output'], output) || samePath(options['event-log-output'], input))) {
      throw new Error('--event-log-output must be different from both --input and --output.');
    }
    const run = await readJson(input, 'WITNESS run result');
    const eventLog = buildProcessEventLogFromRun(run, { includeActionText: options['include-action-text'] === true });
    const analysis = analyzeProcessEventLog(eventLog);
    analysis.sourceAdapter = {
      schema: eventLog.source.adapterSchema,
      sourceSchema: eventLog.source.schema,
      semanticScope: eventLog.source.semanticScope,
      timestampPolicy: eventLog.source.timestampPolicy,
      activityLabelPolicy: eventLog.source.activityLabelPolicy,
      extraction: eventLog.extraction
    };
    const outputPaths = [output, options['event-log-output']].filter(Boolean);
    for (const candidate of outputPaths) {
      await preflightOutput(candidate, { force: options.force, forbidSameAs: [input, ...outputPaths.filter((other) => other !== candidate)] });
    }
    let eventLogFile = null;
    if (options['event-log-output']) {
      eventLogFile = await writeJsonOutput(options['event-log-output'], eventLog, { force: options.force, forbidSameAs: [input, output] });
    }
    const written = await writeJsonOutput(output, analysis, { force: options.force, forbidSameAs: [input, options['event-log-output']] });
    stdout(JSON.stringify({ ...reportSummary(written.output, analysis), eventLogOutput: eventLogFile?.output ?? null, extraction: eventLog.extraction }, null, 2));
    return analysis.comparable === true ? 0 : 10;
  }

  if (action === 'audit-run-log') {
    const options = parseOptions(tail, ALLOWED_OPTIONS['audit-run-log']);
    const input = required(options, 'input', 'process audit-run-log');
    const eventLogFile = required(options, 'event-log', 'process audit-run-log');
    const output = required(options, 'output', 'process audit-run-log');
    if (samePath(input, eventLogFile)) throw new Error('--input and --event-log must be different files.');
    const run = await readJson(input, 'WITNESS run result');
    const eventLog = await readJson(eventLogFile, 'derived process event log');
    const audit = auditProcessRunEventLog({ runResult: run, eventLog, includeActionText: options['include-action-text'] === true });
    const written = await writeJsonOutput(output, audit, { force: options.force, forbidSameAs: [input, eventLogFile] });
    stdout(JSON.stringify({ output: written.output, schema: audit.schema, integrityStatus: audit.integrityStatus, eligibleForBaseline: audit.eligibleForBaseline, expectedEventCount: audit.expectedEventCount, suppliedEventCount: audit.suppliedEventCount, semanticScope: audit.semantics.sourceScope, businessProcessConformanceEligible: audit.semantics.businessProcessConformanceEligible, differenceCount: audit.differences.length }, null, 2));
    if (audit.integrityStatus !== 'CONSISTENT') return 11;
    return audit.eligibleForBaseline ? 0 : 10;
  }

  if (action === 'insights') {
    const options = parseOptions(tail, ALLOWED_OPTIONS.insights);
    const analysisFile = required(options, 'analysis', 'process insights');
    const output = required(options, 'output', 'process insights');
    const conformanceFile = options.conformance ?? null;
    const driftFile = options.drift ?? null;
    const allInputs = [analysisFile, conformanceFile, driftFile].filter(Boolean);
    if (allInputs.some((inputPath) => samePath(inputPath, output))) {
      throw new Error('Insights output must be different from all input reports.');
    }
    let minimumCases = 10;
    if (options['minimum-cases'] !== undefined) {
      minimumCases = Number(options['minimum-cases']);
      if (!Number.isSafeInteger(minimumCases) || minimumCases < 1 || minimumCases > 100_000) {
        throw new Error('--minimum-cases must be an integer from 1 through 100000.');
      }
    }
    const analysis = await readJson(analysisFile, 'process analysis');
    const conformance = conformanceFile ? await readJson(conformanceFile, 'conformance report') : null;
    const drift = driftFile ? await readJson(driftFile, 'variant drift report') : null;
    const report = buildProcessInsights({ analysis, conformance, drift, locale: options.locale ?? 'en', minimumCases });
    const written = await writeJsonOutput(output, report, { force: options.force, forbidSameAs: allInputs });
    stdout(JSON.stringify({
      output: written.output,
      schema: report.schema,
      status: report.status,
      comparable: report.comparable,
      locale: report.locale,
      insightCount: report.insightCount,
      operationalInsightCount: report.operationalInsightCount,
      sourceReports: report.decision.sourceReports,
      sourceFingerprints: report.sourceFingerprints
    }, null, 2));
    return report.comparable === true ? 0 : 10;
  }

  if (action === 'drift') {
    const options = parseOptions(tail, ALLOWED_OPTIONS.drift);
    const previousFile = required(options, 'previous-analysis', 'process drift');
    const currentFile = required(options, 'current-analysis', 'process drift');
    const output = required(options, 'output', 'process drift');
    const threshold = numericThreshold(options);
    const previous = await readJson(previousFile, 'previous process analysis');
    const current = await readJson(currentFile, 'current process analysis');
    const drift = compareProcessVariantDrift(previous, current, { stableShareThreshold: threshold });
    const written = await writeJsonOutput(output, drift, { force: options.force, forbidSameAs: [previousFile, currentFile] });
    stdout(JSON.stringify({ output: written.output, schema: drift.schema, status: drift.status, comparable: drift.comparable, summary: drift.summary, reasons: drift.reasons ?? [] }, null, 2));
    return drift.comparable === true ? 0 : 10;
  }

  if (action === 'baseline') {
    const [subcommand, ...baselineTail] = tail;
    if (!subcommand) throw new Error('process baseline requires one of: init, append, compare, timeline.');
    const baselineOptionSets = {
      init: new Set(['analysis', 'output', 'run-id']),
      append: new Set(['baseline', 'analysis', 'output', 'run-id', 'stable-share-threshold', 'force']),
      compare: new Set(['baseline', 'analysis', 'output', 'run-id', 'stable-share-threshold', 'force']),
      timeline: new Set(['baseline', 'output', 'force'])
    };
    const allowed = baselineOptionSets[subcommand];
    if (!allowed) throw new Error(`Unknown process baseline subcommand: ${subcommand}. Expected init, append, compare or timeline.`);
    const options = parseOptions(baselineTail, allowed);
    const threshold = numericThreshold(options);

    if (subcommand === 'init') {
      const analysisFile = required(options, 'analysis', 'process baseline init');
      const output = required(options, 'output', 'process baseline init');
      const analysis = await readJson(analysisFile, 'process analysis');
      if (await pathExists(output)) throw new Error(`Refusing to replace an existing baseline: ${path.resolve(output)}. Select a new baseline path.`);
      const baseline = createInitialProcessBaseline(analysis, { runId: options['run-id'] });
      const written = await saveProcessBaseline(output, baseline);
      stdout(JSON.stringify({ output: written.path, schema: baseline.schema, baselineRunId: baseline.baselineRunId, runCount: baseline.runs.length }, null, 2));
      return 0;
    }

    if (subcommand === 'append') {
      const baselineFile = required(options, 'baseline', 'process baseline append');
      const analysisFile = required(options, 'analysis', 'process baseline append');
      const output = required(options, 'output', 'process baseline append');
      if (samePath(baselineFile, analysisFile)) throw new Error('--baseline and --analysis must be different files.');
      if (samePath(output, analysisFile)) throw new Error('Refusing to overwrite the process-analysis input; choose a separate --output path.');
      const baseline = await loadProcessBaseline(baselineFile);
      const analysis = await readJson(analysisFile, 'process analysis');
      if (!samePath(output, baselineFile) && !options.force && await pathExists(output)) {
        throw new Error(`Output already exists: ${path.resolve(output)}. Choose a new path or pass --force to replace a report/baseline copy.`);
      }
      const updated = appendProcessBaseline(baseline, analysis, { runId: options['run-id'], stableShareThreshold: threshold });
      const written = await saveProcessBaseline(output, updated);
      stdout(JSON.stringify({ output: written.path, schema: updated.schema, baselineRunId: updated.baselineRunId, appendedRunId: updated.runs.at(-1).runId, runCount: updated.runs.length, comparison: updated.runs.at(-1).comparison.summary }, null, 2));
      return 0;
    }

    if (subcommand === 'compare') {
      const baselineFile = required(options, 'baseline', 'process baseline compare');
      const analysisFile = required(options, 'analysis', 'process baseline compare');
      const output = required(options, 'output', 'process baseline compare');
      if (samePath(baselineFile, analysisFile)) throw new Error('--baseline and --analysis must be different files.');
      const baseline = await loadProcessBaseline(baselineFile);
      const analysis = await readJson(analysisFile, 'process analysis');
      const comparison = compareToProcessBaseline(baseline, analysis, { runId: options['run-id'], stableShareThreshold: threshold });
      const written = await writeJsonOutput(output, comparison, { force: options.force, forbidSameAs: [baselineFile, analysisFile] });
      stdout(JSON.stringify({ output: written.output, schema: comparison.schema, status: comparison.status, comparable: comparison.comparable, baselineRunId: comparison.baselineRunId, currentRunId: comparison.currentRunId, summary: comparison.summary, reasons: comparison.reasons ?? [] }, null, 2));
      return comparison.comparable === true ? 0 : 10;
    }

    if (subcommand === 'timeline') {
      const baselineFile = required(options, 'baseline', 'process baseline timeline');
      const output = required(options, 'output', 'process baseline timeline');
      const baseline = await loadProcessBaseline(baselineFile);
      const timeline = buildProcessBaselineTimeline(baseline);
      const written = await writeJsonOutput(output, timeline, { force: options.force, forbidSameAs: [baselineFile] });
      stdout(JSON.stringify({ output: written.output, schema: timeline.schema, baselineRunId: timeline.baselineRunId, runCount: timeline.runCount }, null, 2));
      return 0;
    }

    throw new Error(`Unknown process baseline subcommand: ${subcommand}. Expected init, append, compare or timeline.`);
  }

  throw new Error(`Unknown process command: ${action}. Run "witness process --help" to see supported commands.`);
}
