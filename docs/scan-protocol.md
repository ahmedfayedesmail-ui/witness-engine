# Scan protocol

The v0.1 scanner is intentionally deterministic around observation.

## Discovery pass

1. Start at the declared URL.
2. Keep navigation same-origin by default.
3. Visit each discovered route once until the page budget is reached.
4. Inventory links, forms, inputs, buttons and browser/runtime failures.

## Evidence pass

For every route, record:

- URL and title
- viewport
- discovered links
- form shape and label coverage
- interactive controls
- page errors
- console errors
- failed network requests
- document width/overflow measurements

Every event is hash-linked so a reviewer can verify that the evidence bundle was not modified after capture.

## Finding policy

A detector can classify an observation as a **confirmed finding** only when the observation is directly reproduced during the same run. AI-generated hypotheses must remain separate from confirmed findings in future versions.
