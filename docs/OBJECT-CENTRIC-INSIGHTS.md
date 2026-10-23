# Object-centric process insights (v0.16.0)

## Purpose

`witness process insights-ocel` summarizes lifecycle observations and cross-object event relationships from a validated OCEL 2.0 JSON input **without choosing a single case object type**. This protects against flattening orders, items, shipments, invoices and other linked business objects into a case notion that the user did not explicitly select.

## Output

The `witness-process-ocel-insights.v1` report contains:

- object-type profiles: number of objects, objects with/without linked events, linked event count, lifecycle-order ambiguity count, and observed lifecycle variants;
- observed spans from first to last linked source event for objects with at least two unambiguously ordered events, with minimum, median, p95 and maximum;
- cross-object object-type pairs, the count of events linking the types, the number of distinct object pairs, and the event types observed across the links;
- deterministic, plain-language findings in English, Spanish or Arabic;
- explicit policy bits stating that the report did not emit raw object IDs/event IDs, did not use a case-centric projection, and does not make causal claims.

## Safety and semantics

1. Non-comparable or incomplete OCEL input yields a blocking report and suppresses operational insights.
2. The tool never invents source event timestamps.
3. If the same object has two or more linked events with identical timestamps, its within-object order is ambiguous. That object's trace is excluded from lifecycle-variant and observed-span calculations; timestamps are not tie-broken using event IDs and represented as true chronology.
4. Cross-object event co-occurrence is descriptive. A link is not evidence of causal influence, a handoff, or a bottleneck by itself.
5. An observed span is not necessarily end-to-end cycle time. Source extraction windows may omit events before or after the visible span.
6. Object IDs and source event IDs are not copied into insight output. Activity/type names and aggregate evidence are retained so that results remain explainable.
7. Relationship expansion is bounded. The analyzer enforces caps on object types, interaction-pair count and object-pair comparisons to avoid pathological fan-out work on untrusted inputs. Object-to-object adjacency is indexed by source object during import, so output assembly is proportional to the number of objects and relationships rather than repeatedly scanning the entire relationship list for each object.
8. This feature does not replace a full object-centric DFG, Petri-net discovery or alignment engine. The external Rust4PM runtime is still not pinned or operationally verified in this working-copy integration.

## CLI

```sh
node ./bin/witness.js process insights-ocel \
  --input ./examples/sample-orders.ocel.json \
  --output ./object-centric-insights.json \
  --locale ar
```

An exit code of `0` means the OCEL input passed the package's structural validation and the object-centric report was produced. Exit code `10` means a diagnostic report was written but the source was non-comparable. Neither code certifies source authenticity, extraction completeness, business correctness, or production readiness.

## Test coverage

Unit tests exercise object lifecycle profiles, cross-object type interactions, unlinked objects, ambiguous equal-time events, determinism under event-array reordering, localization, non-comparable input suppression, privacy-oriented ID exclusion, and resource-expansion limits. CLI tests exercise the actual WITNESS `bin/witness.js process` route, output generation, source overwrite refusal, existing-output protection, unknown-option rejection and non-comparable exit-code behavior. The focused suite passed in the isolated source working copy; this is not evidence of production readiness or canonical-branch acceptance.
