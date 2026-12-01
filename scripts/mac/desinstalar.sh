#!/bin/bash
# Quita Moonly Stream de este Mac: tarea programada, ayudante y archivos.
# Tus ajustes siguen respaldados en tu cuenta de Google.
HOST_NAME="com.tvalejo.moonly_stream"
PLIST="$HOME/Library/LaunchAgents/com.tvalejo.moonly-stream.actualizar.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
for b in "Google/Chrome" "Google/Chrome Beta" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Vivaldi"; do
  rm -f "$HOME/Library/Application Support/$b/NativeMessagingHosts/$HOST_NAME.json"
done
rm -rf "$HOME/Library/Application Support/Moonly Stream"
echo "Moonly Stream quitado de este Mac. Quita también la extensión en chrome://extensions."
