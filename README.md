# spliddy

Selbst gehosteter Ersatz für die iOS-App „Splid“: gemeinsame Ausgaben erfassen und fair aufteilen. Python-Monorepo mit Postgres 18, später mit eigenem MCP-Server.

## Struktur

```
apps/
  api/        FastAPI-Backend (Python 3.13, uv)
compose.yaml  Stack für lokal und Coolify (api + Postgres 18)
```

## Lokal starten

```bash
cp .env.example .env
docker compose up --build
curl localhost:8000/health
```

## Deployment (Coolify)

In Coolify eine neue Ressource vom Typ **Docker Compose** aus diesem GitHub-Repo anlegen, Branch `main`, Compose-Datei `compose.yaml`. Coolify erzeugt das Datenbank-Passwort (`SERVICE_PASSWORD_POSTGRES`) und die Domain für die API (`SERVICE_FQDN_API_8000`). Ein Push auf `main` löst ein neues Deployment aus.
