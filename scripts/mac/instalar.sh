#!/bin/bash
# Moonly Stream · instalador para Mac.
# - Guarda la extensión en una carpeta oculta del sistema (no tienes que tocarla nunca).
# - Instala un ayudante pequeño: cuando Chrome se abre, la extensión pregunta a GitHub si
#   hay versión nueva y, si la hay, el ayudante la baja y la extensión se recarga sola.
# - Deja además una tarea que revisa cada hora, por si Chrome estaba cerrado.
# Uso: curl -fsSL https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/mac/instalar.sh | bash
set -euo pipefail

EXT_ID="eodjhmgifkbkmcfcmjamocfcljhkpelh"
HOST_NAME="com.tvalejo.moonly_stream"
DEST="$HOME/Library/Application Support/Moonly Stream"
AGENT_ID="com.tvalejo.moonly-stream.actualizar"
PLIST="$HOME/Library/LaunchAgents/$AGENT_ID.plist"
mkdir -p "$DEST/extension" "$HOME/Library/LaunchAgents"

# --- Actualizador (lo usan la tarea programada y el ayudante) ---
cat > "$DEST/actualizar.sh" <<'UPDATER'
#!/bin/bash
# Baja la última release de Moonly Stream si es más nueva que la instalada.
set -euo pipefail
DEST="$HOME/Library/Application Support/Moonly Stream"
EXT="$DEST/extension"
REPO="TVALEJO/Moonly-Stream"
LOCK="$DEST/.actualizando"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$DEST/actualizar.log"; }

# Una sola actualización a la vez (tarea programada y ayudante pueden coincidir).
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then rm -rf "$LOCK"; mkdir "$LOCK"; else exit 0; fi
fi
trap 'rm -rf "$LOCK" "${tmp:-}"' EXIT

json=$(curl -fsSL -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$REPO/releases/latest") || { log "sin conexión con GitHub"; exit 0; }
tag=$(printf '%s' "$json" | sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -1)
url=$(printf '%s' "$json" | sed -n 's/.*"browser_download_url": *"\([^"]*-chrome\.zip\)".*/\1/p' | head -1)
[ -n "$tag" ] && [ -n "$url" ] || { log "la release no tiene zip de Chrome todavía"; exit 0; }

current=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$EXT/manifest.json" 2>/dev/null | head -1 || true)
[ "$current" = "$tag" ] && exit 0

tmp=$(mktemp -d)
curl -fsSL "$url" -o "$tmp/ext.zip"
unzip -q "$tmp/ext.zip" -d "$tmp/x"
src=$(dirname "$(find "$tmp/x" -maxdepth 3 -name manifest.json | head -1)")
[ -f "$src/manifest.json" ] || { log "zip sin manifest.json"; exit 1; }
rsync -a --delete "$src/" "$EXT/"
log "actualizado ${current:-nada} -> $tag"
UPDATER
chmod +x "$DEST/actualizar.sh"

# --- Ayudante (native messaging): la extensión lo llama cuando hay versión nueva ---
cat > "$DEST/ayudante.pl" <<'HOST'
#!/usr/bin/perl
# Protocolo de Chrome: 4 bytes de largo + JSON, por stdin/stdout.
use strict;
use warnings;
binmode STDIN;
binmode STDOUT;
my $dir = "$ENV{HOME}/Library/Application Support/Moonly Stream";
my $len = '';
exit 0 unless read(STDIN, $len, 4) == 4;
my $msg = '';
read(STDIN, $msg, unpack('V', $len));
my $ok = 0;
if ($msg =~ /"cmd"\s*:\s*"update"/) {
  $ok = system('/bin/bash', "$dir/actualizar.sh") == 0 ? 1 : 0;
}
my $ver = '';
if (open(my $f, '<', "$dir/extension/manifest.json")) {
  local $/;
  my $m = <$f>;
  ($ver) = $m =~ /"version"\s*:\s*"([^"]+)"/;
  $ver //= '';
}
my $out = sprintf('{"ok":%s,"version":"%s"}', $ok ? 'true' : 'false', $ver);
print pack('V', length($out)) . $out;
HOST
chmod +x "$DEST/ayudante.pl"

HOST_JSON=$(cat <<JSON
{
  "name": "$HOST_NAME",
  "description": "Moonly Stream: actualiza la extensión desde GitHub",
  "path": "$DEST/ayudante.pl",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
JSON
)
for b in "Google/Chrome" "Google/Chrome Beta" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Vivaldi"; do
  base="$HOME/Library/Application Support/$b"
  [ -d "$base" ] || continue
  mkdir -p "$base/NativeMessagingHosts"
  printf '%s\n' "$HOST_JSON" > "$base/NativeMessagingHosts/$HOST_NAME.json"
done

# --- Tarea programada: al iniciar sesión y cada hora ---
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

# --- Migración: la versión anterior del instalador usaba ~/Moonly Stream ---
if [ -d "$HOME/Moonly Stream" ] && [ -f "$HOME/Moonly Stream/actualizar.sh" ]; then
  rm -rf "$HOME/Moonly Stream"
  echo "Quité la carpeta anterior ~/Moonly Stream."
fi

echo
echo "Listo. Moonly Stream quedó instalada y se actualiza sola."
echo "Solo la primera vez: abre chrome://extensions, activa «Modo de desarrollador»,"
echo "pulsa «Cargar descomprimida» y pega esta ruta (Cmd+Shift+G):"
echo "  $DEST/extension"
echo "Tus ajustes se respaldan en tu cuenta de Google y vuelven solos."
