# WITNESS Browser Runtime

WITNESS selects a browser runtime in this order:

1. Playwright + its installed Chromium browser.
2. System Chromium through the WITNESS CDP fallback.
3. `unavailable` when neither runtime is ready.

The `witness setup` command provisions Playwright Chromium when the Playwright package is installed. A normal `npm install` performs the same best-effort setup automatically.

Environment controls:

- `WITNESS_SKIP_BROWSER_SETUP=1` disables automatic browser download during installation.
- `WITNESS_AUTO_INSTALL_BROWSER=0` disables automatic Playwright Chromium installation during a scan.
- `WITNESS_CHROMIUM_PATH=/path/to/chromium` overrides the native fallback executable.
- `WITNESS_ALLOW_INSECURE_LOCAL_TLS=1` enables the existing local development TLS flags for the native fallback.

Check the selected runtime with:

```bash
npx witness doctor
```

Repair/provision it with:

```bash
npx witness setup
```

A scan remains authorization-first. Browser availability never grants permission to test a target.