# spliddy

Selbst gehosteter Ersatz für die iOS-App „Splid“: gemeinsame Ausgaben erfassen und fair aufteilen. Python-Monorepo mit Postgres 18, später mit eigenem MCP-Server.

## Struktur

```
apps/
  api/        FastAPI-Backend (Python 3.13, uv, SQLAlchemy, Alembic)
  web/        PWA-Frontend (React, Vite, Tailwind), wird von der API mit ausgeliefert
Dockerfile    einziges Image (Build-Kontext Repo-Root): baut apps/web und packt es zur API
compose.yaml  Stack für lokal (app + Postgres 18)
```

## Lokal starten

```bash
cp .env.example .env
docker compose up --build
curl localhost:8000/health/db
```

## Entwickeln mit Hot Reload

```bash
./scripts/dev.sh
```

Startet Postgres 18 per `docker compose` (nur auf `127.0.0.1:5432` erreichbar), wendet die Alembic-Migrationen an und startet dann die API mit `uvicorn --reload` auf http://localhost:8000 und die PWA mit Vite auf http://localhost:5173. Änderungen in `apps/api` und `apps/web` werden sofort übernommen. Ctrl+C beendet API und Vite, die Datenbank läuft weiter (`docker compose stop db`).

Ist Port 8000 belegt (etwa vom `api`-Container aus `docker compose up`), mit `API_PORT=8001 ./scripts/dev.sh` ausweichen, der Vite-Proxy folgt automatisch.

## Frontend (PWA)

`apps/web` ist eine installierbare Web-App. Auf dem iPhone in Safari öffnen, „Teilen“ → „Zum Home-Bildschirm“, dann startet sie ohne Browserleiste wie eine App, funktioniert offline und kann Mitteilungen schicken.

- `src/api.ts`: Typen, `fetch`-Wrapper, Geldformatierung
- `src/queries.ts`: TanStack Query. Der Cache liegt in IndexedDB; neue, geänderte und gelöschte Einträge werden offline als pausierte Mutationen gespeichert und beim nächsten Online-Sein gesendet (client-seitige IDs, doppelt senden ist harmlos)
- `src/lastGroup.ts`: merkt sich pro Gerät die zuletzt geöffnete Gruppe, die App startet dann direkt dort
- `src/passkey.ts`: WebAuthn im Browser, `src/push.ts`: Web-Push, `public/push-sw.js`: Push im Service Worker
- `src/screens/`: Login/Einladung, Gruppen, Gruppe (Ausgaben, Salden, Statistik), Eintrag, Gruppeneinstellungen, Einstellungen (Passkeys, MCP, Splid-Import)

```bash
cd apps/web
npm install
npm run dev      # http://localhost:5173, /api und /health gehen an localhost:8000
npm run build    # nach dist/
```

Im Docker-Image landet `dist/` unter `/app/web`, FastAPI liefert es aus (siehe Ende von `main.py`). Unbekannte Pfade bekommen `index.html`, damit das Client-Routing funktioniert. API-Routen kommen künftig unter `/api/`.

## Backend-API

Alle Routen liegen unter `/api/` (OpenAPI-Doku unter `/docs`). Die wichtigsten Bausteine in `apps/api/src/spliddy_api/`:

| Modul | Inhalt |
|---|---|
| `auth.py` | Anmeldung per Passkey (WebAuthn), Sitzungs-Cookie, Login-Links für neue Geräte, persönliche API-Tokens |
| `groups.py` | Gruppen, Mitglieder (auch ohne Konto), Vorschläge aus gemeinsamen Gruppen, Einladungslinks, Fremdwährungen mit Kurs |
| `entries.py` | Ausgaben, Einnahmen, Überweisungen; Aufteilung gleich/Anteile/Prozent/Beträge, mehrere Zahlende; Salden, Ausgleich, Suche, Statistik, Verlauf, Papierkorb |
| `money.py` | Cent-genaues Aufteilen und Ausgleich mit wenigen Überweisungen |
| `extras.py` | Belegfotos, Wechselkurse (EZB via frankfurter.app), Export als CSV und PDF |
| `recurring.py` | Wiederkehrende Einträge (wöchentlich, monatlich, jährlich) |
| `splid_import.py` | Import der PDF-„Zusammenfassung“ aus Splid |
| `push.py` | Web-Push-Mitteilungen bei neuen Einträgen |
| `mcp_server.py` | MCP-Server für KI-Agents (Claude, ChatGPT, Cursor, eigene) unter `/mcp` |

