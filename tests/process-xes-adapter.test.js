import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseProcessXes, readProcessXesEventLog, ProcessXesAdapterError } from '../src/process-xes-adapter.js';
import { analyzeProcessEventLog } from '../src/process-mining.js';

const XES = `<?xml version="1.0" encoding="UTF-8"?>
<log xes.version="1.0" xmlns="http://www.xes-standard.org/">
  <!-- an ordinary log-level declaration -->
  <string key="concept:name" value="demo"/>
  <trace>
    <string key="concept:name" value="case-1"/>
    <event>
      <string key="concept:name" value="Created &amp; paid"/>
      <date key="time:timestamp" value="2026-01-01T10:00:00Z"/>
      <int key="cost" value="12"/>
      <id key="identity:id" value="event-1"/>
    </event>
    <event>
      <string key="concept:name" value="Approved"/>
      <date key="time:timestamp" value="2026-01-01T10:02:00Z"/>
      <int key="witness:sequence" value="1"/>
    </event>
  </trace>
  <trace>
    <string key="concept:name" value="case-2"/>
    <event>
      <string key="concept:name" value="Created"/>
      <date key="time:timestamp" value="2026-01-02T10:00:00+00:00"/>
    </event>
  </trace>
</log>`;

function withTraceEvent(eventBody, { caseId = 'case-1' } = {}) {
  return `<log><trace><string key="concept:name" value="${caseId}"/>${eventBody}</trace></log>`;
}

 test('imports ordinary XES traces into the canonical WITNESS event log', () => {
  const log = parseProcessXes(XES, { runId: 'xes-run-1' });
  assert.equal(log.schema, 'witness-process-event-log.v1');
  assert.equal(log.runId, 'xes-run-1');
  assert.equal(log.events.length, 3);
  assert.equal(log.events[0].activity, 'Created & paid');
  assert.equal(log.events[0].eventId, 'event-1');
  assert.equal(log.events[0].attributes.cost, 12);
  assert.equal(log.events[1].sequence, 1);
  assert.equal(log.events[2].caseId, 'case-2');
  assert.equal(log.source.adapterSchema, 'witness-process-xes-adapter.v1');
  assert.equal(analyzeProcessEventLog(log).comparable, true);
});

test('preserves missing case/activity/timestamp values so analysis marks data incomplete', () => {
  const xml = withTraceEvent('<event><string key="lifecycle:transition" value="complete"/></event>');
  const log = parseProcessXes(xml);
  assert.equal(log.events[0].caseId, 'case-1');
  assert.equal(log.events[0].activity, null);
  assert.equal(log.events[0].timestamp, null);
  assert.equal(log.events[0].attributes['lifecycle:transition'], 'complete');
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('ACTIVITY_MISSING_OR_INVALID'));
  assert.ok(analysis.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('duplicate core attributes mark source extraction incomplete and block comparable analysis', () => {
  const xml = withTraceEvent('<event><string key="concept:name" value="Created"/><string key="concept:name" value="Approved"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/></event>');
  const log = parseProcessXes(xml);
  assert.equal(log.extraction.status, 'incomplete');
  assert.equal(log.extraction.ambiguousCoreAttributeCount, 1);
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('SOURCE_ADAPTER_MARKED_INCOMPLETE'));
});

test('supports explicit non-English/custom XES keys without guessing a mapping', () => {
  const xml = withTraceEvent('<event><string key="activity.es" value="Pedido creado"/><date key="time.es" value="2026-01-01T10:00:00Z"/></event>', { caseId: 'pedido-1' });
  const log = parseProcessXes(xml, { activityKey: 'activity.es', timestampKey: 'time.es' });
  assert.equal(log.events[0].activity, 'Pedido creado');
  assert.equal(log.events[0].timestamp, '2026-01-01T10:00:00Z');
  assert.equal(analyzeProcessEventLog(log).comparable, true);
});

test('numeric and boolean attributes are typed; encoded entities are decoded', () => {
  const xml = withTraceEvent('<event><string key="concept:name" value="Quote &quot;yes&quot; &#x2713;"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/><float key="amount" value="3.5"/><boolean key="valid" value="true"/></event>');
  const event = parseProcessXes(xml).events[0];
  assert.equal(event.activity, 'Quote "yes" ✓');
  assert.equal(event.attributes.amount, 3.5);
  assert.equal(event.attributes.valid, true);
});

test('rejects DTD and entity declarations to prevent XML external-entity processing', () => {
  assert.throws(() => parseProcessXes('<!DOCTYPE log [<!ENTITY x "boom">]><log/>'), { code: 'XES_DTD_FORBIDDEN' });
  assert.throws(() => parseProcessXes('<!ENTITY x "boom"><log/>'), { code: 'XES_DTD_FORBIDDEN' });
});

test('rejects unknown entities and malformed attribute values', () => {
  assert.throws(() => parseProcessXes(withTraceEvent('<event><string key="concept:name" value="&external;"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/></event>')), { code: 'XES_ENTITY_UNSUPPORTED' });
  assert.throws(() => parseProcessXes('<log a=unquoted/>'), { code: 'XES_ATTRIBUTE_QUOTE_REQUIRED' });
});

test('rejects invalid, mismatched, repeated-root and incomplete XML structures', () => {
  assert.throws(() => parseProcessXes('<not-log/>'), { code: 'XES_ROOT_INVALID' });
  assert.throws(() => parseProcessXes('<log><trace></log>'), { code: 'XES_TAG_MISMATCH' });
  assert.throws(() => parseProcessXes('<log/><log/>'), { code: 'XES_MULTIPLE_ROOTS' });
  assert.throws(() => parseProcessXes('<log><trace>'), { code: 'XES_DOCUMENT_INCOMPLETE' });
});

test('duplicate event identity is caught by downstream event-log validation', () => {
  const xml = '<log><trace><string key="concept:name" value="c"/><event><string key="concept:name" value="A"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/><id key="identity:id" value="same"/></event><event><string key="concept:name" value="B"/><date key="time:timestamp" value="2026-01-01T10:01:00Z"/><id key="identity:id" value="same"/></event></trace></log>';
  const analysis = analyzeProcessEventLog(parseProcessXes(xml));
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('EVENT_ID_DUPLICATE'));
});

