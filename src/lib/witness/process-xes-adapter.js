import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { MAX_PROCESS_CASES, MAX_PROCESS_EVENTS, PROCESS_EVENT_LOG_SCHEMA } from './process-mining.js';

export const PROCESS_XES_ADAPTER_SCHEMA = 'witness-process-xes-adapter.v1';
export const MAX_PROCESS_XES_BYTES = 100 * 1024 * 1024;
export const MAX_XES_XML_DEPTH = 256;
export const MAX_XES_ATTRIBUTES_PER_TAG = 1_000;
const DEFAULT_CASE_ID_KEY = 'concept:name';
const DEFAULT_ACTIVITY_KEY = 'concept:name';
const DEFAULT_TIMESTAMP_KEY = 'time:timestamp';
const DEFAULT_EVENT_ID_KEY = 'identity:id';
const DEFAULT_SEQUENCE_KEY = 'witness:sequence';

export class ProcessXesAdapterError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessXesAdapterError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessXesAdapterError(code, message, details);
}

function isXmlCodePointValid(codePoint) {
  return codePoint === 0x9 || codePoint === 0xA || codePoint === 0xD
    || (codePoint >= 0x20 && codePoint <= 0xD7FF)
    || (codePoint >= 0xE000 && codePoint <= 0xFFFD)
    || (codePoint >= 0x10000 && codePoint <= 0x10FFFF);
}

function decodeXmlAttribute(value, offset) {
  if (value.includes('<')) {
    fail('XES_ATTRIBUTE_LT_FORBIDDEN', `Literal < is forbidden inside an XML attribute value at character offset ${offset}; use &lt; instead.`);
  }
  if (/&(?!(?:[^;]+;))/.test(value)) {
    fail('XES_ENTITY_MALFORMED', `Malformed or unescaped XML entity at character offset ${offset}.`);
  }
  return value.replace(/&([^;]+);/g, (_whole, entity) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    let codePoint;
    if (/^#\d+$/.test(entity)) codePoint = Number(entity.slice(1));
    else if (/^#x[0-9a-f]+$/i.test(entity)) codePoint = Number.parseInt(entity.slice(2), 16);
    else fail('XES_ENTITY_UNSUPPORTED', `Unsupported XML entity at character offset ${offset}. Only predefined and numeric XML entities are allowed.`);
    if (!Number.isSafeInteger(codePoint) || !isXmlCodePointValid(codePoint)) {
      fail('XES_ENTITY_INVALID', `Invalid XML character reference at character offset ${offset}.`);
    }
    return String.fromCodePoint(codePoint);
  });
}

function scanTagEnd(xml, start) {
  let quote = null;
  for (let index = start; index < xml.length; index += 1) {
    const char = xml[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return index;
    }
  }
  fail('XES_TAG_UNTERMINATED', `XML tag starting at character offset ${start - 1} is not terminated.`);
}

function parseTagBody(body, offset) {
  let text = body.trim();
  if (!text) fail('XES_TAG_EMPTY', `Empty XML tag at character offset ${offset}.`);
  let closing = false;
  if (text.startsWith('/')) {
    closing = true;
    text = text.slice(1).trimStart();
  }
  let selfClosing = false;
  if (!closing && text.endsWith('/')) {
    selfClosing = true;
    text = text.slice(0, -1).trimEnd();
  }
  const nameMatch = text.match(/^([A-Za-z_][A-Za-z0-9_.:-]*)/);
  if (!nameMatch) fail('XES_TAG_NAME_INVALID', `Invalid XML tag name at character offset ${offset}.`);
  const name = nameMatch[1];
  let index = name.length;
  const attributes = Object.create(null);
  while (index < text.length) {
    while (/\s/.test(text[index] ?? '')) index += 1;
    if (index >= text.length) break;
    const attrMatch = text.slice(index).match(/^([A-Za-z_][A-Za-z0-9_.:-]*)/);
    if (!attrMatch) fail('XES_ATTRIBUTE_INVALID', `Invalid XML attribute at character offset ${offset + index}.`);
    const key = attrMatch[1];
    index += key.length;
    while (/\s/.test(text[index] ?? '')) index += 1;
    if (text[index] !== '=') fail('XES_ATTRIBUTE_EQUALS_REQUIRED', `XML attribute ${key} has no equals sign.`);
    index += 1;
    while (/\s/.test(text[index] ?? '')) index += 1;
    const quote = text[index];
    if (quote !== '"' && quote !== "'") fail('XES_ATTRIBUTE_QUOTE_REQUIRED', `XML attribute ${key} must use quoted content.`);
    index += 1;
    const valueStart = index;
    while (index < text.length && text[index] !== quote) index += 1;
    if (index >= text.length) fail('XES_ATTRIBUTE_UNTERMINATED', `XML attribute ${key} is not terminated.`);
    const decoded = decodeXmlAttribute(text.slice(valueStart, index), offset + valueStart);
    index += 1;
    if (Object.hasOwn(attributes, key)) fail('XES_ATTRIBUTE_DUPLICATE', `XML tag ${name} contains duplicate attribute ${key}.`);
    if (Object.keys(attributes).length >= MAX_XES_ATTRIBUTES_PER_TAG) {
      fail('XES_ATTRIBUTE_COUNT_LIMIT_EXCEEDED', `XML tag ${name} exceeds ${MAX_XES_ATTRIBUTES_PER_TAG} attributes.`, { limit: MAX_XES_ATTRIBUTES_PER_TAG });
    }
    attributes[key] = decoded;
  }
  if (closing && selfClosing) fail('XES_CLOSING_TAG_SELF_CLOSING', 'Closing XML tags cannot be self-closing.');
  if (closing && Object.keys(attributes).length) fail('XES_CLOSING_TAG_ATTRIBUTES', 'Closing XML tags cannot contain attributes.');
  return { name, closing, selfClosing, attributes };
}

function typedValue(tag, raw) {
  if (typeof raw !== 'string') return null;
  if (tag === 'int') {
    if (!/^-?\d+$/.test(raw)) return raw;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) ? parsed : raw;
  }
  if (tag === 'float') {
    if (!raw.trim()) return raw;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : raw;
  }
  if (tag === 'boolean') {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return raw;
  }
  return raw;
}

