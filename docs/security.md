# Security model

WITNESS should be safe enough to point at a staging application without handing the tool a production skeleton key.

## Default boundaries

- Browser runs locally.
- Evidence is written locally.
- No default telemetry.
- No default source upload.
- Environment variables are not included in evidence.
- Cookies/local storage/session tokens are excluded from evidence by default.
- Destructive actions are denied by default.

## Optional credentials

For authenticated scans, accept a Playwright `storageState` file by path. Never print the file contents. Copy only safe, non-secret identity metadata into the report.

## Production guard

The scanner should reject production origins by default in future releases unless the user explicitly marks the run as read-only production observation.
