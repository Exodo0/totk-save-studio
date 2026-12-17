#!/usr/bin/env bash
set -euo pipefail
TASK_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
TASK_CONTAINER="${1:-fedora}"
distrobox enter "$TASK_CONTAINER" -- bash -c 'cd -- "$1" && npm ci && node scripts/bundle-libraries.mjs && npm run app:build' _ "$TASK_ROOT"
