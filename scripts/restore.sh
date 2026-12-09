#!/usr/bin/env bash
# Restore a backup made by scripts/backup.sh.   Usage: ./scripts/restore.sh backups/bookingbot-YYYYMMDD-HHMMSS.sql.gz
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
[ -f .env ] && . ./.env
set +a

FILE="${1:?usage: $0 <backup.sql.gz>}"
[ -f "$FILE" ] || { echo "No such file: $FILE" >&2; exit 1; }
read -r -p "This REPLACES the current database with $FILE. Type 'yes' to continue: " ANSWER
[ "$ANSWER" = "yes" ] || { echo "Aborted"; exit 1; }

docker compose stop app cron
gunzip -c "$FILE" | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-bookingbot}"
docker compose up -d migrate app cron
echo "Restored from $FILE"
