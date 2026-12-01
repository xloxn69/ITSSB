#!/usr/bin/env bash
# Preserve result bundles without following diagnostic links outside the bundle.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d build ]; then
  echo "No native result bundles to archive."
  exit 0
fi
cd build
shopt -s nullglob
bundles=(*.xcresult)
if [ "${#bundles[@]}" -eq 0 ]; then
  echo "No native result bundles to archive."
  exit 0
fi

tar -czf ios-test-results.tar.gz -- "${bundles[@]}"
