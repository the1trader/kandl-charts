# Kandl Charts — Cloudflare Shield + Oracle Cloud ARM Failover Runbook

Use **Fly.io** (`1x shared-cpu-1x`, 256 MB, fixed ~$2.09/mo + hard 120-viewer & 5 GB/day egress caps) while traffic is <100 users, and keep **Oracle Cloud Always Free ARM** (`VM.Standard.A1.Flex`, up to 4 OCPU / 24 GB RAM / **10 TB/month free outbound bandwidth**) ready as your zero-bill failover when users spike.

---

## Part 1 — Cloudflare Setup (Do This First — Works With Both Fly.io & Oracle)

1. **Add your domain to Cloudflare (Free plan)** and create a proxied (Orange Cloud) record:
   - While on Fly.io: `CNAME` `hub` → `kandl-charts.fly.dev` (Proxied)
   - When failing over to Oracle Cloud: switch `hub` → `A` record `<ORACLE_VM_PUBLIC_IP>` (Proxied)
2. **SSL/TLS mode:** Set to **Full (strict)**.
3. **WAF Rate Limiting Rules (Free tier includes custom rules + rate limit rule):**
   - **Rule 1 (Auth brute-force protection):**
     - Match: `URI Path starts with "/api/auth/"`
     - Rate: `15 requests per 1 minute` per IP → Action: `Block` (or `Managed Challenge`)
   - **Rule 2 (Bot Fight Mode):** Security → Bots → enable **Bot Fight Mode** (free).
   - **Rule 3 (Under Attack Switch):** If a spike ever happens, flip **Under Attack Mode** ON in Cloudflare Overview — zero packets hit Fly.io/Oracle without passing JS challenge.
4. **Tell Kandl Hub to trust `CF-Connecting-IP` ONLY after Cloudflare proxy is active:**
   - On Fly.io: set `TRUST_CLOUDFLARE = '1'` in `fly.toml` (or `flyctl secrets set TRUST_CLOUDFLARE=1`) once traffic flows exclusively through your Cloudflare domain.
   - Update Vercel `VITE_HUB_URL=https://hub.<yourdomain>` and `ALLOWED_ORIGINS` + `vercel.json` CSP `connect-src` to include `https://hub.<yourdomain> wss://hub.<yourdomain>`.

---

## Part 2 — Provision Oracle Cloud Always Free ARM Backup VM (~10 min)

1. **Create Instance** in Oracle Cloud Console (Singapore `ap-singapore-1` matches your Fly `sin` latency):
   - Image: **Ubuntu 24.04 Minimal aarch64**
   - Shape: **VM.Standard.A1.Flex** — `2 OCPU`, `12 GB RAM` (Always Free allows up to `4 OCPU / 24 GB RAM`, 200 GB boot volume, **10 TB/mo free egress**).
2. **Lock down Security List / Firewall (CRITICAL):**
   - Allow TCP `22` ONLY from your home IP (or Oracle Bastion).
   - Allow TCP `80` and `443` **ONLY from Cloudflare IPv4/IPv6 ranges** (`https://www.cloudflare.com/ips/`), so attackers can NEVER bypass Cloudflare by hitting the VM IP directly.
   - Never expose port `3000` or `18080` publicly.
3. **Install Docker & clone Kandl Charts on the VM:**
   ```bash
   sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git
   sudo usermod -aG docker "$USER" && newgrp docker
   git clone <your-repo-url> /opt/kandl-charts
   cd /opt/kandl-charts
   cp .env.example .env
   ```
4. **Configure `/opt/kandl-charts/.env`:**
   - Copy secrets (`CTRADER_*`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `BRIDGE_TOKEN`, `ACCESS_TOKENS`, `USER_TIERS`) from your password manager / Fly secrets.
   - Set:
     ```env
     HUB_DOMAIN=hub.<yourdomain>
     PUBLIC_WATCH_ENABLED=1
     MAX_TOTAL_WS=2000
     MAX_ANON_WS=1200
     MAX_ANON_WS_PER_IP=5
     MAX_DAILY_EGRESS_MB=50000
     TRUST_CLOUDFLARE=1
     ALLOWED_ORIGINS=https://kandl-charts.vercel.app,https://<yourdomain>
     # Keep 0 while Fly.io is still polling @kandlchartsbot! Flip to 1 right when Fly.io stops.
     TELEGRAM_POLL_ENABLED=0
     ```
5. **Migrate SQLite user data from Fly.io → Oracle (zero data loss):**
   ```bash
   # On your Mac — grab a clean snapshot from Fly.io:
   ~/.fly/bin/flyctl ssh sftp get /data/kandl.sqlite ./kandl-fly-snapshot.sqlite -a kandl-charts
   # Copy to Oracle VM and place into Docker volume:
   scp ./kandl-fly-snapshot.sqlite ubuntu@<ORACLE_IP>:/tmp/kandl.sqlite
   ```
   On the Oracle VM:
   ```bash
   cd /opt/kandl-charts/deploy
   docker compose up -d --build
   docker compose stop kandl-hub
   docker cp /tmp/kandl.sqlite kandl-hub:/data/kandl.sqlite
   rm -f /tmp/kandl.sqlite
   docker compose up -d
   ```
6. **Switchover (< 60 seconds):**
   - Stop Fly.io polling (`TELEGRAM_POLL_ENABLED=0` or scale Fly to 0) and set `TELEGRAM_POLL_ENABLED=1` on Oracle `.env` (`docker compose up -d`).
   - In Cloudflare DNS, change `hub` from Fly CNAME → Oracle VM `A` record.
   - Verify `curl -sS https://hub.<yourdomain>/api/health` returns `"ok":true`, `"bridgeConnected":true`, `"staleCount":0`.
7. **Enable nightly encrypted SQLite backups:**
   ```bash
   chmod +x /opt/kandl-charts/deploy/backup-sqlite.sh
   (crontab -l 2>/dev/null; echo "0 3 * * * /opt/kandl-charts/deploy/backup-sqlite.sh /var/backups/kandl 14 >> /var/log/kandl-backup.log 2>&1") | crontab -
   ```
