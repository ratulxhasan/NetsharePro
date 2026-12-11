#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

echo "=== NetShare Pro v1.0.0 Installer ==="

# 1. Android/Termux Environment Check
if [[ ! -d "/data/data/com.termux" ]] && [[ -z "${TERMUX_VERSION:-}" ]]; then
  echo "Warning: Termux environment not detected. Proceeding in standard Linux mode."
fi

# 2. ARM64 Architecture Check
ARCH="$(uname -m)"
echo "Detected architecture: ${ARCH}"
if [[ "${ARCH}" != "aarch64" && "${ARCH}" != "arm64" ]]; then
  echo "Note: Optimized for ARM64 (aarch64); continuing on ${ARCH}."
fi

# 3. Required Package Installation
if command -v pkg >/dev/null 2>&1; then
  pkg update -y
  pkg install -y python openssh cloudflared iproute2
fi

# 4. Python Environment Setup
INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${INSTALL_DIR}"

if [[ ! -d ".venv" ]]; then
  python3 -m venv .venv
fi
# shellcheck disable=SC1091
source .venv/bin/activate

# 5. Dependencies Installation
pip install --upgrade pip
pip install -r requirements.txt

# 6. Storage Permission Setup (Termux Non-root)
if command -v termux-setup-storage >/dev/null 2>&1; then
  termux-setup-storage || true
fi
mkdir -p "${HOME}/storage/shared/NetShare" data logs

# 7 & 8. Configuration Creation & Database Initialization
python3 - <<'PY'
from core.config_manager import ConfigManager
from database.database import Database
ConfigManager()
Database()
print("Configuration and SQLite database initialized.")
PY

# 9. Command Registration
BIN_DIR="${PREFIX:-/usr/local}/bin"
mkdir -p "${BIN_DIR}"

cat > "${BIN_DIR}/netshare" <<EOF
#!/usr/bin/env bash
cd "${INSTALL_DIR}"
source "${INSTALL_DIR}/.venv/bin/activate"
exec python3 "${INSTALL_DIR}/main.py" "\$@"
EOF
chmod +x "${BIN_DIR}/netshare"

cat > "${BIN_DIR}/netshare-uninstall" <<EOF
#!/usr/bin/env bash
exec bash "${INSTALL_DIR}/uninstall.sh" "\$@"
EOF
chmod +x "${BIN_DIR}/netshare-uninstall"

echo "Installation complete! Run 'netshare' to launch NetShare Pro."