function assignAttribute(context, tag, attributes, options, state) {
  const key = attributes.key;
  if (typeof key !== 'string' || !key) fail('XES_ATTRIBUTE_KEY_REQUIRED', `XES ${tag} attribute is missing its key.`);
  if (typeof attributes.value !== 'string') fail('XES_ATTRIBUTE_VALUE_REQUIRED', `XES ${tag} attribute ${key} is missing its value.`);
  if (Object.hasOwn(context.attributes, key)) {
    state.duplicateAttributeCount += 1;
    if ((context === state.currentTrace && key === options.caseIdKey)
      || (context === state.currentEvent && [options.activityKey, options.timestampKey, options.eventIdKey, options.sequenceKey].includes(key))) {
      state.ambiguousCoreAttributeCount += 1;
    }
    context.duplicateKeys.add(key);
    context.attributes[key] = null;
    context.raw[key] = null;
  } else {
    context.attributes[key] = typedValue(tag, attributes.value);
    // Identifiers keep their exact source text: an <int> case id "042" must not become 42.
    context.raw[key] = attributes.value;
  }
  if (context === state.currentTrace && key === options.caseIdKey && context.duplicateKeys.has(key)) context.caseId = null;
  if (context === state.currentEvent && key === options.activityKey && context.duplicateKeys.has(key)) context.activity = null;
}

const XES_ATTRIBUTE_TAGS = new Set(['string', 'date', 'int', 'float', 'boolean', 'id']);
const MAX_XES_LOG_ATTRIBUTES = 1_000;
const MAX_IGNORED_ELEMENT_KINDS = 100;

