#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export WITNESS_SKIP_BROWSER_SETUP="${WITNESS_SKIP_BROWSER_SETUP:-0}"
npm install --no-audit --no-fund
npx witness setup
printf '\nWITNESS is ready. Next: witness doctor\n'