# WITNESS installation

## Requirements

- Node.js 20+
- Git for repository-aware scans
- A Chromium-capable browser runtime

## One-command setup

From a checked-out WITNESS repository:

```bash
bash ./scripts/install.sh
```

The installer runs `npm install` and then `witness setup`. The normal `npm install` path also performs best-effort Chromium provisioning automatically.

To skip the automatic browser download during dependency installation:

```bash
WITNESS_SKIP_BROWSER_SETUP=1 npm install
```

You can provision the browser later with:

```bash
npx witness setup
```

## Preflight

```bash
npx witness doctor
```

The doctor output reports the detected browser runtime as one of:

- `playwright` — Playwright package plus its Chromium binary are ready.
- `native-cdp` — system Chromium is available and WITNESS can use its CDP fallback.
- `unavailable` — no usable browser runtime is currently detected.

## First scan

```bash
npx witness scan \
  --url https://your-staging-app.example \
  --grant ./grant.json \
  --personas customer \
  --explore
```

WITNESS remains authorization-first: the browser runtime does not grant permission to scan a target. Destructive actions remain blocked by default.

## Local control plane

```bash
npm start
```

The control plane binds to loopback only in this version.