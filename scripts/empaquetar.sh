#!/usr/bin/env bash
# Moonly Stream · compila la extensión de Chrome y crea el zip de la release.
# Lo usa el workflow Release y sirve para probar el mismo zip en local:
#   pnpm package:chrome   →   dist/moonly-stream-X.Y.Z-chrome.zip
# El zip contiene una carpeta moonly-stream-X.Y.Z/ con manifest.json dentro; los
# instaladores (scripts/mac, scripts/windows) la buscan así.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
NAME="moonly-stream-$VERSION"
OUT="packages/extension/.output/chrome-mv3"

if [ "${SKIP_BUILD:-}" != "1" ]; then pnpm build; fi

# El manifest compilado debe llevar la versión del package.json raíz y la key fija
# (sin la key cambia el id y se pierden ajustes y actualización automática).
node -e '
  const m = require(process.argv[1]);
  if (m.version !== process.argv[2]) { console.error(`manifest ${m.version} ≠ package.json ${process.argv[2]}`); process.exit(1); }
  if (!m.key) { console.error("manifest sin key: el id de la extensión cambiaría"); process.exit(1); }
' "./$OUT/manifest.json" "$VERSION"

rm -rf dist/stage "dist/$NAME-chrome.zip"
mkdir -p dist/stage
cp -R "$OUT" "dist/stage/$NAME"
(cd dist/stage && zip -qr "../$NAME-chrome.zip" "$NAME")
rm -rf dist/stage
echo "Listo: dist/$NAME-chrome.zip"
