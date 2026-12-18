import os

import psycopg
from fastapi import FastAPI

app = FastAPI(title="spliddy")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/health/db")
def health_db() -> dict[str, str]:
    with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=3) as conn:
        version = conn.execute("show server_version").fetchone()[0]
    return {"status": "ok", "postgres": version}
