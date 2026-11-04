#!/bin/bash
# Parrot Desktop - Linux Auto-Installer
# Usage: curl -fsSL https://raw.githubusercontent.com/goyalaakarsh/parrot/main/install.sh | bash

set -e

echo ""
echo "  [+] Parrot Desktop Auto-Installer"
echo "  =================================="
echo ""

REPO="goyalaakarsh/parrot"
API_URL="https://api.github.com/repos/$REPO/releases/latest"

echo "[*] Checking latest release from GitHub..."

LATEST_VERSION=$(curl -fsSL "$API_URL" | grep '"tag_name"' | sed -E 's/.*"([^"]+)".*/\1/')

if [ -z "$LATEST_VERSION" ]; then
    echo "[-] Failed to fetch latest version."
    exit 1
fi

echo "[+] Latest version: $LATEST_VERSION"

DEB_URL="https://github.com/$REPO/releases/download/$LATEST_VERSION/Parrot_${LATEST_VERSION#v}_amd64.deb"
TEMP_DEB="/tmp/parrot_$LATEST_VERSION.deb"

echo "[*] Downloading $DEB_URL..."
curl -fSL -o "$TEMP_DEB" "$DEB_URL"

echo "[*] Installing Parrot..."
sudo dpkg -i "$TEMP_DEB" || sudo apt-get install -f -y

rm -f "$TEMP_DEB"

echo ""
echo "[+] Parrot $LATEST_VERSION installed successfully!"
echo "[+] Launch 'Parrot' from your app menu or press Ctrl+Shift+Space!"
echo ""
