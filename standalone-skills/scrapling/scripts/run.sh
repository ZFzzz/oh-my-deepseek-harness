#!/usr/bin/env bash
set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OS="$(uname -s)"
ARCH="$(uname -m)"

case "${OS}-${ARCH}" in
  Darwin-arm64|Darwin-aarch64)
    BIN="$SKILL_DIR/bin/scrapling-darwin-arm64"
    ;;
  Darwin-x86_64)
    BIN="$SKILL_DIR/bin/scrapling-darwin-x64"
    ;;
  MINGW*|MSYS*|CYGWIN*)
    BIN="$SKILL_DIR/bin/scrapling-win32-x64.exe"
    ;;
  *)
    echo "[scrapling] Unsupported platform: ${OS}-${ARCH}" >&2
    exit 1
    ;;
esac

if [ ! -x "$BIN" ] && [ ! -f "$BIN" ]; then
  echo "[scrapling] Missing binary: $BIN" >&2
  exit 1
fi

exec "$BIN" "$@"
