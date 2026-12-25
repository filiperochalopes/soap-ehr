#!/bin/sh
# Banco descartável das suítes de integração e E2E (compose.ci.yml).
#   scripts/test-db.sh up    sobe o PostgreSQL de teste e aplica as migrations
#   scripts/test-db.sh down  derruba e apaga tudo
#   scripts/test-db.sh url   imprime a URL (só localhost, credenciais de teste)
set -eu

PORT="${TEST_DB_PORT:-55440}"
URL="postgresql://clinic:clinic_test@127.0.0.1:${PORT}/soap_ehr_test"
cd "$(dirname "$0")/.."

case "${1:-}" in
  up)
    docker compose -f compose.ci.yml up -d --wait
    DATABASE_URL="$URL" ./node_modules/.bin/prisma migrate deploy
    ;;
  down)
    docker compose -f compose.ci.yml down -v
    ;;
  url)
    echo "$URL"
    ;;
  *)
    echo "uso: scripts/test-db.sh up|down|url" >&2
    exit 2
    ;;
esac
