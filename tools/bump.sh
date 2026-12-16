#!/usr/bin/env bash
# Bump the hub version everywhere:  tools/bump.sh 1.0.1
set -euo pipefail
NEW="$1"; cd "$(dirname "$0")/.."
OLD=$(python3 -c "import json;print(json.load(open('version.json'))['version'])")
sed -i "s/HUB_VERSION = '$OLD'/HUB_VERSION = '$NEW'/" js/hub.js sw.js
sed -i "s/?v=$OLD/?v=$NEW/g; s/content=\"$OLD\"/content=\"$NEW\"/" index.html help.html
sed -i "/<title>\|id=\"hubVer\"\|<small>v/ s/v$OLD/v$NEW/g" index.html help.html
sed -i "s/\"version\": \"$OLD\"/\"version\": \"$NEW\"/" manifest.webmanifest version.json
echo "bumped $OLD -> $NEW  (now add notes to CHANGELOG.md, version.json changes, help.html #changelog)"
