#!/bin/bash
# Quita la actualización automática de Moonly Stream (no borra la extensión ni tus ajustes).
PLIST="$HOME/Library/LaunchAgents/com.tvalejo.moonly-stream.actualizar.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
echo "Actualización automática desactivada. La carpeta ~/Moonly Stream sigue ahí."