**Konten:** Wer die App ohne Konto öffnet, trägt direkt eine erste Ausgabe ein. Dabei entsteht im Hintergrund ein Gast-Konto (nur Cookie), danach fragt die App, mit wem geteilt wird, und bietet den Einladungslink an. Später macht ein Passkey das Gast-Konto zum echten Konto. Meldet sich ein Gast mit einem bestehenden Passkey an, wandern seine Gruppen in dieses Konto. Gast-Konten, die 90 Tage nicht benutzt wurden, werden samt Gruppen, die sonst niemand sieht, gelöscht. Neue Gast-Konten sind auf 20 pro IP und Stunde begrenzt (`GUEST_LIMIT_PER_HOUR`). Mit `OPEN_SIGNUP=0` geht das nur noch per Einladungslink, und das erste Konto legt sich wie bisher per Passkey an. Passkeys sind an die Domain gebunden (automatisch der aufgerufene Host, fest setzbar per `RP_ID`).

**Passkey verloren / Domain gewechselt:** Im Server-Container (z. B. Coolify → Terminal) `python -m spliddy_api.cli login-link <Name> --base-url https://<domain>` ausführen. Der ausgegebene Einmal-Link (60 Minuten gültig) legt einen neuen Passkey für diesen Nutzer an. `python -m spliddy_api.cli users` listet alle Nutzer.

**Push:** VAPID-Schlüssel werden beim ersten Bedarf erzeugt und in der Datenbank gespeichert. Optional fest vorgeben per `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` (nur in Coolify, nie ins Repo).

**MCP:** In den Einstellungen ein Token anlegen, dann `https://<host>/mcp` mit `Authorization: Bearer <token>` verbinden, oder ohne Header die URL `https://<host>/mcp/<token>`. Tools: `list_groups`, `get_balances`, `list_entries`, `spending_summary`, `add_expense`, `add_transfer`, `edit_entry` (umbenennen/ändern), `delete_entry`, `list_categories`.

### Tests

```bash
cd apps/api
TEST_DATABASE_URL=postgresql://spliddy:change-me@localhost:5432/spliddy_test uv run pytest
```

Die Tests setzen die Test-Datenbank bei jedem Lauf komplett neu auf. Mit `SPLID_PDF=/pfad/zur/zusammenfassung.pdf` läuft zusätzlich der Import einer echten Splid-PDF (die Datei gehört nicht ins Repo).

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

Live: https://spliddy.philipp.reruptioncoolify.com

Coolify-Projekt `spliddy`, Environment `production`:

| Ressource | Typ | Einstellungen |
|---|---|---|
| `spliddy-web-prod` | Application aus diesem GitHub-Repo | Branch `main`, Build Pack **Dockerfile**, Base Directory `/`, Dockerfile `/Dockerfile`, Port `8000`, Health Check `/health` |
| `spliddy-db-prod` | PostgreSQL 18 | Image `postgres:18`, nicht öffentlich erreichbar |

In `spliddy-web-prod` die Umgebungsvariable `DATABASE_URL` auf die **interne** Postgres-URL von `spliddy-db-prod` setzen. Auto-Deploy ist an: ein Push auf `main` baut und deployt neu, Migrationen laufen beim Start. Ausgelöst wird das über einen Push-Webhook am Repo (Settings → Webhooks) auf `https://reruptioncoolify.com/webhooks/source/github/events/manual`, das Secret steht nur in Coolify (GitHub Webhook Secret der App).

`compose.yaml` ist nur für die lokale Entwicklung gedacht.