test('reads XES from a regular file and rejects symbolic-link inputs', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-xes-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const regular = path.join(dir, 'events.xes');
  const link = path.join(dir, 'link.xes');
  await writeFile(regular, XES, 'utf8');
  assert.equal((await readProcessXesEventLog(regular)).events.length, 3);
  await symlink(regular, link);
  await assert.rejects(readProcessXesEventLog(link), (error) => error instanceof ProcessXesAdapterError && error.code === 'XES_INPUT_NOT_REGULAR_FILE');
});


test('a harmless comment mentioning DTD syntax does not trigger the DTD guard', () => {
  const xml = '<log><!-- Do not use <!DOCTYPE in production -->' +
    '<trace><string key="concept:name" value="case-1"/><event>' +
    '<string key="concept:name" value="A"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/>' +
    '</event></trace></log>';
  assert.equal(parseProcessXes(xml).events.length, 1);
});

test('rejects ampersands that are not XML-escaped or numeric references', () => {
  const xml = withTraceEvent('<event><string key="concept:name" value="Finance & Ops"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/></event>');
  assert.throws(() => parseProcessXes(xml), { code: 'XES_ENTITY_MALFORMED' });
});

test('bounds event volume instead of truncating a large source', () => {
  const xml = withTraceEvent('<event><string key="concept:name" value="A"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/></event>');
  assert.throws(() => parseProcessXes(xml, { maxEvents: 0 }), { code: 'XES_EVENT_LIMIT_EXCEEDED' });
  assert.throws(() => parseProcessXes(xml, { maxEvents: 250_001 }), { code: 'XES_EVENT_LIMIT_INVALID' });
});


test('rejects XML nesting and trace counts beyond hard resource limits', () => {
  const tooDeep = '<log>' + '<x>'.repeat(257) + '</x>'.repeat(257) + '</log>';
  assert.throws(() => parseProcessXes(tooDeep), { code: 'XES_XML_DEPTH_EXCEEDED' });
  const xml = '<log><trace/><trace/></log>';
  assert.throws(() => parseProcessXes(xml, { maxTraces: 1 }), { code: 'XES_TRACE_LIMIT_EXCEEDED' });
  assert.throws(() => parseProcessXes(xml, { maxTraces: 100_001 }), { code: 'XES_TRACE_LIMIT_INVALID' });
});


test('rejects literal less-than characters in XML attributes but accepts the escaped form', () => {
  const valid = withTraceEvent('<event><string key="concept:name" value="A &lt; B"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/></event>');
  assert.equal(parseProcessXes(valid).events[0].activity, 'A < B');
  const invalid = withTraceEvent('<event><string key="concept:name" value="A < B"/><date key="time:timestamp" value="2026-01-01T10:00:00Z"/></event>');
  assert.throws(() => parseProcessXes(invalid), { code: 'XES_ATTRIBUTE_LT_FORBIDDEN' });
});

test('rejects colliding event-level XES mapping keys', () => {
  assert.throws(() => parseProcessXes(XES, { activityKey: 'same', timestampKey: 'same' }), { code: 'XES_MAPPING_COLLISION' });
});

test('caps the number of XML attributes on a single tag', () => {
  const attributes = Array.from({ length: 1_001 }, (_, index) => `a${index}="x"`).join(' ');
  assert.throws(() => parseProcessXes(`<log ${attributes}></log>`), { code: 'XES_ATTRIBUTE_COUNT_LIMIT_EXCEEDED' });
});
