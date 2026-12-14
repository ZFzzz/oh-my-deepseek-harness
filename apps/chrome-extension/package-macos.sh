#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 /path/to/output.zip" >&2
  exit 2
fi
base=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
output=$(CDPATH='' cd -- "$(dirname -- "$1")" && pwd)/$(basename -- "$1")
staging=$(mktemp -d "${TMPDIR:-/tmp}/nousquest-chrome-mac.XXXXXXXX")
trap 'rm -rf "$staging"' EXIT
cp -R "$base/extension" "$staging/extension"
cp "$base/install-macos.sh" "$base/README.md" "$base/README.zh.md" "$staging/"
for arch in arm64 amd64; do
  (cd "$base/native" && CGO_ENABLED=0 GOOS=darwin GOARCH="$arch" go build -trimpath -ldflags='-s -w' -o "$staging/host-$arch" main.go)
done
lipo -create "$staging/host-arm64" "$staging/host-amd64" -output "$staging/nousquest-chrome-host"
codesign --force --sign - "$staging/nousquest-chrome-host"
(cd "$staging" && zip -q -r "$staging/kit.zip" extension install-macos.sh README.md README.zh.md nousquest-chrome-host)
mv -f "$staging/kit.zip" "$output"
