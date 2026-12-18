#!/bin/sh
set -e
# Migrationen bei jedem Start auf den neuesten Stand bringen (idempotent).
alembic upgrade head
exec uvicorn spliddy_api.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='*'
