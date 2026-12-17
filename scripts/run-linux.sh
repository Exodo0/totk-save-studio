#!/usr/bin/env bash
set -euo pipefail
TASK_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
shopt -s nullglob
TASK_IMAGES=("$TASK_ROOT"/target/release/bundle/appimage/*.AppImage)
if ((${#TASK_IMAGES[@]})); then
  TASK_LATEST="${TASK_IMAGES[0]}"
  for TASK_IMAGE in "${TASK_IMAGES[@]}"; do
    if [[ "$TASK_IMAGE" -nt "$TASK_LATEST" ]]; then TASK_LATEST="$TASK_IMAGE"; fi
  done
  exec "$TASK_LATEST" "$@"
elif [[ -x "$TASK_ROOT/target/release/totk-save-studio" ]]; then
  exec "$TASK_ROOT/target/release/totk-save-studio" "$@"
else
  echo 'Primero compila la app con ./scripts/build-linux.sh fedora' >&2
  exit 1
fi
