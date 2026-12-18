from typing import Annotated

from fastapi import Depends, FastAPI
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
