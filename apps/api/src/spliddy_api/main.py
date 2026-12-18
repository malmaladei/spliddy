import asyncio
import contextlib
import os
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from spliddy_api import auth, entries, extras, groups, push, recurring, splid_import
from spliddy_api.db import get_session
from spliddy_api.mcp_server import MCPAuthMiddleware, lifespan_manager


@contextlib.asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    task = None
    if os.environ.get("DATABASE_URL") and os.environ.get("DISABLE_SCHEDULER") != "1":
        task = asyncio.create_task(recurring.scheduler())
    async with lifespan_manager():
        yield
    if task:
        task.cancel()


app = FastAPI(title="spliddy", lifespan=lifespan)
for module in (auth, groups, entries, extras, recurring, push, splid_import):
    app.include_router(module.router)
app.include_router(auth.users_router)
app.add_middleware(MCPAuthMiddleware)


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
        if path.startswith(("api/", "mcp")):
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
