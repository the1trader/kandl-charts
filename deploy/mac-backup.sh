#!/usr/bin/env bash
# Kandl hub standby on Thomas's Mac (backup when Fly edges hit).
# Usage: bash deploy/mac-backup.sh
# Prereqs: Docker Desktop or OrbStack running, git, cloudflared (brew install cloudflared).
set -euo pipefail
cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "Install Docker Desktop or OrbStack first."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Start Docker Desktop / OrbStack first."; exit 1; }

if [ ! -f .env ]; then
  cat > .env <<'EOF'
# Kandl Mac standby — fill secrets from Fly dashboard (same values as prod).
NODE_ENV=production
PUBLIC_WATCH_ENABLED=1
SIGNUP_MODE=invite
TELEGRAM_POLL_ENABLED=0
MAX_TOTAL_WS=6000
MAX_ANON_WS=3000
MAX_ANON_WS_PER_IP=5
ANON_MAX_CANDLE_BARS=300
MAX_DAILY_EGRESS_MB=200000
TRUST_CLOUDFLARE=1
APP_BASE_URL=https://kandl.one
HUB_DOMAIN=hub-backup.kandl.one
ALLOWED_ORIGINS=https://kandl.one,https://www.kandl.one,https://kandl.online,https://www.kandl.online
ADMIN_USERS=owner,thomas,the1trader
USER_TIERS=thomas:premium,the1trader:premium
# --- paste from Fly secrets ---
CTRADER_CLIENT_ID=
CTRADER_CLIENT_SECRET=
CTRADER_ACCESS_TOKEN=
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
BRIDGE_TOKEN=
ACCESS_TOKENS=
RESEND_API_KEY=
MAIL_FROM=Kandl <no-reply@kandl.one>
INVITE_ADMIN_TOKEN=
EOF
  echo "Created .env — fill the secret values from Fly dashboard, then re-run."
  exit 0
fi

# Hub only (no Caddy — Cloudflare Tunnel terminates TLS).
export MAX_TOTAL_WS=6000 MAX_ANON_WS=3000 MAX_DAILY_EGRESS_MB=200000
docker compose -f deploy/docker-compose.yml up -d --build kandl-hub

echo "Waiting for hub health..."
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    curl -sS http://127.0.0.1:3000/api/health | head -c 400; echo
    break
  fi
  sleep 2
done

cat <<'EOF'

Hub standby running on http://127.0.0.1:3000
Next: expose via Cloudflare Tunnel (free, no port forwarding):
  brew install cloudflared
  cloudflared tunnel login
  cloudflared tunnel create kandl-mac
  cloudflared tunnel route dns kandl-mac hub-backup.kandl.one
  cloudflared tunnel run --url http://127.0.0.1:3000 kandl-mac
Keep Mac awake while plugged in: System Settings > Battery > Prevent automatic sleeping on power adapter.
Failover: point hub.kandl.online DNS at the tunnel hostname, set TELEGRAM_POLL_ENABLED=1 here and 0 on Fly.
EOF
