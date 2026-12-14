#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 /path/to/output.zip" >&2
  exit 2
fi
base=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
output=$(CDPATH='' cd -- "$(dirname -- "$1")" && pwd)/$(basename -- "$1")
staging=$(mktemp -d "${TMPDIR:-/tmp}/nousquest-chrome-win.XXXXXXXX")
trap 'rm -rf "$staging"' EXIT
cp -R "$base/extension" "$staging/extension"
cp "$base/Install-ChromeConnector.ps1" "$base/README.md" "$base/README.zh.md" "$staging/"
(cd "$base/native" && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags='-s -w' -o "$staging/nousquest-chrome-host.exe" main.go)
(cd "$staging" && zip -q -r "$staging/kit.zip" extension Install-ChromeConnector.ps1 README.md README.zh.md nousquest-chrome-host.exe)
mv -f "$staging/kit.zip" "$output"
