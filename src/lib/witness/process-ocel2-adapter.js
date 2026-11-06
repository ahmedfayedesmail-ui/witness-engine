import { constants as fsConstants } from 'node:fs';
import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { PROCESS_EVENT_LOG_SCHEMA, MAX_PROCESS_EVENTS } from './process-mining.js';

export const PROCESS_OCEL2_ADAPTER_SCHEMA = 'witness-process-ocel2-adapter.v1';
export const PROCESS_OCEL2_ANALYSIS_SCHEMA = 'witness-process-ocel2-analysis.v1';
export const MAX_OCEL_OBJECTS = 250_000;
export const MAX_OCEL_RELATIONSHIPS = 1_000_000;
export const MAX_OCEL_TYPES = 10_000;
export const MAX_OCEL_ATTRIBUTES = 1_000_000;
export const MAX_OCEL2_JSON_BYTES = 100 * 1024 * 1024;

export class ProcessOcel2Error extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessOcel2Error';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessOcel2Error(code, message, details);
}

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validId(value) { return typeof value === 'string' && value.trim().length > 0 && value.length <= 512; }
function timezoneTimestamp(value) {
  if (typeof value !== 'string') return false;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|([+-])([01]\d|2[0-3]):([0-5]\d))$/);
  if (!match) return false;
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day > days) return false;
  return Number.isFinite(Date.parse(value));
}
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function shortHash(value) { return createHash('sha256').update(stableJson(value)).digest('hex').slice(0, 24); }
function countAttribute(state, itemPath) {
  state.attributeCount += 1;
  if (state.attributeCount > state.maxAttributes) {
    fail('OCEL2_ATTRIBUTE_LIMIT_EXCEEDED', `OCEL input exceeds ${state.maxAttributes} attribute definitions/values.`, { limit: state.maxAttributes, hardLimit: MAX_OCEL_ATTRIBUTES, path: itemPath });
  }
}
function issue(state, code, path, message) {
  state.issueCount += 1;
  state.codes.add(code);
  if (state.issues.length < 100) state.issues.push({ code, path, message });
}
function assertArrayField(value, name, { min = 0, max = Infinity } = {}) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    fail('OCEL2_ARRAY_INVALID', `${name} must be an array with between ${min} and ${max} entries.`, { field: name, actual: Array.isArray(value) ? value.length : null });
  }
}
const ATTRIBUTE_TYPES = new Set(['string', 'time', 'integer', 'float', 'boolean']);
function validateTypeDefinitions(items, path, state) {
  const byName = new Map();
  if (items === undefined) return byName;
  if (!Array.isArray(items)) fail('OCEL2_ATTRIBUTE_DEFINITIONS_INVALID', `${path} must be an array when supplied.`);
  for (let index = 0; index < items.length; index += 1) {
    countAttribute(state, `${path}[${index}]`);
    const definition = items[index];
    if (!isRecord(definition) || !validId(definition.name) || typeof definition.type !== 'string') {
      fail('OCEL2_ATTRIBUTE_DEFINITION_INVALID', `${path}[${index}] requires a non-empty name and a type.`);
    }
    if (!ATTRIBUTE_TYPES.has(definition.type)) fail('OCEL2_ATTRIBUTE_TYPE_UNSUPPORTED', `${path}[${index}] has unsupported type ${definition.type}.`);
    if (byName.has(definition.name)) fail('OCEL2_ATTRIBUTE_DEFINITION_DUPLICATE', `${path} declares ${definition.name} more than once.`);
    byName.set(definition.name, definition.type);
  }
  return byName;
}
function validateInstanceAttributes(attributes, definitions, path, state) {
  for (let index = 0; index < attributes.length; index += 1) {
    const attribute = attributes[index];
    const declaredType = definitions.get(attribute.name);
    if (!declaredType) {
      issue(state, 'ATTRIBUTE_NOT_DECLARED', `${path}[${index}]`, `Attribute ${attribute.name} is not declared for this event/object type.`);
      continue;
    }
    let valid = false;
    if (declaredType === 'string') valid = typeof attribute.value === 'string';
    else if (declaredType === 'time') valid = timezoneTimestamp(attribute.value);
    else if (declaredType === 'integer') valid = Number.isSafeInteger(attribute.value);
    else if (declaredType === 'float') valid = typeof attribute.value === 'number' && Number.isFinite(attribute.value);
    else if (declaredType === 'boolean') valid = typeof attribute.value === 'boolean';
    if (!valid) issue(state, 'ATTRIBUTE_VALUE_TYPE_MISMATCH', `${path}[${index}]`, `Attribute ${attribute.name} does not conform to declared type ${declaredType}.`);
    if (attribute.time !== undefined && !timezoneTimestamp(attribute.time)) {
      issue(state, 'ATTRIBUTE_TIMESTAMP_INVALID', `${path}[${index}].time`, 'Attribute change time must be ISO-8601 with an explicit timezone.');
    }
  }
}

