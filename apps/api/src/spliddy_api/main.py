import os
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from spliddy_api.db import get_session

app = FastAPI(title="spliddy")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/health/db")
def health_db(session: Annotated[Session, Depends(get_session)]) -> dict[str, str]:
    version = session.execute(text("show server_version")).scalar_one()
    revision = session.execute(text("select version_num from alembic_version")).scalar_one_or_none()
    return {"status": "ok", "postgres": str(version), "migration": revision or "none"}


# --- PWA ausliefern (apps/web, im Docker-Image nach /app/web gebaut) ---
# Muss nach allen API-Routen stehen, weil die Catch-all-Route sonst alles abfängt.
WEB_DIR = Path(os.environ.get("WEB_DIR", Path(__file__).resolve().parents[2] / "web")).resolve()
NO_CACHE = {"Cache-Control": "no-cache"}

if WEB_DIR.is_dir():

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(status_code=404)
        file = (WEB_DIR / path).resolve()
        if path and file.is_file() and file.is_relative_to(WEB_DIR):
            # Gehashte Assets dürfen ewig gecacht werden, sw.js & Co. nicht.
            if path.startswith("assets/"):
                return FileResponse(file, headers={"Cache-Control": "public, max-age=31536000, immutable"})
            return FileResponse(file, headers=NO_CACHE)
        if "." in path.rsplit("/", 1)[-1]:
            raise HTTPException(status_code=404)
        return FileResponse(WEB_DIR / "index.html", headers=NO_CACHE)
