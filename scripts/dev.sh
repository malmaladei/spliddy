#!/usr/bin/env bash
# Lokale Entwicklung mit Hot Reload:
#   Postgres 18 im Container, API per uvicorn --reload und PWA per Vite auf dem Host.
# Beenden mit Ctrl+C (stoppt API und Vite, die Datenbank läuft weiter: docker compose stop db).
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || cp .env.example .env
set -a; . ./.env; set +a

export DATABASE_URL="postgresql://${POSTGRES_USER:-spliddy}:${POSTGRES_PASSWORD:-change-me}@localhost:${POSTGRES_PORT:-5432}/${POSTGRES_DB:-spliddy}"

export API_PORT="${API_PORT:-8000}"

docker compose up -d --wait db

(cd apps/api && uv sync && uv run alembic upgrade head)
(cd apps/web && [ -d node_modules ] || npm install)

trap 'kill 0' EXIT INT TERM
(cd apps/api && uv run uvicorn spliddy_api.main:app --reload --port "$API_PORT") &
(cd apps/web && npm run dev) &
wait
