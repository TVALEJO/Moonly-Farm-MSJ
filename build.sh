#!/bin/bash
# Crea dist/kick-ai-chat-v<versión>.zip para compartir (sin el monitor de desarrollo).
set -e
cd "$(dirname "$0")"
V=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
OUT=dist/kick-ai-chat; rm -rf dist; mkdir -p $OUT
cp -R manifest.json background.js content.js journal.js offscreen.html offscreen.js pcm-worklet.js popup.html popup.js notes.html notes.js lib icons README.md $OUT/
sed -i '' 's/^const DEV = true;/const DEV = false;/' $OUT/background.js
grep -q '^const DEV = false;' $OUT/background.js
(cd dist && zip -qr "kick-ai-chat-v$V.zip" kick-ai-chat)
echo "dist/kick-ai-chat-v$V.zip"
