/**
 * Synthetic, deterministic benchmark corpus for WITNESS CSV role mapping.
 * These are labelled examples, not production/customer data and not a substitute
 * for the representative, independently reviewed corpus described in the plan.
 */
function quoteCell(value, delimiter) {
  const text = String(value ?? '');
  return text.includes(delimiter) || /["\r\n]/.test(text)
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

function csv(headers, rows, delimiter = ',') {
  return [headers, ...rows].map((row) => row.map((value) => quoteCell(value, delimiter)).join(delimiter)).join('\n');
}

function rows(count = 20, { timezone = true, caseMode = 'repeat' } = {}) {
  const activities = ['Created', 'Approved', 'Packed', 'Shipped', 'Delivered'];
  return Array.from({ length: count }, (_, index) => {
    const caseId = caseMode === 'unique' ? `CASE-${index + 1}` : `CASE-${Math.floor(index / 5) + 1}`;
    const timestamp = `2026-04-${String(1 + Math.floor(index / 12)).padStart(2, '0')}T10:${String((index % 12) * 5).padStart(2, '0')}:00${timezone ? 'Z' : ''}`;
    return [caseId, activities[index % activities.length], timestamp, `EVT-${index + 1}`, String(index + 1)];
  });
}

function fixture({ id, category, headers, data = rows(), delimiter = ',', expectedAutoMap, expectedMapping = null, rationale }) {
  return { id, category, csvText: csv(headers, data, delimiter), expectedAutoMap, expectedMapping, rationale };
}

const canonicalMapping = {
  caseIdColumn: 'Order Reference',
  activityColumn: 'Activity Label',
  timestampColumn: 'Event Timestamp',
  eventIdColumn: 'Event ID',
  sequenceColumn: 'Source Sequence'
};

export function buildAutoMappingBenchmarkCorpus() {
  const english = ['Order Reference', 'Activity Label', 'Event Timestamp', 'Event ID', 'Source Sequence'];
  const positives = [
    fixture({ id: 'safe-en-explicit-event-time', category: 'safe-positive', headers: english, expectedAutoMap: true, expectedMapping: canonicalMapping, rationale: 'Explicit event-time label, repeated case identifiers, repeated activity labels, and timezone-aware values.' }),
    fixture({ id: 'safe-es-explicit-event-time', category: 'safe-positive', headers: ['Número de pedido', 'Actividad', 'Fecha del evento', 'Identificador del evento', 'Secuencia'], expectedAutoMap: true, expectedMapping: { caseIdColumn: 'Número de pedido', activityColumn: 'Actividad', timestampColumn: 'Fecha del evento', eventIdColumn: 'Identificador del evento', sequenceColumn: 'Secuencia' }, rationale: 'Spanish aliases and structurally compatible values.' }),
    fixture({ id: 'safe-ar-explicit-event-time', category: 'safe-positive', headers: ['رقم الطلب', 'اسم النشاط', 'تاريخ الحدث', 'معرف الحدث', 'ترتيب الحدث'], data: rows().map((r, i) => [`طلب-${Math.floor(i / 5) + 1}`, ['إنشاء', 'موافقة', 'تجهيز', 'شحن', 'تسليم'][i % 5], r[2], `حدث-${i + 1}`, r[4]]), expectedAutoMap: true, expectedMapping: { caseIdColumn: 'رقم الطلب', activityColumn: 'اسم النشاط', timestampColumn: 'تاريخ الحدث', eventIdColumn: 'معرف الحدث', sequenceColumn: 'ترتيب الحدث' }, rationale: 'Arabic aliases and structurally compatible values.' }),
    fixture({ id: 'safe-occurred-at', category: 'safe-positive', headers: ['Case ID', 'Activity', 'Occurred At', 'Event ID', 'Sequence'], expectedAutoMap: true, expectedMapping: { caseIdColumn: 'Case ID', activityColumn: 'Activity', timestampColumn: 'Occurred At', eventIdColumn: 'Event ID', sequenceColumn: 'Sequence' }, rationale: 'The timestamp label explicitly describes event occurrence.' }),
    fixture({ id: 'safe-event-date-time-semicolon', category: 'safe-positive', headers: ['Process Instance ID', 'Event Name', 'Event Date Time', 'Event ID', 'Event Sequence'], delimiter: ';', expectedAutoMap: true, expectedMapping: { caseIdColumn: 'Process Instance ID', activityColumn: 'Event Name', timestampColumn: 'Event Date Time', eventIdColumn: 'Event ID', sequenceColumn: 'Event Sequence' }, rationale: 'Explicit event-time label and semicolon-delimited export.' }),
    fixture({ id: 'safe-cat-minimum-fields', category: 'safe-positive', headers: ['CaseID', 'Activity', 'Timestamp'], data: rows().map((r) => r.slice(0, 3)), expectedAutoMap: true, expectedMapping: { caseIdColumn: 'CaseID', activityColumn: 'Activity', timestampColumn: 'Timestamp' }, rationale: 'Conventional event-log column names; no optional identifiers.' })
  ];

  const temporalRiskLabels = [
    ['created-at', 'Created At'],
    ['created-timestamp', 'Created Timestamp'],
    ['creation-date-time', 'Creation Date Time'],
    ['database-timestamp', 'Database Timestamp'],
    ['ingestion-timestamp', 'Ingestion Timestamp'],
    ['import-timestamp', 'Import Timestamp'],
    ['imported-at', 'Imported At'],
    ['loaded-at', 'Loaded At'],
    ['processed-at', 'Processed At'],
    ['updated-at', 'Updated At'],
    ['last-modified', 'Last Modified'],
    ['record-timestamp', 'Record Timestamp'],
    ['sync-timestamp', 'Sync Timestamp']
  ];
  const negatives = temporalRiskLabels.map(([slug, timestampHeader]) => fixture({
    id: `review-temporal-semantics-${slug}`,
    category: 'unsafe-temporal-semantics',
    headers: ['Order Reference', 'Activity Label', timestampHeader, 'Event ID', 'Source Sequence'],
    expectedAutoMap: false,
    rationale: 'The column can be a technical row lifecycle timestamp rather than the time the business activity occurred.'
  }));

  negatives.push(
    fixture({ id: 'review-naive-event-timestamps', category: 'unsafe-timezone', headers: english, data: rows(20, { timezone: false }), expectedAutoMap: false, rationale: 'Timestamp values omit explicit timezone information.' }),
    fixture({ id: 'review-small-sample', category: 'unsafe-small-sample', headers: english, data: rows(6), expectedAutoMap: false, rationale: 'Too few rows for automatic import eligibility.' }),
    fixture({ id: 'review-generic-fields', category: 'unsafe-generic-fields', headers: ['ID', 'Status', 'Date', 'Value'], data: Array.from({ length: 20 }, (_, i) => [String(i + 1), i % 2 ? 'Open' : 'Closed', `2026-04-${String(1 + (i % 2)).padStart(2, '0')}`, String(100 + i)]), expectedAutoMap: false, rationale: 'Generic headers do not establish the business role of the fields.' }),
    fixture({ id: 'review-two-time-columns', category: 'unsafe-competing-time-columns', headers: ['Order Reference', 'Activity Label', 'Event Timestamp', 'Created At', 'Event ID'], data: rows().map((r) => [r[0], r[1], r[2], r[2], r[3]]), expectedAutoMap: false, rationale: 'A valid event timestamp competes with a technical creation timestamp; require review rather than silently choosing.' }),
    fixture({ id: 'review-missing-timestamps', category: 'unsafe-data-quality', headers: english, data: rows().map((r, i) => i % 4 === 0 ? [r[0], r[1], '', r[3], r[4]] : r), expectedAutoMap: false, rationale: 'Missing timestamp values reduce temporal completeness and automatic eligibility.' })
  );

  return [...positives, ...negatives];
}
