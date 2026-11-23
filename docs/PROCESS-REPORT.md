# Human process report

`witness process report` turns existing process-mining JSON into one self-contained HTML page for people. It reads results that other commands already produced and never recomputes or changes them.

```sh
node ./bin/witness.js process report \
  --analysis ./analysis.json \
  --readiness ./readiness.json \
  --insights ./insights.json \
  --model ./model.json \
  --drift ./baseline-comparison.json \
  --output ./process-report.html
```

Only `--analysis` is required. A section without an input says which command produces it.

## What the page contains

- **Header:** the run id, when the data was observed (or "time not recorded"), when the report was generated (UTC, ISO-8601), the WITNESS version, and where the data came from (a WITNESS browser exploration, an imported file, or an undeclared log).
- **Verdict:** one status kept separate from finding severity and confidence:
  - `INCOMPLETE`: the analysis is not comparable.
  - `BLOCKED`: readiness blocked the data.
  - `REVIEW REQUIRED`: readiness needs review, or the sample is below the insights minimum.
  - `NOT ASSESSED`: no readiness input was given.
  - `EXPLORATORY`: readiness passed. This is never described as a certification.
- **Sections:**
  - Headline figures.
  - Data quality and readiness, with each check and what is and is not established.
  - Findings, each with what was found, the recommended next step, its limits and an evidence table.
  - Observed paths (top 50).
  - Process structure (branches, loops, unreachable steps, top 100 transitions).
  - Timing in readable units.
  - Change against an earlier run (top 50 changes, or an explicit "not comparable" notice).
  - What the report does not establish.
  - A technical appendix with every input's schema, run and SHA-256 fingerprint.

## Safety and correctness rules

- Every value from the inputs is HTML-escaped. The page has no scripts and a `default-src 'none'` Content-Security-Policy.
- `--insights` and `--model` must come from the same analysis file. Their recorded analysis fingerprint is checked, and a mismatch is refused with exit 2. A readiness or comparison input for a different run is shown with a visible warning.
- An incomplete analysis still produces a report: the status is `INCOMPLETE`, its data-quality issues are listed, and the command exits 10.
- Existing outputs are not replaced without `--force`, and the output may not be any input file.
- The output is deterministic for the same inputs and generation time. Long lists are capped, and each capped list says how many items it omits.
- Arabic findings are marked right-to-left. The layout was checked at 375 px width and has a print stylesheet.

## Limits

The report shows rule-based readings of recorded events. It is not proof of cause, business correctness or production readiness. Accessibility was checked by structure (landmark headings, table headers, focusable scroll regions, text alternatives for path arrows), not by assistive-technology testing.