// Extensions, globals, classifiers, lists, containers and nested meta-attributes
// are outside the imported subset. They are counted per parent/element so the
// loss is visible instead of silent.
function countIgnored(state, label) {
  let key = label.slice(0, 64);
  if (!state.ignored.has(key) && state.ignored.size >= MAX_IGNORED_ELEMENT_KINDS) key = '(other)';
  state.ignored.set(key, (state.ignored.get(key) ?? 0) + 1);
}

function assignLogAttribute(tag, attributes, state) {
  const key = attributes.key;
  if (typeof key !== 'string' || !key) fail('XES_ATTRIBUTE_KEY_REQUIRED', `XES log ${tag} attribute is missing its key.`);
  if (typeof attributes.value !== 'string') fail('XES_ATTRIBUTE_VALUE_REQUIRED', `XES log attribute ${key} is missing its value.`);
  if (Object.hasOwn(state.logAttributes, key)) {
    state.duplicateAttributeCount += 1;
    state.logAttributes[key] = null;
    return;
  }
  if (Object.keys(state.logAttributes).length >= MAX_XES_LOG_ATTRIBUTES) {
    fail('XES_LOG_ATTRIBUTE_LIMIT_EXCEEDED', `XES log declares more than ${MAX_XES_LOG_ATTRIBUTES} log-level attributes.`, { limit: MAX_XES_LOG_ATTRIBUTES });
  }
  state.logAttributes[key] = typedValue(tag, attributes.value);
}

function validateOptions(options) {
  for (const [name, value] of Object.entries({
    caseIdKey: options.caseIdKey ?? DEFAULT_CASE_ID_KEY,
    activityKey: options.activityKey ?? DEFAULT_ACTIVITY_KEY,
    timestampKey: options.timestampKey ?? DEFAULT_TIMESTAMP_KEY,
    eventIdKey: options.eventIdKey ?? DEFAULT_EVENT_ID_KEY,
    sequenceKey: options.sequenceKey ?? DEFAULT_SEQUENCE_KEY
  })) {
    if (typeof value !== 'string' || value.length === 0 || value.length > 256) {
      fail('XES_MAPPING_INVALID', `${name} must be a non-empty key of at most 256 characters.`);
    }
  }
  const eventKeys = [
    options.activityKey ?? DEFAULT_ACTIVITY_KEY,
    options.timestampKey ?? DEFAULT_TIMESTAMP_KEY,
    options.eventIdKey ?? DEFAULT_EVENT_ID_KEY,
    options.sequenceKey ?? DEFAULT_SEQUENCE_KEY
  ];
  if (new Set(eventKeys).size !== eventKeys.length) {
    fail('XES_MAPPING_COLLISION', 'activityKey, timestampKey, eventIdKey and sequenceKey must be distinct because they share event scope.');
  }
  if (!Number.isSafeInteger(options.maxEvents ?? MAX_PROCESS_EVENTS) || (options.maxEvents ?? MAX_PROCESS_EVENTS) < 0 || (options.maxEvents ?? MAX_PROCESS_EVENTS) > MAX_PROCESS_EVENTS) {
    fail('XES_EVENT_LIMIT_INVALID', `maxEvents must be between 0 and ${MAX_PROCESS_EVENTS}.`);
  }
  if (!Number.isSafeInteger(options.maxTraces ?? MAX_PROCESS_CASES) || (options.maxTraces ?? MAX_PROCESS_CASES) < 0 || (options.maxTraces ?? MAX_PROCESS_CASES) > MAX_PROCESS_CASES) {
    fail('XES_TRACE_LIMIT_INVALID', `maxTraces must be between 0 and ${MAX_PROCESS_CASES}.`);
  }
  return {
    caseIdKey: options.caseIdKey ?? DEFAULT_CASE_ID_KEY,
    activityKey: options.activityKey ?? DEFAULT_ACTIVITY_KEY,
    timestampKey: options.timestampKey ?? DEFAULT_TIMESTAMP_KEY,
    eventIdKey: options.eventIdKey ?? DEFAULT_EVENT_ID_KEY,
    sequenceKey: options.sequenceKey ?? DEFAULT_SEQUENCE_KEY,
    runId: options.runId,
    maxEvents: options.maxEvents ?? MAX_PROCESS_EVENTS,
    maxTraces: options.maxTraces ?? MAX_PROCESS_CASES
  };
}

