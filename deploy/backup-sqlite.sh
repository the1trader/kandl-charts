#!/usr/bin/env bash
# Safe online SQLite WAL backup for Kandl Charts Hub (Docker or local).
# Uses SQLite VACUUM INTO inside the running container so WAL writes never corrupt the snapshot.
# Recommended cron (daily at 03:00 UTC):
#   0 3 * * * /opt/kandl-charts/deploy/backup-sqlite.sh /var/backups/kandl 14 >> /var/log/kandl-backup.log 2>&1

set -euo pipefail

BACKUP_DIR="${1:-/var/backups/kandl}"
KEEP_DAYS="${2:-14}"
CONTAINER="${KANDL_CONTAINER:-kandl-hub}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/kandl-${STAMP}.sqlite"

mkdir -p "${BACKUP_DIR}"

docker exec "${CONTAINER}" node -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync("/data/kandl.sqlite");
  db.exec("VACUUM INTO '\''/data/kandl-backup-tmp.sqlite'\''");
  db.close();
'
docker cp "${CONTAINER}:/data/kandl-backup-tmp.sqlite" "${OUT_FILE}"
docker exec "${CONTAINER}" rm -f /data/kandl-backup-tmp.sqlite
gzip -f "${OUT_FILE}"

# Prune backups older than KEEP_DAYS
find "${BACKUP_DIR}" -name 'kandl-*.sqlite.gz' -type f -mtime "+${KEEP_DAYS}" -delete
echo "[$(date -u +%FT%TZ)] Backup written: ${OUT_FILE}.gz"
