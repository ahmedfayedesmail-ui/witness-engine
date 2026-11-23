import { constants as fsConstants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { MAX_PROCESS_EVENTS, PROCESS_EVENT_LOG_SCHEMA } from './process-mining.js';

export const PROCESS_CSV_ADAPTER_SCHEMA = 'witness-process-csv-adapter.v1';
export const MAX_PROCESS_CSV_BYTES = 100 * 1024 * 1024;

export class ProcessCsvAdapterError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessCsvAdapterError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessCsvAdapterError(code, message, details);
}

function parseDelimitedRows(text, delimiter, maxRows) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === delimiter) {
        row.push(field);
        field = '';
        afterQuote = false;
      } else if (character === '\n' || character === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        afterQuote = false;
        if (character === '\r' && text[index + 1] === '\n') index += 1;
      } else {
        fail('CSV_SYNTAX_INVALID', `Unexpected character after a closing quote at character offset ${index}.`);
      }
    } else if (character === delimiter) {
      row.push(field);
      field = '';
    } else if (character === '"') {
      if (field.length !== 0) fail('CSV_SYNTAX_INVALID', `Unexpected quote inside an unquoted field at character offset ${index}.`);
      quoted = true;
    } else if (character === '\n' || character === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      if (rows.length > maxRows) fail('CSV_ROW_LIMIT_EXCEEDED', `CSV contains more than ${maxRows} data/header rows.`, { limit: maxRows });
    } else {
      field += character;
    }
    if (rows.length > maxRows) fail('CSV_ROW_LIMIT_EXCEEDED', `CSV contains more than ${maxRows} data/header rows.`, { limit: maxRows });
  }

  if (quoted) fail('CSV_QUOTE_UNTERMINATED', 'CSV ends inside a quoted field.');
  if (field.length > 0 || row.length > 0 || afterQuote) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length > maxRows) fail('CSV_ROW_LIMIT_EXCEEDED', `CSV contains more than ${maxRows} data/header rows.`, { limit: maxRows });
  return rows;
}

function resolveColumn(headers, name, fieldName, requiredColumn = true) {
  if (name === undefined || name === null || name === '') {
    if (requiredColumn) fail('CSV_COLUMN_REQUIRED', `${fieldName} mapping is required.`);
    return null;
  }
  if (typeof name !== 'string') fail('CSV_COLUMN_INVALID', `${fieldName} column name must be a string.`);
  const index = headers.indexOf(name);
  if (index < 0) fail('CSV_COLUMN_NOT_FOUND', `${fieldName} column "${name}" was not found. Available columns: ${headers.join(', ')}.`, { fieldName, name });
  return index;
}

function delimiterFor(value) {
  const delimiters = { comma: ',', semicolon: ';', tab: '\t', pipe: '|' };
  if (value === undefined || value === null || value === '') return ',';
  if (!Object.hasOwn(delimiters, value)) {
    fail('CSV_DELIMITER_INVALID', 'delimiter must be one of: comma, semicolon, tab, pipe.');
  }
  return delimiters[value];
}

function detectDelimiterFromHeader(text) {
  const counts = { comma: 0, semicolon: 0, tab: 0, pipe: 0 };
  const chars = { comma: ',', semicolon: ';', tab: '\t', pipe: '|' };
  let quoted = false;
  for (let index = text.charCodeAt(0) === 0xFEFF ? 1 : 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') index += 1;
      else quoted = !quoted;
      continue;
    }
    if (!quoted && (character === '\n' || character === '\r')) break;
    if (!quoted) {
      for (const [name, delimiter] of Object.entries(chars)) {
        if (character === delimiter) counts[name] += 1;
      }
    }
  }
  const ranked = Object.entries(counts).sort((left, right) => right[1] - left[1]);
  if (ranked[0][1] < 2) fail('CSV_DELIMITER_UNDETECTED', 'Could not infer a delimiter from the header. Specify --delimiter comma|semicolon|tab|pipe explicitly.');
  if (ranked[0][1] === ranked[1][1]) fail('CSV_DELIMITER_AMBIGUOUS', 'More than one delimiter is equally plausible from the header. Specify --delimiter explicitly.');
  return { name: ranked[0][0], character: chars[ranked[0][0]] };
}

/**
 * Inspect CSV structure for bounded automatic mapping. Raw cell values are returned
 * only as a bounded in-memory sample for the local scorer; callers must not persist
 * or print them. Structural checks cover every parsed row, not only the sample.
 */
