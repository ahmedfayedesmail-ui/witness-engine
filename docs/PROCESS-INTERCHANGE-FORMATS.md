# Process interchange formats: XES and OCEL 2.0 (Phase G decision)

Decision date: 2026-10-28. This records what WITNESS supports today, what was fixed, and what is deliberately deferred.

## Decision

| Format | Import | Export | Decision |
|---|---|---|---|
| XES (IEEE 1849) flat subset | Supported | **Added**: `witness process export-xes` | Keep. It is the common exchange format for process-mining tools and the input format of the optional Rust4PM engine. |
| OCEL 2.0 JSON | Supported, with explicit case projection | Not implemented | Keep import. Defer export until a customer needs WITNESS data in an object-centric tool. WITNESS scans produce case-centric logs, so there is no WITNESS-native object-centric data to export today. |
| OCEL 2.0 XML / SQLite | Not supported | Not supported | Defer. Same data model as JSON. SQLite also needs a new dependency. Rust4PM documents these formats upstream, but that is not verified here. |
| XES lists, containers, nested attributes, globals, classifiers | Not imported, now **counted** | Not exported | Defer. They do not map to the flat WITNESS event model without inventing semantics. |

## Supported XES subset

- **Import:** one `<log>` root, `<trace>` and `<event>` elements, and the typed attributes `string`, `date`, `int`, `float`, `boolean` and `id` on traces, events and the log.
- **Field mapping:**
  - Case id: trace-level `concept:name`.
  - Activity: event-level `concept:name`.
  - Timestamp: `time:timestamp`.
  - Optional event id and sequence: `identity:id` and `witness:sequence`.
  - Every key can be remapped with the `--*-key` options.
- **Rejected:** DTDs, entity declarations, unknown entities, non-empty CDATA and text content are refused. External entities are never resolved.
- **Limits:**
  - 100 MiB input, nesting depth 256.
  - 1,000 attributes per tag and 1,000 log-level attributes.
  - 250,000 events and 100,000 traces.
- **Timestamps:** values are preserved as given. A value without a timezone makes the analysis non-comparable. No timezone is ever assumed.

### Fixed in Phase G

1. **Silent loss of unsupported content.** Lists, containers, nested meta-attributes, `<global>`, `<extension>` and `<classifier>` used to disappear without trace. Now `extraction.ignoredElements` lists each element by `parent/element` with a count, and `extraction.ignoredElementCount` gives the total. Global default values are still not applied to events, and the extraction says so.
2. **Numeric identifiers blocked analysis.** An `<int key="concept:name" value="042">` case id became the number `42`, so analysis rejected every event. Case id, activity and event id now keep their exact source text.
3. **Log-level attributes were discarded.** They are now in `source.logAttributes`. A repeated key becomes `null` and is counted.

## XES export (`witness process export-xes`)

- **Output:** writes the subset above, one trace per case in first-appearance order. The core keys are the XES standard ones. Flat `string`, `boolean`, `int` and `float` event attributes are included.
- **What is skipped:**
  - Attributes that are `null`, objects or arrays are skipped and named in `skippedAttributeKeys`.
  - Event fields with no XES form, such as WITNESS `sourceRef`, are named in `droppedEventFields`.
- **What is refused:** an event without a case id, activity or timestamp is refused, not written partially. Characters XML 1.0 cannot represent are refused too.
- **Run identity:** the WITNESS run id and `activityLabelPolicy` are written as the log attributes `witness:runId` and `witness:activityLabelPolicy`, and import restores them. As a result, a WITNESS run that is exported and re-imported stays comparable with the original analysis (see PM-01 in the changelog). An explicit `--run-id` on import still wins.
- **Determinism:** exporting the same log twice, or exporting a re-imported log, gives byte-identical XML.

## OCEL 2.0 JSON

- **Imported:** `eventTypes`, `objectTypes`, `events` and `objects`, with typed attribute definitions, time-varying object attributes, event-to-object and object-to-object relationships, and qualifiers.
- **Projection:** case-centric projection requires an explicit `--case-object-type`. No case notion is guessed.
- **Limits:**
  - 250,000 objects and 1,000,000 relationships.
  - 10,000 types and 1,000,000 attribute definitions and values.
  - 100 MiB input.
- **Determinism:** the content fingerprint does not depend on JSON key order.

### Fixed in Phase G

1. **Qualified relationships were rejected.** OCEL 2.0 relationships are (event, object, qualifier) triples. An event linking one order as both `paid-order` and `billing-order` was flagged as a duplicate and made the whole log non-comparable. Now only an exact repeated triple is a duplicate. Each object appears once per event with all its qualifiers in `qualifiers`. The single `qualifier` field is kept for existing consumers, and is `null` when there are several. Projection emits one event per object, so a qualifier never double-counts a case.
2. **Duplicate object-to-object links went unnoticed.** A repeated (source, target, qualifier) link is now reported as `OBJECT_RELATIONSHIP_DUPLICATE` and kept once.

## What this does not establish

- No certification against the IEEE XES conformance suite or the OCEL 2.0 reference validator has been run. Support means "the subset above, tested against hand-built fixtures".
- No real third-party XES or OCEL files from other tools have been tested yet. The next evidence step is a small corpus of exports from tools the customer uses.
- A round trip preserves the fields listed here. It does not preserve XES features outside the subset.
