#!/usr/bin/env bash
# Database backup (docker compose). Keeps the last 14 dumps in ./backups.
# Cron example (daily at 03:30):  30 3 * * * cd /opt/bookingbot && ./scripts/backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
[ -f .env ] && . ./.env
set +a

mkdir -p backups
FILE="backups/bookingbot-$(date +%Y%m%d-%H%M%S).sql.gz"
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-bookingbot}" --no-owner --clean --if-exists | gzip > "$FILE"
# a dump this small means something went wrong
if [ "$(stat -c%s "$FILE" 2>/dev/null || stat -f%z "$FILE")" -lt 1000 ]; then
  echo "Backup looks empty, removing $FILE" >&2
  rm -f "$FILE"
  exit 1
fi
ls -1t backups/bookingbot-*.sql.gz | tail -n +15 | xargs -r rm --
echo "Backup saved: $FILE"