export function inspectProcessCsvText(csvText, options = {}) {
  if (typeof csvText !== 'string') fail('CSV_INPUT_INVALID', 'CSV input must be a string.');
  const byteLength = Buffer.byteLength(csvText, 'utf8');
  if (byteLength > MAX_PROCESS_CSV_BYTES) {
    fail('CSV_SIZE_LIMIT_EXCEEDED', `CSV exceeds ${MAX_PROCESS_CSV_BYTES} bytes.`, { actual: byteLength, limit: MAX_PROCESS_CSV_BYTES });
  }
  const detectedDelimiter = options.delimiter === undefined || options.delimiter === null || options.delimiter === '' || options.delimiter === 'auto'
    ? detectDelimiterFromHeader(csvText)
    : { name: options.delimiter, character: delimiterFor(options.delimiter) };
  const delimiter = detectedDelimiter.character;
  const maxRows = options.maxRows ?? (MAX_PROCESS_EVENTS + 1);
  const sampleLimit = options.sampleLimit ?? 5000;
  if (!Number.isSafeInteger(maxRows) || maxRows < 2 || maxRows > MAX_PROCESS_EVENTS + 1) {
    fail('CSV_ROW_LIMIT_INVALID', `maxRows must be an integer between 2 and ${MAX_PROCESS_EVENTS + 1}.`);
  }
  if (!Number.isSafeInteger(sampleLimit) || sampleLimit < 10 || sampleLimit > 10_000) {
    fail('CSV_SAMPLE_LIMIT_INVALID', 'sampleLimit must be an integer between 10 and 10000.');
  }
  const normalizedText = csvText.charCodeAt(0) === 0xFEFF ? csvText.slice(1) : csvText;
  const rows = parseDelimitedRows(normalizedText, delimiter, maxRows);
  if (rows.length < 2) fail('CSV_ROWS_REQUIRED', 'CSV must include a header row and at least one data row.');
  const headers = rows[0].map((header) => String(header).trim());
  if (headers.some((header) => header.length === 0)) fail('CSV_HEADER_INVALID', 'CSV header names must be non-empty.');
  if (new Set(headers).size !== headers.length) fail('CSV_HEADER_DUPLICATE', 'CSV contains duplicate header names after trimming.');
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    if (rows[rowIndex].length !== headers.length) {
      fail('CSV_ROW_WIDTH_MISMATCH', `CSV row ${rowIndex + 1} has ${rows[rowIndex].length} fields; expected ${headers.length}.`, { rowNumber: rowIndex + 1, actualFields: rows[rowIndex].length, expectedFields: headers.length });
    }
  }
  const sampledRows = rows.slice(1, sampleLimit + 1).map((row) => row.map((value) => String(value).trim()));
  return {
    headers,
    delimiter: detectedDelimiter.name,
    byteLength,
    dataRowCount: rows.length - 1,
    sampledRowCount: sampledRows.length,
    sampleLimit,
    sampledRows
  };
}

/**
 * Convert a bounded CSV export into WITNESS's canonical case-centric event-log schema.
 * Column names are explicit. The adapter does not infer semantics or synthesize timestamps.
 */
