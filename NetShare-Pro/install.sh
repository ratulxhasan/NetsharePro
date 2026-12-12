#!/usr/bin/env bash
set -euo pipefail

echo "=== NetShare Pro v1.0.0 Installer ==="

# 1. Android/Termux Environment Check
IS_TERMUX=0
if [[ -d "/data/data/com.termux" ]] || [[ -n "${TERMUX_VERSION:-}" ]]; then
  IS_TERMUX=1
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
  pkg install -y python openssh cloudflared iproute2 libffi openssl
  # Install Termux prebuilt crypto wheels so paramiko installs without Rust/C build errors
  pkg install -y python-cryptography python-bcrypt python-pynacl 2>/dev/null || true
fi

# 4. Python Environment Setup
INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${INSTALL_DIR}"

if [[ ! -d ".venv" ]]; then
  if [[ "${IS_TERMUX}" -eq 1 ]]; then
    python3 -m venv --system-site-packages .venv
  else
    python3 -m venv .venv
  fi
fi
# shellcheck disable=SC1091
source .venv/bin/activate

# 5. Dependencies Installation
pip install --upgrade pip
if ! pip install -r requirements.txt; then
  echo "Warning: Full requirements install hit an error; retrying core packages without optional SFTP C-extensions..."
  pip install flask jinja2 pyftpdlib wsgidav cheroot qrcode rich
  pip install paramiko || echo "Note: Install 'pkg install -y python-cryptography rust binutils' for SFTP support."
fi

# 6. Storage Permission Setup (Termux Non-root)
# Repair fake regular ~/storage/shared directory if previously created empty
if [[ -d "${HOME}/storage/shared" && ! -L "${HOME}/storage/shared" ]]; then
  rmdir "${HOME}/storage/shared/NetShare" 2>/dev/null || true
  rmdir "${HOME}/storage/shared" 2>/dev/null || true
fi

if command -v termux-setup-storage >/dev/null 2>&1; then
  echo "Requesting Termux storage permission (please tap Allow on Android popup)..."
  termux-setup-storage || true
fi

# Only create NetShare subfolder if Termux storage link actually exists
if [[ -e "${HOME}/storage/shared" ]]; then
  mkdir -p "${HOME}/storage/shared/NetShare" 2>/dev/null || true
fi
mkdir -p data logs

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

if command -v termux-fix-shebang >/dev/null 2>&1; then
  termux-fix-shebang "${BIN_DIR}/netshare" "${BIN_DIR}/netshare-uninstall" 2>/dev/null || true
fi

echo "Installation complete! Run 'netshare' to launch NetShare Pro."
echo "Note (Android 11-16): If folders look empty, enable 'Allow management of all files' for Termux in Android Settings -> Apps -> Termux -> Permissions."