/**
 * Parse the XES XML subset needed for process mining without resolving external
 * entities or allowing DTDs. Core fields are mapped using XES convention keys;
 * absent or duplicate core attributes are preserved as invalid values so the
 * downstream analyzer can mark the event log non-comparable.
 */
export function parseProcessXes(xml, sourceOptions = {}) {
  if (typeof xml !== 'string') fail('XES_INPUT_INVALID', 'XES input must be a string.');
  const byteLength = Buffer.byteLength(xml, 'utf8');
  if (byteLength > MAX_PROCESS_XES_BYTES) fail('XES_SIZE_LIMIT_EXCEEDED', `XES input exceeds ${MAX_PROCESS_XES_BYTES} bytes.`, { actual: byteLength, limit: MAX_PROCESS_XES_BYTES });
  const options = validateOptions(sourceOptions);
  if (options.runId !== undefined && (typeof options.runId !== 'string' || !options.runId.trim() || options.runId.length > 256)) {
    fail('XES_RUN_ID_INVALID', 'runId must be a non-empty string of at most 256 characters when provided.');
  }

  const state = {
    stack: [], currentTrace: null, currentEvent: null,
    events: [], traceCount: 0, duplicateAttributeCount: 0, ambiguousCoreAttributeCount: 0,
    rootSeen: false, rootClosed: false, textBytes: 0,
    ignored: new Map(), logAttributes: Object.create(null)
  };
  let cursor = 0;
  while (cursor < xml.length) {
    const open = xml.indexOf('<', cursor);
    if (open < 0) {
      if (xml.slice(cursor).trim()) fail('XES_TEXT_UNEXPECTED', 'Unexpected text appears outside XML tags. XES attribute values must be expressed as attributes.');
      break;
    }
    if (xml.slice(cursor, open).trim()) fail('XES_TEXT_UNEXPECTED', `Unexpected text appears before character offset ${open}.`);
    if (xml.startsWith('<!--', open)) {
      const end = xml.indexOf('-->', open + 4);
      if (end < 0) fail('XES_COMMENT_UNTERMINATED', 'XES contains an unterminated XML comment.');
      cursor = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const end = xml.indexOf(']]>', open + 9);
      if (end < 0) fail('XES_CDATA_UNTERMINATED', 'XES contains an unterminated CDATA section.');
      if (xml.slice(open + 9, end).trim()) fail('XES_CDATA_UNSUPPORTED', 'Non-empty CDATA is not part of the supported XES attribute subset.');
      cursor = end + 3;
      continue;
    }
    if (xml.startsWith('<?', open)) {
      const end = xml.indexOf('?>', open + 2);
      if (end < 0) fail('XES_PROCESSING_INSTRUCTION_UNTERMINATED', 'XES contains an unterminated processing instruction.');
      cursor = end + 2;
      continue;
    }
    if (xml.startsWith('<!', open)) {
      if (/^<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml.slice(open, Math.min(xml.length, open + 80)))) {
        fail('XES_DTD_FORBIDDEN', 'XES DTDs and entity declarations are forbidden; external XML entities are never resolved.');
      }
      fail('XES_DECLARATION_UNSUPPORTED', 'XML declarations other than the XML prolog, comments and empty CDATA are unsupported.');
    }

    const close = scanTagEnd(xml, open + 1);
    const tag = parseTagBody(xml.slice(open + 1, close), open + 1);
    const parent = state.stack.at(-1) ?? null;

    if (tag.closing) {
      if (state.stack.at(-1) !== tag.name) fail('XES_TAG_MISMATCH', `Unexpected closing tag </${tag.name}>; expected </${state.stack.at(-1) ?? 'none'}>.`);
      if (tag.name === 'event') {
        if (!state.currentTrace || !state.currentEvent) fail('XES_EVENT_CONTEXT_INVALID', 'XES event closed without an active trace and event.');
        if (state.events.length >= options.maxEvents) fail('XES_EVENT_LIMIT_EXCEEDED', `XES contains more than ${options.maxEvents} events.`, { limit: options.maxEvents });
        const attrs = state.currentEvent.attributes;
        const raw = state.currentEvent.raw;
        const event = {
          caseId: state.currentTrace.caseId ?? null,
          activity: state.currentEvent.duplicateKeys.has(options.activityKey) ? null : (raw[options.activityKey] ?? null),
          timestamp: state.currentEvent.duplicateKeys.has(options.timestampKey) ? null : (attrs[options.timestampKey] ?? null)
        };
        const eventId = raw[options.eventIdKey];
        if (eventId !== undefined && eventId !== null) event.eventId = eventId;
        const sequence = attrs[options.sequenceKey];
        if (sequence !== undefined && sequence !== null) event.sequence = sequence;
        const core = new Set([options.activityKey, options.timestampKey, options.eventIdKey, options.sequenceKey]);
        const extra = Object.create(null);
        for (const [key, value] of Object.entries(attrs)) if (!core.has(key)) extra[key] = value;
        if (Object.keys(extra).length) event.attributes = extra;
        state.events.push(event);
        state.currentEvent = null;
        state.currentTrace.events += 1;
      } else if (tag.name === 'trace') {
        if (!state.currentTrace) fail('XES_TRACE_CONTEXT_INVALID', 'XES trace closed without an active trace.');
        state.currentTrace = null;
      } else if (tag.name === 'log') {
        if (state.stack.length !== 1) fail('XES_LOG_NESTING_INVALID', 'XES log root closed while nested XML elements remain open.');
        state.rootClosed = true;
      }
      state.stack.pop();
      cursor = close + 1;
      continue;
    }

    if (state.rootClosed) fail('XES_AFTER_ROOT', 'Content appears after the XES root element.');
    if (!state.rootSeen) {
      if (tag.name !== 'log' || parent !== null) fail('XES_ROOT_INVALID', 'XES document root must be a single <log> element.');
      state.rootSeen = true;
    } else if (parent === null) {
      fail('XES_MULTIPLE_ROOTS', 'XES contains more than one root element.');
    }

    if (tag.name === 'trace') {
      if (parent !== 'log' || state.currentTrace || state.currentEvent) fail('XES_TRACE_NESTING_INVALID', 'XES traces must be direct children of <log>.');
      if (state.traceCount >= options.maxTraces) fail('XES_TRACE_LIMIT_EXCEEDED', `XES contains more than ${options.maxTraces} traces.`, { limit: options.maxTraces });
      state.traceCount += 1;
      state.currentTrace = { attributes: Object.create(null), raw: Object.create(null), duplicateKeys: new Set(), caseId: null, events: 0 };
    } else if (tag.name === 'event') {
      if (parent !== 'trace' || !state.currentTrace || state.currentEvent) fail('XES_EVENT_NESTING_INVALID', 'XES events must be direct children of a <trace>.');
      state.currentEvent = { attributes: Object.create(null), raw: Object.create(null), duplicateKeys: new Set() };
    } else if (XES_ATTRIBUTE_TAGS.has(tag.name) && (parent === 'trace' || parent === 'event')) {
      const context = parent === 'trace' ? state.currentTrace : state.currentEvent;
      if (!context) fail('XES_ATTRIBUTE_CONTEXT_INVALID', 'XES attribute has no valid trace or event context.');
      assignAttribute(context, tag.name, tag.attributes, options, state);
      if (parent === 'trace' && tag.attributes.key === options.caseIdKey) {
        context.caseId = context.duplicateKeys.has(options.caseIdKey) ? null : context.raw[options.caseIdKey];
      }
    } else if (XES_ATTRIBUTE_TAGS.has(tag.name) && parent === 'log') {
      assignLogAttribute(tag.name, tag.attributes, state);
    } else if (tag.name !== 'log') {
      countIgnored(state, `${parent ?? 'root'}/${tag.name}`);
    }

    if (!tag.selfClosing) {
      if (state.stack.length >= MAX_XES_XML_DEPTH) fail('XES_XML_DEPTH_EXCEEDED', `XES XML nesting depth exceeds ${MAX_XES_XML_DEPTH}.`, { limit: MAX_XES_XML_DEPTH });
      state.stack.push(tag.name);
    }
    else if (tag.name === 'event') {
      fail('XES_EMPTY_EVENT_UNSUPPORTED', 'Self-closing <event/> elements cannot contain the required process event fields.');
    } else if (tag.name === 'trace') {
      state.currentTrace = null;
    }
    cursor = close + 1;
  }

  if (!state.rootSeen || !state.rootClosed || state.stack.length !== 0) fail('XES_DOCUMENT_INCOMPLETE', 'XES XML document is incomplete or has no closed <log> root.');
  if (state.currentEvent || state.currentTrace) fail('XES_CONTEXT_UNCLOSED', 'XES contains an unclosed trace or event.');

  const ignoredElements = [...state.ignored]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([element, count]) => ({ element, count }));
  // A file exported by WITNESS declares the label policy of its activities, so a
  // round trip stays comparable with analyses of the original log (see PM-01).
  const declaredPolicy = state.logAttributes['witness:activityLabelPolicy'];
  // An explicit --run-id wins; otherwise a WITNESS-exported file keeps its run identity.
  const declaredRunId = state.logAttributes['witness:runId'];
  const runId = options.runId
    ?? (typeof declaredRunId === 'string' && declaredRunId.trim() && declaredRunId.length <= 256 ? declaredRunId : undefined);
  return {
    schema: PROCESS_EVENT_LOG_SCHEMA,
    ...(runId ? { runId } : {}),
    source: {
      adapterSchema: PROCESS_XES_ADAPTER_SCHEMA,
      format: 'xes',
      logAttributes: state.logAttributes,
      ...(typeof declaredPolicy === 'string' && declaredPolicy.trim() && declaredPolicy.length <= 256 ? { activityLabelPolicy: declaredPolicy } : {}),
      xesConventionMappings: {
        caseId: { key: options.caseIdKey, scope: 'trace' },
        activity: { key: options.activityKey, scope: 'event' },
        timestamp: { key: options.timestampKey, scope: 'event' },
        eventId: { key: options.eventIdKey, scope: 'event', optional: true },
        sequence: { key: options.sequenceKey, scope: 'event', optional: true }
      }
    },
    extraction: {
      status: state.ambiguousCoreAttributeCount > 0 ? 'incomplete' : 'extracted',
      structurallyValid: true,
      traceCount: state.traceCount,
      eventCount: state.events.length,
      missingCaseIdCount: state.events.filter((event) => !event.caseId).length,
      missingActivityCount: state.events.filter((event) => !event.activity).length,
      missingTimestampCount: state.events.filter((event) => !event.timestamp).length,
      duplicateAttributeCount: state.duplicateAttributeCount,
      ambiguousCoreAttributeCount: state.ambiguousCoreAttributeCount,
      ignoredElementCount: ignoredElements.reduce((sum, item) => sum + item.count, 0),
      ignoredElements,
      unsupportedContentPolicy: 'extensions, globals (default values are not applied), classifiers, lists, containers and nested meta-attributes are not imported; see ignoredElements',
      timestampPolicy: 'preserve-source-value; explicit-timezone-validation-occurs-in-process-analysis',
      orderingPolicy: 'source sequence only when explicitly supplied; equal-time order without unique sequences is non-comparable'
    },
    events: state.events
  };
}

