# WITNESS Real-World Repeatability Envelope v1

WITNESS does not equate a second execution with byte-for-byte identical exploration. Dynamic applications can expose different routes, states, action inventories, and low/medium observations across otherwise equivalent runs.

## Repeatability invariants

A repeat comparison is valid only when these bindings match:

- application fingerprint;
- authorization fingerprint;
- target origin;
- configured critical workflow ID;
- repository head;
- declared execution controls (same control profile supplied to both runs);
- neither run is blocked.

## Stable finding invariant

Finding identity uses the existing `witness-regression-memory.v1` identity: `code|severity|page|persona`.

For the initial real-world envelope, `high` (and any future `critical`) findings are stable findings. The stable finding set must match exactly across the compared runs. A missing or newly introduced stable finding makes the comparison `NON_REPEATABLE`.

## Exploration variance

Pages, routes, states, actions, safe actions, and total finding counts are descriptive measurements. They are not required to be numerically identical. When bindings and stable findings hold but these measurements differ, the result is `REPEATABLE_WITH_BOUNDED_VARIANCE` and the deltas are preserved in the fingerprinted assessment.

Low/medium finding additions are retained as lower-severity variance. They are never converted into customer ROI or value claims automatically.

## Statuses

- `REPEATABLE`: bindings, stable finding set, all findings, and all declared metrics are identical.
- `REPEATABLE_WITH_BOUNDED_VARIANCE`: repeatability invariants hold and stable findings match, while exploration measurements or lower-severity findings vary.
- `NON_REPEATABLE`: bindings hold but the stable finding set changes.
- `INCONCLUSIVE`: the compared executions are not sufficiently aligned to make a repeatability claim.

## Evidence rule

A repeatability assessment is only evidence when both execution records are independently verified and both underlying result artifacts are available. The assessment itself is fingerprinted for tamper detection.

`REPEATABLE` does not imply customer value. Customer value remains a separate customer-confirmed evidence class.