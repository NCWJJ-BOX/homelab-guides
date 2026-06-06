#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "Scanning for common secret patterns..."

fail=0

# 1) Never allow private keys.
if grep -RIn --exclude-dir=.git --exclude-dir=config-src --exclude='*.bak.*' --exclude='*.rollback.*' --exclude='.env' \
  -E 'BEGIN (OPENSSH|RSA|EC) PRIVATE KEY' . >/dev/null 2>&1; then
  echo "Found private key material in repo"
  grep -RIn --exclude-dir=.git --exclude-dir=config-src --exclude='*.bak.*' --exclude='*.rollback.*' --exclude='.env' \
    -E 'BEGIN (OPENSSH|RSA|EC) PRIVATE KEY' . | sed -n '1,50p'
  fail=1
fi

# 2) Ensure any widget credentials in config/services.yaml remain placeholders.
cfg="./config/services.yaml"
if [[ -f "$cfg" ]]; then
  while IFS= read -r line; do
    # Only check literal YAML key/value lines.
    case "$line" in
      *"password:"*|*"key:"*)
        val="${line#*:}"
        val="${val# }"
        if [[ -n "$val" && "$val" != *"CHANGE_ME"* && "$val" != "" && "$val" != "null" ]]; then
          echo "Found non-placeholder credential in $cfg: $line"
          fail=1
        fi
        ;;
    esac
  done < "$cfg"
fi

if [[ "$fail" -ne 0 ]]; then
  echo "Secret scan failed. Remove or sanitize matches before committing."
  exit 1
fi

echo "OK: no obvious secrets found"