export async function readProcessXesEventLog(filePath, options = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) fail('XES_PATH_REQUIRED', 'A non-empty XES input path is required.');
  const resolved = path.resolve(filePath);
  let info;
  try {
    info = await lstat(resolved);
  } catch (error) {
    fail('XES_READ_FAILED', `Could not inspect XES input at ${resolved}: ${error.message}`);
  }
  if (info.isSymbolicLink() || !info.isFile()) fail('XES_INPUT_NOT_REGULAR_FILE', 'XES input must be a regular, non-symlink file.');
  if (info.size > MAX_PROCESS_XES_BYTES) fail('XES_SIZE_LIMIT_EXCEEDED', `XES input exceeds ${MAX_PROCESS_XES_BYTES} bytes.`, { actual: info.size, limit: MAX_PROCESS_XES_BYTES });
  let xml;
  try {
    xml = await readFile(resolved, 'utf8');
  } catch (error) {
    fail('XES_READ_FAILED', `Could not read XES input at ${resolved}: ${error.message}`);
  }
  return parseProcessXes(xml, options);
}

function escapeXmlAttribute(value, where) {
  const text = String(value);
  for (const char of text) {
    if (!isXmlCodePointValid(char.codePointAt(0))) {
      fail('XES_EXPORT_CHARACTER_INVALID', `${where} contains a character that XML 1.0 cannot represent.`);
    }
  }
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function xesAttribute(key, value, where, report) {
  const k = escapeXmlAttribute(key, `${where} key`);
  if (typeof value === 'string') return `<string key="${k}" value="${escapeXmlAttribute(value, `${where} ${key}`)}"/>`;
  if (typeof value === 'boolean') return `<boolean key="${k}" value="${value}"/>`;
  if (Number.isSafeInteger(value)) return `<int key="${k}" value="${value}"/>`;
  if (typeof value === 'number' && Number.isFinite(value)) return `<float key="${k}" value="${value}"/>`;
  // Nulls, objects and arrays have no lossless flat XES form; they are counted, not hidden.
  report.skippedAttributeCount += 1;
  report.skippedAttributeKeys.add(String(key).slice(0, 128));
  return null;
}

/**
 * Serialize a witness-process-event-log.v1 to the XES subset that
 * parseProcessXes reads back: one trace per case in first-appearance order,
 * concept:name / time:timestamp / identity:id / witness:sequence as core keys,
 * and flat string, boolean, int and float event attributes. Events missing a
 * case id, activity or timestamp are refused rather than written partially.
 */
export function serializeProcessXes(eventLog) {
  if (eventLog === null || typeof eventLog !== 'object' || Array.isArray(eventLog)) fail('XES_EXPORT_INPUT_INVALID', 'Event log must be a JSON object.');
  if (eventLog.schema !== PROCESS_EVENT_LOG_SCHEMA) fail('XES_EXPORT_SCHEMA_INVALID', `Expected ${PROCESS_EVENT_LOG_SCHEMA}.`);
  if (!Array.isArray(eventLog.events)) fail('XES_EXPORT_EVENTS_INVALID', 'Event log must contain an events array.');
  if (eventLog.events.length > MAX_PROCESS_EVENTS) fail('XES_EXPORT_EVENT_LIMIT_EXCEEDED', `Event log has more than ${MAX_PROCESS_EVENTS} events.`, { limit: MAX_PROCESS_EVENTS });

  const report = { skippedAttributeCount: 0, skippedAttributeKeys: new Set(), droppedEventFields: new Set() };
  const exportedEventFields = new Set(['caseId', 'activity', 'timestamp', 'eventId', 'sequence', 'attributes']);
  const traces = new Map();
  eventLog.events.forEach((event, index) => {
    const valid = (value) => typeof value === 'string' && value.length > 0;
    if (event === null || typeof event !== 'object' || !valid(event.caseId) || !valid(event.activity) || !valid(event.timestamp)) {
      fail('XES_EXPORT_EVENT_INVALID', `Event at index ${index} needs string caseId, activity and timestamp to be exported.`, { eventIndex: index });
    }
    // Fields such as WITNESS sourceRef have no XES representation; name them in the report.
    for (const key of Object.keys(event)) if (!exportedEventFields.has(key)) report.droppedEventFields.add(key.slice(0, 128));
    if (!traces.has(event.caseId)) {
      if (traces.size >= MAX_PROCESS_CASES) fail('XES_EXPORT_TRACE_LIMIT_EXCEEDED', `Event log has more than ${MAX_PROCESS_CASES} cases.`, { limit: MAX_PROCESS_CASES });
      traces.set(event.caseId, []);
    }
    traces.get(event.caseId).push({ event, index });
  });

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<log xes.version="2.0" xmlns="http://www.xes-standard.org/">',
    '  <extension name="Concept" prefix="concept" uri="http://www.xes-standard.org/concept.xesext"/>',
    '  <extension name="Time" prefix="time" uri="http://www.xes-standard.org/time.xesext"/>',
    '  <extension name="Identity" prefix="identity" uri="http://www.xes-standard.org/identity.xesext"/>'
  ];
  if (typeof eventLog.runId === 'string' && eventLog.runId) lines.push(`  ${xesAttribute('witness:runId', eventLog.runId, 'log', report)}`);
  const policy = eventLog.source?.activityLabelPolicy;
  if (typeof policy === 'string' && policy) lines.push(`  ${xesAttribute('witness:activityLabelPolicy', policy, 'log', report)}`);
  for (const [caseId, entries] of traces) {
    lines.push('  <trace>', `    ${xesAttribute(DEFAULT_CASE_ID_KEY, caseId, 'trace', report)}`);
    for (const { event, index } of entries) {
      const where = `events[${index}]`;
      lines.push('    <event>',
        `      ${xesAttribute(DEFAULT_ACTIVITY_KEY, event.activity, where, report)}`,
        `      <date key="${DEFAULT_TIMESTAMP_KEY}" value="${escapeXmlAttribute(event.timestamp, `${where} timestamp`)}"/>`);
      if (event.eventId !== undefined && event.eventId !== null) lines.push(`      <string key="${DEFAULT_EVENT_ID_KEY}" value="${escapeXmlAttribute(event.eventId, `${where} eventId`)}"/>`);
      if (Number.isSafeInteger(event.sequence)) lines.push(`      <int key="${DEFAULT_SEQUENCE_KEY}" value="${event.sequence}"/>`);
      const core = new Set([DEFAULT_ACTIVITY_KEY, DEFAULT_TIMESTAMP_KEY, DEFAULT_EVENT_ID_KEY, DEFAULT_SEQUENCE_KEY]);
      const attributes = event.attributes && typeof event.attributes === 'object' && !Array.isArray(event.attributes) ? event.attributes : {};
      for (const key of Object.keys(attributes).sort()) {
        if (core.has(key)) continue;
        const line = xesAttribute(key, attributes[key], where, report);
        if (line) lines.push(`      ${line}`);
      }
      lines.push('    </event>');
    }
    lines.push('  </trace>');
  }
  lines.push('</log>', '');
  const xml = lines.join('\n');
  const bytes = Buffer.byteLength(xml, 'utf8');
  if (bytes > MAX_PROCESS_XES_BYTES) fail('XES_EXPORT_SIZE_LIMIT_EXCEEDED', `Exported XES would exceed ${MAX_PROCESS_XES_BYTES} bytes.`, { actual: bytes, limit: MAX_PROCESS_XES_BYTES });
  return {
    xml,
    report: {
      format: 'xes',
      exportedEventCount: eventLog.events.length,
      traceCount: traces.size,
      bytes,
      skippedAttributeCount: report.skippedAttributeCount,
      skippedAttributeKeys: [...report.skippedAttributeKeys].sort(),
      droppedEventFields: [...report.droppedEventFields].sort()
    }
  };
}
