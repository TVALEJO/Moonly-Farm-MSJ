#!/bin/bash
# Moonly Stream · instalador para Mac.
# Deja la extensión en ~/Moonly Stream/extension y crea una tarea que cada hora
# descarga la última release de GitHub. La extensión se recarga sola al ver archivos nuevos.
# Uso: curl -fsSL https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/mac/instalar.sh | bash
set -euo pipefail

DEST="$HOME/Moonly Stream"
AGENT_ID="com.tvalejo.moonly-stream.actualizar"
PLIST="$HOME/Library/LaunchAgents/$AGENT_ID.plist"
mkdir -p "$DEST/extension" "$HOME/Library/LaunchAgents"

cat > "$DEST/actualizar.sh" <<'UPDATER'
#!/bin/bash
# Descarga la última release de Moonly Stream si es más nueva que la instalada.
set -euo pipefail
DEST="$HOME/Moonly Stream"
EXT="$DEST/extension"
REPO="TVALEJO/Moonly-Stream"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$DEST/actualizar.log"; }

json=$(curl -fsSL -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$REPO/releases/latest") || { log "sin conexión con GitHub"; exit 0; }
tag=$(printf '%s' "$json" | sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -1)
url=$(printf '%s' "$json" | sed -n 's/.*"browser_download_url": *"\([^"]*-chrome\.zip\)".*/\1/p' | head -1)
[ -n "$tag" ] && [ -n "$url" ] || { log "la release no tiene zip de Chrome todavía"; exit 0; }

current=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$EXT/manifest.json" 2>/dev/null | head -1 || true)
[ "$current" = "$tag" ] && exit 0

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$url" -o "$tmp/ext.zip"
unzip -q "$tmp/ext.zip" -d "$tmp/x"
src=$(dirname "$(find "$tmp/x" -name manifest.json -maxdepth 3 | head -1)")
[ -f "$src/manifest.json" ] || { log "zip sin manifest.json"; exit 1; }
rsync -a --delete "$src/" "$EXT/"
log "actualizado ${current:-nada} -> $tag"
UPDATER
chmod +x "$DEST/actualizar.sh"

cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$AGENT_ID</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$DEST/actualizar.sh</string></array>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
PLISTEOF

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
/bin/bash "$DEST/actualizar.sh"

echo
echo "Listo. La extensión está en: $DEST/extension"
echo "Solo la primera vez: abre chrome://extensions, activa «Modo de desarrollador»,"
echo "pulsa «Cargar descomprimida» y elige esa carpeta."
echo "Desde ahora se actualiza sola cada hora."
