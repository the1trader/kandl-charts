#!/usr/bin/env bash
# Kandl Linux VPS Setup — Ubuntu 24.04+ (x86_64 required for Wine + MetaTrader 5)
# Note: On Oracle Cloud ARM64 (Ampere), run Docker Hub+Caddy there and run MT5 on an x86 node over SSH/WireGuard.
set -euo pipefail

echo "=== Kandl VPS Setup ==="
ARCH=$(uname -m)
echo "Architecture: $ARCH"

sudo apt-get update -y
sudo apt-get install -y curl git ca-certificates gnupg

# Install Docker + Compose plugin if missing
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
fi

if [ "$ARCH" = "x86_64" ]; then
  echo "Installing Wine + Xvfb for headless MT5..."
  sudo dpkg --add-architecture i386
  sudo mkdir -pm755 /etc/apt/keyrings
  wget -O - https://dl.winehq.org/wine-builds/winehq.key | sudo gpg --dearmor -o /etc/apt/keyrings/winehq-archive.key
  sudo apt-get update -y
  sudo apt-get install -y xvfb wine wine32 || true
else
  echo "WARNING: $ARCH detected. Wine+MT5 requires x86_64. Hub + Caddy Docker containers still run natively on $ARCH."
fi

echo "Done. Next:"
echo "  1. cp .env.example .env && nano .env"
echo "  2. Edit deploy/Caddyfile with your domain"
echo "  3. cd deploy && docker compose up -d --build"
