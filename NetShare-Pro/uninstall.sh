#!/usr/bin/env bash
set -euo pipefail

echo "=== NetShare Pro Uninstaller ==="
BIN_DIR="${PREFIX:-/usr/local}/bin"

rm -f "${BIN_DIR}/netshare" "${BIN_DIR}/netshare-uninstall"

INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
rm -rf "${INSTALL_DIR}/.venv"

echo "Removed netshare commands and Python virtual environment."
echo "Shared files (~/storage/shared/NetShare) and configuration (${INSTALL_DIR}/data) were preserved."
