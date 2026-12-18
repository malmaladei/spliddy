"""Test-Setup: echte Postgres-Datenbank aus TEST_DATABASE_URL (Tests werden sonst übersprungen)."""

import os
import secrets

import pytest
from fastapi.testclient import TestClient

TEST_DB = os.environ.get("TEST_DATABASE_URL")


@pytest.fixture(scope="session")
def database():
    if not TEST_DB:
        pytest.skip("TEST_DATABASE_URL nicht gesetzt")
    os.environ["DATABASE_URL"] = TEST_DB
    os.environ["DISABLE_SCHEDULER"] = "1"
    from alembic import command
    from alembic.config import Config

    here = os.path.dirname(os.path.dirname(__file__))
    cfg = Config(os.path.join(here, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(here, "migrations"))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    yield


@pytest.fixture()
def db(database):
    from sqlalchemy import text

    from spliddy_api.db import get_engine, session_factory
    from spliddy_api.models import Base

    with get_engine().begin() as conn:
        names = ", ".join(t.name for t in Base.metadata.sorted_tables)
        conn.execute(text(f"TRUNCATE {names} CASCADE"))
    with session_factory()() as session:
        yield session


@pytest.fixture()
def app(db):
    from spliddy_api.main import app

    return app


def make_user(db, name: str):
    from spliddy_api.auth import hash_token
    from spliddy_api.models import AuthSession, User

    user = User(name=name, webauthn_id=secrets.token_bytes(16))
    db.add(user)
    db.flush()
    token = secrets.token_urlsafe(16)
    db.add(AuthSession(token_hash=hash_token(token), user_id=user.id))
    db.commit()
    return user, token


@pytest.fixture()
def client(app, db):
    """Angemeldet als Philipp."""
    _, token = make_user(db, "Philipp")
    with TestClient(app) as c:
        c.cookies.set("spliddy_session", token)
        yield c


@pytest.fixture()
def other_client(app, db):
    _, token = make_user(db, "Leonie")
    with TestClient(app) as c:
        c.cookies.set("spliddy_session", token)
        yield c
