import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { analyzeProcessEventLog } from '../src/process-mining.js';
import { parseProcessCsv, readProcessCsvEventLog, readProcessCsvTextFile, ProcessCsvAdapterError } from '../src/process-csv-adapter.js';

const baseOptions = { caseIdColumn: 'Case ID', activityColumn: 'Activity', timestampColumn: 'Event Time' };

test('CSV adapter maps explicit headers to canonical event records', () => {
  const csv = 'Case ID,Activity,Event Time,ID,Order\nC-1,Created,2026-01-01T10:00:00Z,E-1,0\nC-1,Approved,2026-01-01T10:01:00Z,E-2,1\n';
  const log = parseProcessCsv(csv, { ...baseOptions, eventIdColumn: 'ID', sequenceColumn: 'Order', runId: 'csv-run-1' });
  assert.equal(log.schema, 'witness-process-event-log.v1');
  assert.equal(log.source.adapterSchema, 'witness-process-csv-adapter.v1');
  assert.deepEqual(log.source.mappedColumns, { caseId: 'Case ID', activity: 'Activity', timestamp: 'Event Time', eventId: 'ID', sequence: 'Order' });
  assert.equal(log.runId, 'csv-run-1');
  assert.deepEqual(log.events.map((event) => [event.caseId, event.activity, event.sequence]), [['C-1', 'Created', 0], ['C-1', 'Approved', 1]]);
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, true);
  assert.equal(analysis.summary.totalEvents, 2);
});

test('CSV adapter supports UTF-8 BOM and non-English headers/activities', () => {
  const csv = '\uFEFFالمعرف,النشاط,وقت الحدث\nطلب-١,إنشاء,2026-02-01T00:00:00+02:00\n';
  const log = parseProcessCsv(csv, { caseIdColumn: 'المعرف', activityColumn: 'النشاط', timestampColumn: 'وقت الحدث' });
  assert.equal(log.events[0].caseId, 'طلب-١');
  assert.equal(log.events[0].activity, 'إنشاء');
  assert.equal(analyzeProcessEventLog(log).comparable, true);
});

test('CSV parser preserves commas, escaped quotes and line breaks inside quoted fields', () => {
  const csv = 'Case ID,Activity,Event Time,Comment\r\nC-1,"Approved, then notified",2026-01-01T10:00:00Z,"Customer said ""thanks""\r\nfollow-up"\r\n';
  const log = parseProcessCsv(csv, baseOptions);
  assert.equal(log.events.length, 1);
  assert.equal(log.events[0].activity, 'Approved, then notified');
  assert.equal(analyzeProcessEventLog(log).comparable, true);
});

test('CSV adapter handles semicolon, tab and pipe delimiters explicitly', () => {
  const cases = [
    ['semicolon', 'Case ID;Activity;Event Time\nC-1;Create;2026-01-01T00:00:00Z\n'],
    ['tab', 'Case ID\tActivity\tEvent Time\nC-1\tCreate\t2026-01-01T00:00:00Z\n'],
    ['pipe', 'Case ID|Activity|Event Time\nC-1|Create|2026-01-01T00:00:00Z\n']
  ];
  for (const [delimiter, csv] of cases) {
    const log = parseProcessCsv(csv, { ...baseOptions, delimiter });
    assert.equal(log.events.length, 1, `${delimiter} row is imported`);
    assert.equal(log.source.delimiter, delimiter);
  }
});