function validateAttributeList(list, path, state, { allowTemporalDuplicates = false } = {}) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    issue(state, 'ATTRIBUTES_NOT_ARRAY', path, 'Optional attributes must be an array.');
    return [];
  }
  const seen = new Set();
  const seenTemporalVersions = new Set();
  const result = [];
  for (let i = 0; i < list.length; i += 1) {
    countAttribute(state, `${path}[${i}]`);
    const attr = list[i];
    if (!isRecord(attr) || typeof attr.name !== 'string' || !attr.name || !Object.hasOwn(attr, 'value')) {
      issue(state, 'ATTRIBUTE_INVALID', `${path}[${i}]`, 'Attribute requires a non-empty name and a value.');
      continue;
    }
    if (seen.has(attr.name)) {
      const temporalKey = typeof attr.time === 'string' ? `${attr.name}\u0000${attr.time}` : null;
      const temporalValid = allowTemporalDuplicates && temporalKey !== null && timezoneTimestamp(attr.time);
      if (!temporalValid || seenTemporalVersions.has(temporalKey)) {
        issue(state, 'ATTRIBUTE_DUPLICATE', `${path}[${i}]`, `Attribute ${attr.name} is duplicated without a unique valid object-state timestamp.`);
      }
      if (temporalKey !== null) seenTemporalVersions.add(temporalKey);
    } else if (typeof attr.time === 'string') {
      seenTemporalVersions.add(`${attr.name}\u0000${attr.time}`);
    }
    seen.add(attr.name);
    result.push({ name: attr.name, value: attr.value, ...(typeof attr.time === 'string' ? { time: attr.time } : {}) });
  }
  return result;
}

/**
 * Validate and summarize the official OCEL 2.0 JSON shape (eventTypes,
 * objectTypes, events, objects). This adapter preserves object-centric
 * relationships; it only flattens to case-centric events when an explicit
 * object type is supplied, because choosing a case notion is semantic.
 */
