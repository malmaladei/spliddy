# spliddy

Selbst gehosteter Ersatz für die iOS-App „Splid“: gemeinsame Ausgaben erfassen und fair aufteilen. Python-Monorepo mit Postgres 18, später mit eigenem MCP-Server.

## Struktur

```
apps/
  api/        FastAPI-Backend (Python 3.13, uv, SQLAlchemy, Alembic)
compose.yaml  Stack für lokal und Coolify (api + Postgres 18)
```

## Lokal starten

```bash
cp .env.example .env
docker compose up --build
curl localhost:8000/health/db
```

## Datenbank und Migrationen (Alembic)

Modelle liegen in `apps/api/src/spliddy_api/models.py` (Basis: `spliddy_api.db.Base`), Migrationen in `apps/api/migrations/versions/`. Der API-Container führt beim Start `alembic upgrade head` aus, ein Deployment bringt die Datenbank also automatisch auf den neuesten Stand.

```bash
cd apps/api
export DATABASE_URL=postgresql://spliddy:change-me@localhost:5432/spliddy
uv run alembic revision --autogenerate -m "expenses anlegen"   # Migration aus Modelländerungen erzeugen
uv run alembic upgrade head                                     # anwenden
uv run alembic downgrade -1                                     # letzte zurückrollen
```

Autogenerierte Migrationen vor dem Commit immer durchlesen.

## Deployment (Coolify)

Coolify-Projekt `spliddy`, Environment `production`:

| Ressource | Typ | Einstellungen |
|---|---|---|
| `spliddy-web-prod` | Application aus diesem GitHub-Repo | Branch `main`, Build Pack **Dockerfile**, Base Directory `/apps/api`, Port `8000`, Health Check `/health` |
| `spliddy-db-prod` | PostgreSQL 18 | Image `postgres:18`, nicht öffentlich erreichbar |

In `spliddy-web-prod` die Umgebungsvariable `DATABASE_URL` auf die **interne** Postgres-URL von `spliddy-db-prod` setzen. Auto-Deploy ist an: ein Push auf `main` baut und deployt neu, Migrationen laufen beim Start.

`compose.yaml` ist nur für die lokale Entwicklung gedacht.
