#!/bin/sh
set -eu

base=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
config="$HOME/Library/Application Support"
root="$config/nousquest-chrome"
manifest_dir="$config/Google/Chrome/NativeMessagingHosts"
manifest="$manifest_dir/ai.nousquest.desktop.json"
host="$root/nousquest-chrome-host"
case "${1:-}" in
  --uninstall)
    rm -f "$manifest" "$root/enabled" "$root/desktop.json" "$host"
    printf '%s\n' 'Chrome connector removed. Restart nousquest.'
    exit 0
    ;;
  '') ;;
  *) printf 'Usage: %s [--uninstall]\n' "$0" >&2; exit 2 ;;
esac

if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' 'This installer requires macOS.' >&2
  exit 1
fi

prepared_host="$base/nousquest-chrome-host"
if [ ! -f "$prepared_host" ] && [ ! -f "$base/native/main.go" ]; then
  printf '%s\n' 'Connector missing. Extract the complete macOS Chrome ZIP and run its install-macos.sh.' >&2
  exit 1
fi

umask 077
mkdir -p "$manifest_dir" "$root"
chmod 700 "$root"
staging=$(mktemp -d "$root/.install.XXXXXXXX")
temporary_manifest=''
trap 'rm -rf "$staging"; if [ -n "$temporary_manifest" ]; then rm -f "$temporary_manifest"; fi' EXIT
if [ -f "$prepared_host" ]; then
  install -m 700 "$prepared_host" "$staging/nousquest-chrome-host"
else
  (cd "$base/native" && go build -trimpath -o "$staging/nousquest-chrome-host" main.go)
fi

temporary_manifest=$(mktemp "$manifest_dir/.nousquest.XXXXXXXX")
cat > "$temporary_manifest" <<'JSON'
{"name":"ai.nousquest.desktop","description":"nousquest Chrome connector","path":"","type":"stdio","allowed_origins":["chrome-extension://cjfldfdnnbiegdoecpknfjjeaclbcemh/"]}
JSON
/usr/bin/plutil -replace path -string "$host" "$temporary_manifest"
mv -f "$staging/nousquest-chrome-host" "$host"
mv -f "$temporary_manifest" "$manifest"
rm -f "$root/desktop-managed"
: > "$root/enabled"
printf '%s\n' 'Connector registered. Restart nousquest, then load the extension folder in chrome://extensions.'