export function importOcel2Json(input, { caseObjectType = null, runId = undefined, maxEvents = MAX_PROCESS_EVENTS, maxObjects = MAX_OCEL_OBJECTS, maxRelationships = MAX_OCEL_RELATIONSHIPS, maxAttributes = MAX_OCEL_ATTRIBUTES } = {}) {
  if (!isRecord(input)) fail('OCEL2_ROOT_INVALID', 'OCEL 2.0 JSON root must be an object.');
  for (const [name, value, hardLimit] of [['maxEvents', maxEvents, MAX_PROCESS_EVENTS], ['maxObjects', maxObjects, MAX_OCEL_OBJECTS], ['maxRelationships', maxRelationships, MAX_OCEL_RELATIONSHIPS], ['maxAttributes', maxAttributes, MAX_OCEL_ATTRIBUTES]]) {
    if (!Number.isSafeInteger(value) || value < 0 || value > hardLimit) fail('OCEL2_LIMIT_INVALID', `${name} must be between 0 and ${hardLimit}.`);
  }
  assertArrayField(input.eventTypes, 'eventTypes', { min: 1, max: MAX_OCEL_TYPES });
  assertArrayField(input.objectTypes, 'objectTypes', { min: 1, max: MAX_OCEL_TYPES });
  assertArrayField(input.events, 'events', { max: maxEvents });
  assertArrayField(input.objects, 'objects', { max: maxObjects });
  if (runId !== undefined && !validId(runId)) fail('OCEL2_RUN_ID_INVALID', 'runId must be a non-empty string of at most 512 characters when supplied.');
  if (caseObjectType !== null && !validId(caseObjectType)) fail('OCEL2_CASE_OBJECT_TYPE_INVALID', 'caseObjectType must be a non-empty object-type name when supplied.');

  const state = { issueCount: 0, codes: new Set(), issues: [], attributeCount: 0, maxAttributes };
  const eventTypeSet = new Set();
  const objectTypeSet = new Set();
  for (let i = 0; i < input.eventTypes.length; i += 1) {
    const item = input.eventTypes[i];
    if (!isRecord(item) || !validId(item.name)) fail('OCEL2_EVENT_TYPE_INVALID', `eventTypes[${i}] must contain a non-empty name.`);
    if (eventTypeSet.has(item.name)) fail('OCEL2_EVENT_TYPE_DUPLICATE', `Duplicate event type: ${item.name}.`);
    eventTypeSet.add(item.name);
  }
  const eventAttributeDefinitions = new Map(input.eventTypes.map((item, index) => [item.name, validateTypeDefinitions(item.attributes ?? [], `eventTypes[${index}].attributes`, state)]));
  for (let i = 0; i < input.objectTypes.length; i += 1) {
    const item = input.objectTypes[i];
    if (!isRecord(item) || !validId(item.name)) fail('OCEL2_OBJECT_TYPE_INVALID', `objectTypes[${i}] must contain a non-empty name.`);
    if (objectTypeSet.has(item.name)) fail('OCEL2_OBJECT_TYPE_DUPLICATE', `Duplicate object type: ${item.name}.`);
    objectTypeSet.add(item.name);
  }
  const objectAttributeDefinitions = new Map(input.objectTypes.map((item, index) => [item.name, validateTypeDefinitions(item.attributes ?? [], `objectTypes[${index}].attributes`, state)]));
  if (caseObjectType && !objectTypeSet.has(caseObjectType)) fail('OCEL2_CASE_OBJECT_TYPE_UNKNOWN', `caseObjectType ${caseObjectType} is not listed in objectTypes.`);

  const objectsById = new Map();
  for (let i = 0; i < input.objects.length; i += 1) {
    const object = input.objects[i];
    if (!isRecord(object) || !validId(object.id) || !validId(object.type)) fail('OCEL2_OBJECT_INVALID', `objects[${i}] requires non-empty id and type.`);
    if (objectsById.has(object.id)) fail('OCEL2_OBJECT_ID_DUPLICATE', `Duplicate object id: ${object.id}.`);
    if (!objectTypeSet.has(object.type)) issue(state, 'OBJECT_TYPE_UNKNOWN', `objects[${i}].type`, `Object type ${object.type} is not declared in objectTypes.`);
    const attributes = validateAttributeList(object.attributes, `objects[${i}].attributes`, state, { allowTemporalDuplicates: true });
    validateInstanceAttributes(attributes, objectAttributeDefinitions.get(object.type) ?? new Map(), `objects[${i}].attributes`, state);
    objectsById.set(object.id, { id: object.id, type: object.type, attributes, sourceIndex: i, relationships: [] });
  }

  const eventIds = new Set();
  const normalizedEvents = [];
  const eventObjectRelationships = [];
  let relationshipCount = 0;
  let badTimeCount = 0;
  let unlinkedEventCount = 0;
  for (let i = 0; i < input.events.length; i += 1) {
    const event = input.events[i];
    if (!isRecord(event) || !validId(event.id) || !validId(event.type)) fail('OCEL2_EVENT_INVALID', `events[${i}] requires non-empty id and type.`);
    if (eventIds.has(event.id)) fail('OCEL2_EVENT_ID_DUPLICATE', `Duplicate event id: ${event.id}.`);
    eventIds.add(event.id);
    if (!eventTypeSet.has(event.type)) issue(state, 'EVENT_TYPE_UNKNOWN', `events[${i}].type`, `Event type ${event.type} is not declared in eventTypes.`);
    if (!timezoneTimestamp(event.time)) {
      badTimeCount += 1;
      issue(state, 'EVENT_TIMESTAMP_INVALID', `events[${i}].time`, 'Event time must be ISO-8601 with an explicit timezone.');
    }
    const attributes = validateAttributeList(event.attributes, `events[${i}].attributes`, state);
    validateInstanceAttributes(attributes, eventAttributeDefinitions.get(event.type) ?? new Map(), `events[${i}].attributes`, state);
    let relationships = event.relationships ?? [];
    if (!Array.isArray(relationships)) {
      issue(state, 'EVENT_RELATIONSHIPS_NOT_ARRAY', `events[${i}].relationships`, 'Event relationships must be an array.');
      relationships = [];
    }
    if (relationships.length === 0) {
      unlinkedEventCount += 1;
      issue(state, 'EVENT_WITHOUT_OBJECT_RELATIONSHIP', `events[${i}].relationships`, 'OCEL events must be linked to at least one object to preserve object-centric meaning.');
    }
    // OCEL 2.0 relationships are (event, object, qualifier) triples, so one object
    // may be linked under several distinct qualifiers. Only an exact repeat of a
    // triple is a duplicate. Each object still appears once per event, carrying
    // all of its qualifiers, so lifecycles and projections never double-count it.
    const seenTriples = new Set();
    const relationshipsByObject = new Map();
    for (let j = 0; j < relationships.length; j += 1) {
      relationshipCount += 1;
      if (relationshipCount > maxRelationships) fail('OCEL2_RELATIONSHIP_LIMIT_EXCEEDED', `OCEL input exceeds ${maxRelationships} relationships.`, { limit: maxRelationships });
      const rel = relationships[j];
      const targetId = rel?.objectId;
      if (!validId(targetId)) {
        issue(state, 'EVENT_OBJECT_REFERENCE_INVALID', `events[${i}].relationships[${j}]`, 'Relationship requires a non-empty objectId.');
        continue;
      }
      const qualifier = typeof rel.qualifier === 'string' ? rel.qualifier : null;
      const tripleKey = JSON.stringify([targetId, qualifier]);
      if (seenTriples.has(tripleKey)) {
        issue(state, 'EVENT_OBJECT_RELATIONSHIP_DUPLICATE', `events[${i}].relationships[${j}]`, `Event ${event.id} repeats object relationship ${targetId}${qualifier === null ? '' : ` with qualifier ${qualifier}`}.`);
        continue;
      }
      seenTriples.add(tripleKey);
      const object = objectsById.get(targetId);
      if (!object) {
        issue(state, 'EVENT_OBJECT_REFERENCE_UNKNOWN', `events[${i}].relationships[${j}]`, `Event ${event.id} references unknown object ${targetId}.`);
        continue;
      }
      eventObjectRelationships.push({ eventId: event.id, objectId: targetId, objectType: object.type, qualifier });
      let merged = relationshipsByObject.get(targetId);
      if (!merged) {
        merged = { eventId: event.id, objectId: targetId, objectType: object.type, qualifierSet: new Set(), unqualified: false };
        relationshipsByObject.set(targetId, merged);
      }
      if (qualifier === null) merged.unqualified = true;
      else merged.qualifierSet.add(qualifier);
    }
    const resolvedRelationships = [...relationshipsByObject.values()].map(({ qualifierSet, unqualified, ...relationship }) => {
      const qualifiers = [...qualifierSet].sort();
      return {
        ...relationship,
        // Kept for existing consumers: the single qualifier, or null when there are none or several.
        qualifier: qualifiers.length === 1 && !unqualified ? qualifiers[0] : null,
        qualifiers
      };
    });
    normalizedEvents.push({ id: event.id, type: event.type, time: event.time ?? null, timeValid: timezoneTimestamp(event.time), attributes, relationships: resolvedRelationships });
  }

  const objectObjectRelationships = [];
  // Keep adjacency by source object as relationships are validated. Filtering the
  // complete relationship list once per object is O(objects × relationships) and
  // becomes prohibitive for enterprise OCEL logs. This index keeps materialization
  // proportional to objects + validated relationships.
  const objectObjectRelationshipsBySource = new Map([...objectsById.keys()].map((objectId) => [objectId, []]));
  for (let i = 0; i < input.objects.length; i += 1) {
    const raw = input.objects[i];
    const source = objectsById.get(raw.id);
    const relationships = raw.relationships ?? [];
    if (!Array.isArray(relationships)) {
      issue(state, 'OBJECT_RELATIONSHIPS_NOT_ARRAY', `objects[${i}].relationships`, 'Object relationships must be an array.');
      continue;
    }
    const seenObjectTriples = new Set();
    for (let j = 0; j < relationships.length; j += 1) {
      relationshipCount += 1;
      if (relationshipCount > maxRelationships) fail('OCEL2_RELATIONSHIP_LIMIT_EXCEEDED', `OCEL input exceeds ${maxRelationships} relationships.`, { limit: maxRelationships });
      const rel = relationships[j];
      const targetId = rel?.objectId;
      if (!validId(targetId)) {
        issue(state, 'OBJECT_REFERENCE_INVALID', `objects[${i}].relationships[${j}]`, 'Object-to-object relationship requires a non-empty objectId.');
        continue;
      }
      const objectTripleKey = JSON.stringify([targetId, typeof rel.qualifier === 'string' ? rel.qualifier : null]);
      if (seenObjectTriples.has(objectTripleKey)) {
        issue(state, 'OBJECT_RELATIONSHIP_DUPLICATE', `objects[${i}].relationships[${j}]`, `Object ${raw.id} repeats relationship ${targetId} with the same qualifier.`);
        continue;
      }
      seenObjectTriples.add(objectTripleKey);
      if (targetId === raw.id) {
        issue(state, 'OBJECT_SELF_RELATIONSHIP', `objects[${i}].relationships[${j}]`, 'Object-to-object self relationships are not accepted.');
        continue;
      }
      const target = objectsById.get(targetId);
      if (!target) {
        issue(state, 'OBJECT_REFERENCE_UNKNOWN', `objects[${i}].relationships[${j}]`, `Object ${raw.id} references unknown object ${targetId}.`);
        continue;
      }
      const normalizedRelationship = { sourceObjectId: raw.id, sourceObjectType: source.type, targetObjectId: targetId, targetObjectType: target.type, qualifier: typeof rel.qualifier === 'string' ? rel.qualifier : null };
      objectObjectRelationships.push(normalizedRelationship);
      objectObjectRelationshipsBySource.get(raw.id).push(normalizedRelationship);
    }
  }

  const byEventTypeMap = new Map();
  const byObjectTypeMap = new Map();
  for (const event of normalizedEvents) byEventTypeMap.set(event.type, (byEventTypeMap.get(event.type) ?? 0) + 1);
  for (const object of objectsById.values()) byObjectTypeMap.set(object.type, (byObjectTypeMap.get(object.type) ?? 0) + 1);
  const eventTypeStats = [...byEventTypeMap].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([type, count]) => ({ type, count }));
  const objectTypeStats = [...byObjectTypeMap].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([type, count]) => ({ type, count }));
  if (normalizedEvents.length === 0) issue(state, 'NO_EVENTS', 'events', 'OCEL log contains no events to analyze.');
  const complete = state.issueCount === 0 && normalizedEvents.length > 0;
  const multiObjectEvents = normalizedEvents.filter((event) => event.relationships.length > 1);
  const multiObjectTypeEvents = normalizedEvents.filter((event) => new Set(event.relationships.map((relationship) => relationship.objectType)).size > 1);
  const flattenedEvents = [];
  let flattenedEventCount = 0;
  if (caseObjectType) {
    for (const event of normalizedEvents) {
      const cases = event.relationships.filter((relationship) => relationship.objectType === caseObjectType);
      for (const relationship of cases) {
        flattenedEventCount += 1;
        if (flattenedEventCount > maxEvents) fail('OCEL2_FLATTENED_EVENT_LIMIT_EXCEEDED', `Case-object flattening exceeds ${maxEvents} events.`, { limit: maxEvents });
        flattenedEvents.push({
          eventId: `${event.id}@${relationship.objectId}`,
          sourceEventId: event.id,
          caseId: relationship.objectId,
          activity: event.type,
          timestamp: event.time,
          attributes: { sourceObjectType: caseObjectType, sourceObjectId: relationship.objectId, sourceRelationshipQualifier: relationship.qualifier, sourceRelationshipQualifiers: relationship.qualifiers }
        });
      }
    }
  }
  const issues = state.issues;
  const result = {
    schema: PROCESS_OCEL2_ANALYSIS_SCHEMA,
    source: { adapterSchema: PROCESS_OCEL2_ADAPTER_SCHEMA, format: 'ocel2-json', version: '2.0' },
    status: complete ? 'complete' : 'incomplete',
    comparable: complete,
    quality: {
      complete,
      issueCount: state.issueCount,
      issueCodes: [...state.codes].sort(),
      issues,
      issuesTruncated: state.issueCount > issues.length,
      invalidTimestampCount: badTimeCount,
      unlinkedEventCount,
      relationshipCount
    },
    summary: {
      eventCount: normalizedEvents.length,
      objectCount: objectsById.size,
      eventTypeCount: eventTypeSet.size,
      objectTypeCount: objectTypeSet.size,
      eventObjectRelationshipCount: eventObjectRelationships.length,
      objectObjectRelationshipCount: objectObjectRelationships.length,
      multiObjectEventCount: multiObjectEvents.length,
      multiObjectTypeEventCount: multiObjectTypeEvents.length,
      eventTypes: eventTypeStats,
      objectTypes: objectTypeStats
    },
    objectCentricLog: {
      eventTypes: [...eventTypeSet].sort(),
      objectTypes: [...objectTypeSet].sort(),
      events: normalizedEvents.map((event) => ({ ...event, relationships: [...event.relationships] })),
      objects: [...objectsById.values()].map((object) => ({ id: object.id, type: object.type, attributes: object.attributes, relationships: objectObjectRelationshipsBySource.get(object.id) }))
    },
    ...(caseObjectType ? {
      caseProjection: {
        objectType: caseObjectType,
        mapping: 'one canonical event per source-event-to-selected-object relationship; equal timestamps remain ambiguous without explicit source sequence',
        eventLog: {
          schema: PROCESS_EVENT_LOG_SCHEMA,
          ...(runId ? { runId } : {}),
          source: { adapterSchema: PROCESS_OCEL2_ADAPTER_SCHEMA, format: 'ocel2-json', caseObjectType, semanticScope: 'object-centric events projected to one explicitly selected object type' },
          extraction: { status: complete ? 'extracted' : 'incomplete', structurallyValid: true, eventCount: flattenedEvents.length, sourceEventCount: normalizedEvents.length, caseObjectType, timestampPolicy: 'preserve-source-value; explicit-timezone-validation-occurs-in-process-analysis' },
          events: flattenedEvents
        }
      }
    } : {}),
    provenance: {
      contentFingerprint: shortHash(input),
      timestampPolicy: 'source event time only; no event timestamps are synthesized',
      caseProjectionProvided: Boolean(caseObjectType)
    }
  };
  return result;
}