test('CSV adapter does not invent or normalize ambiguous timestamps', () => {
  const csv = 'Case ID,Activity,Event Time\nC-1,Created,2026-01-01 10:00:00\n';
  const log = parseProcessCsv(csv, baseOptions);
  const analysis = analyzeProcessEventLog(log);
  assert.equal(log.events[0].timestamp, '2026-01-01 10:00:00');
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('required headers are not guessed or inferred', () => {
  assert.throws(() => parseProcessCsv('Case,Step,Time\nC-1,Create,2026-01-01T00:00:00Z\n', baseOptions), (error) => {
    assert.ok(error instanceof ProcessCsvAdapterError);
    assert.equal(error.code, 'CSV_COLUMN_NOT_FOUND');
    return true;
  });
});

test('missing required field mapping is rejected', () => {
  assert.throws(() => parseProcessCsv('Case ID,Activity,Event Time\nC-1,Create,2026-01-01T00:00:00Z\n', { activityColumn: 'Activity', timestampColumn: 'Event Time' }), { code: 'CSV_COLUMN_REQUIRED' });
});

test('duplicate or blank headers are rejected', () => {
  assert.throws(() => parseProcessCsv('Case ID, Activity ,Activity,Event Time\nC-1,Create,Create,2026-01-01T00:00:00Z\n', baseOptions), { code: 'CSV_HEADER_DUPLICATE' });
  assert.throws(() => parseProcessCsv('Case ID,,Event Time\nC-1,Create,2026-01-01T00:00:00Z\n', baseOptions), { code: 'CSV_HEADER_INVALID' });
});

test('malformed quoting and inconsistent row widths fail closed', () => {
  assert.throws(() => parseProcessCsv('Case ID,Activity,Event Time\nC-1,"Create,2026-01-01T00:00:00Z\n', baseOptions), { code: 'CSV_QUOTE_UNTERMINATED' });
  assert.throws(() => parseProcessCsv('Case ID,Activity,Event Time\nC-1,Create,2026-01-01T00:00:00Z,EXTRA\n', baseOptions), { code: 'CSV_ROW_WIDTH_MISMATCH' });
  assert.throws(() => parseProcessCsv('Case ID,Activity,Event Time\nC-1,Cr"eate,2026-01-01T00:00:00Z\n', baseOptions), { code: 'CSV_SYNTAX_INVALID' });
});

test('empty mapped cells become quality errors rather than disappearing', () => {
  const log = parseProcessCsv('Case ID,Activity,Event Time\nC-1,,2026-01-01T00:00:00Z\n', baseOptions);
  assert.equal(log.events.length, 1);
  assert.equal(log.events[0].activity, null);
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('ACTIVITY_MISSING_OR_INVALID'));
});

test('malformed non-empty sequence is preserved to trigger a quality issue', () => {
  const log = parseProcessCsv('Case ID,Activity,Event Time,Sequence\nC-1,Create,2026-01-01T00:00:00Z,not-an-integer\n', { ...baseOptions, sequenceColumn: 'Sequence' });
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('SEQUENCE_INVALID'));
});

test('empty CSV and header-only CSV are rejected', () => {
  assert.throws(() => parseProcessCsv('', baseOptions), { code: 'CSV_ROWS_REQUIRED' });
  assert.throws(() => parseProcessCsv('Case ID,Activity,Event Time\n', baseOptions), { code: 'CSV_ROWS_REQUIRED' });
});

test('invalid delimiter and invalid run ID are rejected', () => {
  assert.throws(() => parseProcessCsv('Case ID,Activity,Event Time\nC-1,Create,2026-01-01T00:00:00Z\n', { ...baseOptions, delimiter: 'guess' }), { code: 'CSV_DELIMITER_INVALID' });
  assert.throws(() => parseProcessCsv('Case ID,Activity,Event Time\nC-1,Create,2026-01-01T00:00:00Z\n', { ...baseOptions, runId: ' ' }), { code: 'CSV_RUN_ID_INVALID' });
});

test('CSV row count limit is bounded', () => {
  const csv = `Case ID,Activity,Event Time\n${Array.from({ length: 8 }, (_, i) => `C-${i},Create,2026-01-01T00:00:00Z`).join('\n')}\n`;
  assert.throws(() => parseProcessCsv(csv, { ...baseOptions, maxRows: 3 }), { code: 'CSV_ROW_LIMIT_EXCEEDED' });
});

test('file helper reads UTF-8 CSV from a concrete path', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-csv-adapter-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'events.csv');
  const link = path.join(dir, 'link.csv');
  await writeFile(file, 'Case ID,Activity,Event Time\nC-1,Create,2026-01-01T00:00:00Z\n', 'utf8');
  const log = await readProcessCsvEventLog(file, baseOptions);
  assert.equal(log.events.length, 1);
  assert.equal(log.events[0].activity, 'Create');
  await symlink(file, link);
  await assert.rejects(readProcessCsvEventLog(link, baseOptions), (error) => error instanceof ProcessCsvAdapterError && error.code === 'CSV_INPUT_NOT_REGULAR_FILE');
});

test('CSV text reader rejects invalid UTF-8 instead of silently replacing bytes', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-csv-invalid-utf8-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'invalid.csv');
  await writeFile(file, Buffer.from([0x43, 0x61, 0x73, 0x65, 0x2c, 0x41, 0x63, 0x74, 0x69, 0x76, 0x69, 0x74, 0x79, 0x0a, 0xc3, 0x28]));
  await assert.rejects(readProcessCsvTextFile(file), (error) => error instanceof ProcessCsvAdapterError && error.code === 'CSV_ENCODING_INVALID');
});

test('CSV source fingerprint and byte length cover the original UTF-8 BOM bytes', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-csv-bom-fingerprint-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bom.csv');
  const bytes = Buffer.from('\uFEFFCase ID,Activity,Timestamp\nC-1,Created,2026-01-01T10:00:00Z\n', 'utf8');
  await writeFile(file, bytes);
  const source = await readProcessCsvTextFile(file);
  assert.equal(source.byteLength, bytes.byteLength);
  assert.equal(source.sha256, createHash('sha256').update(bytes).digest('hex'));
});
