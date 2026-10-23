import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestProcessCsvMapping, PROCESS_CSV_MAPPING_SCHEMA } from '../src/process-csv-mapping.js';

function csvRows(headers, rows) {
  return [headers.join(','), ...rows.map((row) => row.map((value) => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(','))].join('\n');
}

function standardRows(count = 12) {
  const activities = ['Created', 'Approved', 'Packed', 'Shipped', 'Delivered'];
  return Array.from({ length: count }, (_, index) => [
    `ORDER-${Math.floor(index / 5) + 1}`,
    activities[index % activities.length],
    `2026-04-${String(1 + Math.floor(index / 10)).padStart(2, '0')}T10:${String((index % 10) * 5).padStart(2, '0')}:00Z`,
    `EVT-${index + 1}`,
    String(index)
  ]);
}

const standardHeaders = ['Order Reference', 'Activity Label', 'Event Timestamp', 'Event ID', 'Source Sequence'];

test('high-confidence mapping identifies distinct case/activity/time and optional event/sequence columns', () => {
  const report = suggestProcessCsvMapping(csvRows(standardHeaders, standardRows(12)));
  assert.equal(report.schema, PROCESS_CSV_MAPPING_SCHEMA);
  assert.equal(report.status, 'AUTO_MAP_HIGH_CONFIDENCE');
  assert.equal(report.autoMapEligible, true);
  assert.deepEqual(report.mapping, {
    caseIdColumn: 'Order Reference',
    activityColumn: 'Activity Label',
    timestampColumn: 'Event Timestamp',
    eventIdColumn: 'Event ID',
    sequenceColumn: 'Source Sequence'
  });
  assert.ok(report.confidence.minimumRequiredRoleScore >= 85);
  assert.equal(report.confidence.timezoneExplicitRatio, 1);
});

test('Spanish headers can be mapped using language aliases and timestamp value shapes', () => {
  const rows = standardRows(12).map((row) => [row[0], row[1], row[2], row[3], row[4]]);
  const report = suggestProcessCsvMapping(csvRows(['Número de pedido', 'Actividad', 'Fecha del evento', 'Identificador del evento', 'Secuencia'], rows));
  assert.equal(report.autoMapEligible, true);
  assert.equal(report.mapping.caseIdColumn, 'Número de pedido');
  assert.equal(report.mapping.activityColumn, 'Actividad');
  assert.equal(report.mapping.timestampColumn, 'Fecha del evento');
});

test('Arabic headers can be mapped using language aliases and timestamp value shapes', () => {
  const rows = standardRows(12).map((row, index) => [
    `طلب-${Math.floor(index / 5) + 1}`,
    ['إنشاء', 'موافقة', 'تجهيز', 'شحن', 'تسليم'][index % 5],
    row[2],
    `حدث-${index + 1}`,
    row[4]
  ]);
  const report = suggestProcessCsvMapping(csvRows(['رقم الطلب', 'اسم النشاط', 'تاريخ الحدث', 'معرف الحدث', 'ترتيب الحدث'], rows));
  assert.equal(report.autoMapEligible, true);
  assert.equal(report.mapping.caseIdColumn, 'رقم الطلب');
  assert.equal(report.mapping.activityColumn, 'اسم النشاط');
  assert.equal(report.mapping.timestampColumn, 'تاريخ الحدث');
});

test('small samples receive an explicit review blocker even when header matches are strong', () => {
  const report = suggestProcessCsvMapping(csvRows(standardHeaders, standardRows(6)));
  assert.equal(report.autoMapEligible, false);
  assert.equal(report.status, 'REVIEW_REQUIRED');
  assert.ok(report.blockers.some((blocker) => blocker.code === 'SMALL_SAMPLE'));
  assert.equal(report.mapping.caseIdColumn, 'Order Reference');
});

test('timezone-naive date values are never eligible for automatic import', () => {
  const rows = standardRows(12).map(([caseId, activity, timestamp, eventId, sequence]) => [caseId, activity, timestamp.replace('Z', ''), eventId, sequence]);
  const report = suggestProcessCsvMapping(csvRows(standardHeaders, rows));
  assert.equal(report.autoMapEligible, false);
  assert.ok(report.blockers.some((blocker) => blocker.code === 'TIMEZONE_EVIDENCE_INSUFFICIENT'));
});

test('ambiguous generic fields are not auto-mapped', () => {
  const headers = ['ID', 'Status', 'Date', 'Value'];
  const rows = Array.from({ length: 20 }, (_, index) => [`${index}`, index % 2 ? 'Open' : 'Closed', `2026-04-${String(1 + (index % 2)).padStart(2, '0')}`, index * 100]);
  const report = suggestProcessCsvMapping(csvRows(headers, rows));
  assert.equal(report.autoMapEligible, false);
  assert.notEqual(report.status, 'AUTO_MAP_HIGH_CONFIDENCE');
});

test('mapping report contains no raw cell values and reports its exact source fingerprint', () => {
  const rows = standardRows(12).map((row, index) => [...row, `PRIVATE-VALUE-${index}-NOT-TO-LEAK`]);
  const report = suggestProcessCsvMapping(csvRows([...standardHeaders, 'Customer Notes'], rows));
  const serialized = JSON.stringify(report);
  assert.equal(report.privacy.rawCellValuesIncluded, false);
  assert.equal(serialized.includes('PRIVATE-VALUE-'), false);
  assert.match(report.source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(report.source.rowCount, 12);
  assert.equal(report.source.sampledRowCount, 12);
});

test('candidate rankings are deterministic for identical source bytes', () => {
  const source = csvRows(standardHeaders, standardRows(12));
  assert.deepEqual(suggestProcessCsvMapping(source), suggestProcessCsvMapping(source));
});

test('rejects invalid sampling limits and malformed CSV structure', () => {
  assert.throws(() => suggestProcessCsvMapping(csvRows(standardHeaders, standardRows(12)), { sampleSize: 2 }), /sampleLimit must be an integer/);
  assert.throws(() => suggestProcessCsvMapping('Case,Activity,Timestamp\nC-1,Create,2026-01-01T00:00:00Z,EXTRA'), { code: 'CSV_ROW_WIDTH_MISMATCH' });
});

test('delimiter auto-detection supports comma, semicolon, tab and pipe without emitting a raw sample', () => {
  const rows = standardRows(12);
  for (const [delimiterName, delimiter] of [['comma', ','], ['semicolon', ';'], ['tab', '\t'], ['pipe', '|']]) {
    const source = csvRows(standardHeaders, rows).replaceAll(',', delimiter);
    const report = suggestProcessCsvMapping(source);
    assert.equal(report.source.delimiter, delimiterName);
    assert.equal(report.autoMapEligible, true, `${delimiterName} should be recognized from the header and sample`);
  }
});

test('delimiter detection fails closed when a header cannot establish a separator or has equal separator evidence', () => {
  assert.throws(() => suggestProcessCsvMapping('onecolumn\nvalue\n'), { code: 'CSV_DELIMITER_UNDETECTED' });
  assert.throws(() => suggestProcessCsvMapping('a,b,c;d;e\n1,2,3;4;5\n'), { code: 'CSV_DELIMITER_AMBIGUOUS' });
});

test('technically plausible row lifecycle timestamps are never auto-imported as business event time', async () => {
  const riskyHeaders = [
    'Created At', 'Created Timestamp', 'Creation Date Time', 'Database Timestamp',
    'Ingestion Timestamp', 'Import Timestamp', 'Imported At', 'Loaded At',
    'Processed At', 'Updated At', 'Last Modified', 'Record Timestamp', 'Sync Timestamp'
  ];
  for (const timestampHeader of riskyHeaders) {
    const source = csvRows(
      ['Order Reference', 'Activity Label', timestampHeader, 'Event ID', 'Source Sequence'],
      standardRows(20)
    );
    const report = suggestProcessCsvMapping(source);
    assert.equal(report.autoMapEligible, false, `${timestampHeader} must route to review`);
    assert.equal(report.status, 'REVIEW_REQUIRED');
    assert.ok(report.blockers.some((blocker) => blocker.code === 'TEMPORAL_SEMANTICS_AMBIGUOUS'), `${timestampHeader} should explain the temporal semantic ambiguity`);
  }
});

test('missing required case, activity or timestamp values block automatic mapping', () => {
  const headers = ['Order Reference', 'Activity Label', 'Event Timestamp', 'Event ID', 'Source Sequence'];
  const roles = [
    { role: 'caseId', index: 0, blocker: 'CASEID_MISSING_VALUES' },
    { role: 'activity', index: 1, blocker: 'ACTIVITY_MISSING_VALUES' },
    { role: 'timestamp', index: 2, blocker: 'TIMESTAMP_MISSING_VALUES' }
  ];
  for (const target of roles) {
    const rows = standardRows(20).map((row, index) => index === 4 ? row.map((value, column) => column === target.index ? '' : value) : row);
    const report = suggestProcessCsvMapping(csvRows(headers, rows));
    assert.equal(report.autoMapEligible, false, `${target.role} incomplete sample must not auto-map`);
    assert.ok(report.blockers.some((blocker) => blocker.code === target.blocker), `${target.role} should report a missing-value blocker`);
  }
});

test('an explicit event timestamp remains eligible and optional Spanish event IDs are recognized', () => {
  const report = suggestProcessCsvMapping(csvRows(
    ['Número de pedido', 'Actividad', 'Fecha del evento', 'Identificador del evento', 'Secuencia'],
    standardRows(12)
  ));
  assert.equal(report.autoMapEligible, true);
  assert.equal(report.mapping.timestampColumn, 'Fecha del evento');
  assert.equal(report.mapping.eventIdColumn, 'Identificador del evento');
  assert.equal(report.blockers.some((blocker) => blocker.code === 'TEMPORAL_SEMANTICS_AMBIGUOUS'), false);
});