/**
 * Read OCEL 2.0 JSON from a bounded regular file without following symlinks.
 * This keeps untrusted CLI input below a hard byte ceiling before JSON parsing.
 */
export async function readOcel2JsonFile(filePath, options = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    fail('OCEL2_PATH_REQUIRED', 'A non-empty OCEL 2.0 input path is required.');
  }
  const resolved = path.resolve(filePath);
  let handle;
  let contents;
  try {
    const pathInfo = await lstat(resolved);
    if (pathInfo.isSymbolicLink() || !pathInfo.isFile()) {
      fail('OCEL2_INPUT_NOT_REGULAR_FILE', 'OCEL 2.0 input must be a regular, non-symlink file.');
    }
    handle = await open(resolved, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const info = await handle.stat();
    if (!info.isFile()) fail('OCEL2_INPUT_NOT_REGULAR_FILE', 'OCEL 2.0 input must be a regular, non-symlink file.');
    if (info.size > MAX_OCEL2_JSON_BYTES) {
      fail('OCEL2_SIZE_LIMIT_EXCEEDED', `OCEL 2.0 input exceeds ${MAX_OCEL2_JSON_BYTES} bytes.`, { actual: info.size, limit: MAX_OCEL2_JSON_BYTES });
    }
    contents = await handle.readFile({ encoding: 'utf8' });
  } catch (error) {
    if (error instanceof ProcessOcel2Error) throw error;
    fail('OCEL2_READ_FAILED', `Could not safely read OCEL 2.0 input at ${resolved}: ${error.message}`);
  } finally {
    await handle?.close().catch(() => {});
  }
  let input;
  try {
    input = JSON.parse(contents);
  } catch (error) {
    fail('OCEL2_JSON_INVALID', `OCEL 2.0 input at ${resolved} is not valid JSON: ${error.message}`);
  }
  return importOcel2Json(input, options);
}