export function parseProcessCsv(csvText, options = {}) {
  if (typeof csvText !== 'string') fail('CSV_INPUT_INVALID', 'CSV input must be a string.');
  const byteLength = Buffer.byteLength(csvText, 'utf8');
  if (byteLength > MAX_PROCESS_CSV_BYTES) {
    fail('CSV_SIZE_LIMIT_EXCEEDED', `CSV exceeds ${MAX_PROCESS_CSV_BYTES} bytes.`, { actual: byteLength, limit: MAX_PROCESS_CSV_BYTES });
  }
  const delimiter = delimiterFor(options.delimiter);
  const maxRows = options.maxRows ?? (MAX_PROCESS_EVENTS + 1);
  if (!Number.isSafeInteger(maxRows) || maxRows < 2 || maxRows > MAX_PROCESS_EVENTS + 1) {
    fail('CSV_ROW_LIMIT_INVALID', `maxRows must be an integer between 2 and ${MAX_PROCESS_EVENTS + 1}.`);
  }
  const normalizedText = csvText.charCodeAt(0) === 0xFEFF ? csvText.slice(1) : csvText;
  const rows = parseDelimitedRows(normalizedText, delimiter, maxRows);
  if (rows.length < 2) fail('CSV_ROWS_REQUIRED', 'CSV must include a header row and at least one data row.');

  const headers = rows[0].map((header) => String(header).trim());
  if (headers.some((header) => header.length === 0)) fail('CSV_HEADER_INVALID', 'CSV header names must be non-empty.');
  if (new Set(headers).size !== headers.length) fail('CSV_HEADER_DUPLICATE', 'CSV contains duplicate header names after trimming.');

  const columns = {
    caseId: resolveColumn(headers, options.caseIdColumn, 'caseId'),
    activity: resolveColumn(headers, options.activityColumn, 'activity'),
    timestamp: resolveColumn(headers, options.timestampColumn, 'timestamp'),
    eventId: resolveColumn(headers, options.eventIdColumn, 'eventId', false),
    sequence: resolveColumn(headers, options.sequenceColumn, 'sequence', false)
  };
  const events = [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (row.length !== headers.length) {
      fail('CSV_ROW_WIDTH_MISMATCH', `CSV row ${rowIndex + 1} has ${row.length} fields; expected ${headers.length}.`, { rowNumber: rowIndex + 1, actualFields: row.length, expectedFields: headers.length });
    }
    const readMapped = (columnIndex) => columnIndex === null ? undefined : String(row[columnIndex]).trim();
    const caseId = readMapped(columns.caseId);
    const activity = readMapped(columns.activity);
    const timestamp = readMapped(columns.timestamp);
    const event = {
      caseId: caseId || null,
      activity: activity || null,
      timestamp: timestamp || null
    };
    const eventId = readMapped(columns.eventId);
    if (eventId) event.eventId = eventId;
    const sequenceRaw = readMapped(columns.sequence);
    if (sequenceRaw) {
      if (/^\d+$/.test(sequenceRaw)) {
        const sequence = Number(sequenceRaw);
        event.sequence = Number.isSafeInteger(sequence) ? sequence : sequenceRaw;
      } else {
        // Preserve an invalid non-empty value so the analyzer reports a quality issue.
        event.sequence = sequenceRaw;
      }
    }
    events.push(event);
  }

  const runId = options.runId;
  if (runId !== undefined && (typeof runId !== 'string' || runId.trim().length === 0 || runId.length > 256)) {
    fail('CSV_RUN_ID_INVALID', 'runId must be a non-empty string of at most 256 characters when provided.');
  }
  return {
    schema: PROCESS_EVENT_LOG_SCHEMA,
    ...(runId ? { runId } : {}),
    source: {
      adapterSchema: PROCESS_CSV_ADAPTER_SCHEMA,
      format: 'csv',
      delimiter: options.delimiter || 'comma',
      mappedColumns: {
        caseId: headers[columns.caseId],
        activity: headers[columns.activity],
        timestamp: headers[columns.timestamp],
        ...(columns.eventId === null ? {} : { eventId: headers[columns.eventId] }),
        ...(columns.sequence === null ? {} : { sequence: headers[columns.sequence] })
      }
    },
    extraction: {
      status: 'extracted',
      structurallyValid: true,
      inputRowCount: rows.length - 1,
      eventCount: events.length,
      invalidRowShapeCount: 0,
      timestampPolicy: 'preserve-source-value; explicit-timezone-validation-occurs-in-process-analysis'
    },
    events
  };
}

export async function readProcessCsvTextFile(filePath) {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) fail('CSV_PATH_REQUIRED', 'A non-empty CSV input path is required.');
  const resolved = path.resolve(filePath);
  let handle;
  try {
    const pathInfo = await lstat(resolved);
    if (pathInfo.isSymbolicLink() || !pathInfo.isFile()) fail('CSV_INPUT_NOT_REGULAR_FILE', `CSV input must be a regular, non-symlink file: ${resolved}`);
    handle = await open(resolved, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const info = await handle.stat();
    if (!info.isFile()) fail('CSV_INPUT_NOT_REGULAR_FILE', `CSV input must be a regular, non-symlink file: ${resolved}`);
    if (info.size > MAX_PROCESS_CSV_BYTES) {
      fail('CSV_SIZE_LIMIT_EXCEEDED', `CSV exceeds ${MAX_PROCESS_CSV_BYTES} bytes.`, { actual: info.size, limit: MAX_PROCESS_CSV_BYTES });
    }
    const bytes = await handle.readFile();
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      fail('CSV_ENCODING_INVALID', 'CSV input is not valid UTF-8. Convert it to UTF-8 explicitly; WITNESS will not guess a legacy encoding.');
    }
    return { text, byteLength: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (error) {
    if (error instanceof ProcessCsvAdapterError) throw error;
    fail('CSV_READ_FAILED', `Could not safely read CSV at ${resolved}: ${error.message}`);
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function readProcessCsvEventLog(filePath, options = {}) {
  const { text } = await readProcessCsvTextFile(filePath);
  return parseProcessCsv(text, options);
}
