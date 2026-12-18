#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")"
mkdir -p dist
OUTPUT="dist/dual-subtitles-for-youtube-v${VERSION}.zip"

rm -f "$OUTPUT"

zip -r "$OUTPUT" \
  manifest.json \
  icons \
  shared \
  content \
  popup \
  -x "*.DS_Store" \
  -x "*/.DS_Store" \
  -x "*.map"

echo "Packaged: ${OUTPUT} ($(du -h "$OUTPUT" | cut -f1))"
