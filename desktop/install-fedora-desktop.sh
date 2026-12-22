#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_DIR="${HOME}/.local/share/applications"
BIN_DIR="${HOME}/.local/bin"
DESKTOP_FILE="${DESKTOP_DIR}/llamero.desktop"
LAUNCHER_BIN="${BIN_DIR}/llamero"
ICON_PATH="${APP_DIR}/desktop/llamero-icon.svg"

mkdir -p "${DESKTOP_DIR}" "${BIN_DIR}"

# Install standalone 'llamero' command to launch the native desktop GUI from anywhere
cat > "${LAUNCHER_BIN}" <<EOF
#!/usr/bin/env bash
set -euo pipefail
cd "${APP_DIR}"
exec node "${APP_DIR}/desktop/launch.mjs" "\$@"
EOF
chmod +x "${LAUNCHER_BIN}"

# Remove legacy launcher if present
rm -f "${DESKTOP_DIR}/llamad-studio.desktop"

# Install GNOME/KDE Applications menu entry
cat > "${DESKTOP_FILE}" <<EOF
[Desktop Entry]
Name=Llamero
Comment=Offline Local Coding Agent Desktop App & llama.cpp Runtime
Exec=${LAUNCHER_BIN}
Icon=${ICON_PATH}
Terminal=false
Type=Application
Categories=Development;IDE;
StartupWMClass=Llamero
EOF

chmod +x "${DESKTOP_FILE}"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${DESKTOP_DIR}" 2>/dev/null || true
fi

echo "Installed native GUI launcher command at ${LAUNCHER_BIN}"
echo "Installed Fedora Applications menu entry at ${DESKTOP_FILE}"
