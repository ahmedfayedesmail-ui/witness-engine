# WITNESS installation

## Requirements

- Node.js 20+
- Git for repository-aware scans
- Playwright for real browser execution
- Chromium installed through Playwright

Install the browser layer in the project directory:

```bash
npm install
npx playwright install chromium
```

Run the preflight check:

```bash
node ./bin/witness.js doctor
```

Start the local control plane:

```bash
npm start
```

The control plane binds to loopback only in this version.
