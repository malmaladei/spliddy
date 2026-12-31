"""Wiederkehrende Einträge (Miete, Abos). Fällige Einträge werden beim Start, stündlich und
beim Öffnen einer Gruppe angelegt."""

import asyncio
import calendar
import logging
import uuid
from datetime import date as Date
from datetime import timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from spliddy_api.auth import CurrentUser
from spliddy_api.db import get_session, session_factory
from spliddy_api.entries import EntryIn, apply_entry, create_entry
from spliddy_api.groups import get_group_for
from spliddy_api.models import Entry, Group, Recurring, User

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["recurring"])
DB = Annotated[Session, Depends(get_session)]
Frequency = Literal["weekly", "monthly", "yearly"]


def advance(start: Date, frequency: str, interval: int, n: int) -> Date:
    """n-tes Vorkommen ab `start` (n=0 ist `start`). Monatsenden werden sauber gekappt."""
    if frequency == "weekly":
        return start + timedelta(weeks=interval * n)
    months = interval * n * (12 if frequency == "yearly" else 1)
    y, m = divmod(start.month - 1 + months, 12)
    year, month = start.year + y, m + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return Date(year, month, day)


class RecurringIn(BaseModel):
    template: EntryIn
    frequency: Frequency = "monthly"
    interval: int = Field(default=1, ge=1, le=52)
    start_date: Date
    end_date: Date | None = None
    active: bool = True


def recurring_json(r: Recurring) -> dict:
    return {
        "id": str(r.id),
        "template": r.template,
        "frequency": r.frequency,
        "interval": r.interval,
        "start_date": r.start_date.isoformat(),
        "next_date": r.next_date.isoformat(),
        "end_date": r.end_date.isoformat() if r.end_date else None,
        "active": r.active,
    }


def _validate_template(db: Session, g: Group, body: RecurringIn) -> dict:
    # Probelauf, damit Fehler sofort auffallen und nicht erst beim Anlegen.
    apply_entry(db, g, Entry(group_id=g.id), body.template)
    return body.template.model_dump(mode="json", exclude={"id", "date"})


def _occurrence_index(r: Recurring) -> int:
    n = 0
    while advance(r.start_date, r.frequency, r.interval, n) < r.next_date:
        n += 1
    return n


def run_due(db: Session, group_id: uuid.UUID | None = None, today: Date | None = None) -> int:
    """Alle fälligen Vorkommen anlegen. Idempotent durch deterministische Eintrags-IDs."""
    today = today or Date.today()
    stmt = select(Recurring).where(Recurring.active.is_(True), Recurring.next_date <= today).with_for_update(skip_locked=True)
    if group_id:
        stmt = stmt.where(Recurring.group_id == group_id)
    created = 0
    for r in db.scalars(stmt).all():
        g = db.get(Group, r.group_id)
        if not g or g.deleted_at:
            continue
        author = db.get(User, r.created_by) if r.created_by else None
        n = _occurrence_index(r)
        while True:
            when = advance(r.start_date, r.frequency, r.interval, n)
            if when > today or (r.end_date and when > r.end_date):
                break
            entry_id = uuid.uuid5(r.id, when.isoformat())
            body = EntryIn.model_validate({**r.template, "id": str(entry_id), "date": when.isoformat()})
            try:
                _, was_new = create_entry(db, g, author, body, recurring_id=r.id)
                created += was_new
            except HTTPException as e:
                log.warning("Wiederkehrender Eintrag %s übersprungen: %s", r.id, e.detail)
            n += 1
        r.next_date = advance(r.start_date, r.frequency, r.interval, n)
        if r.end_date and r.next_date > r.end_date:
            r.active = False
        db.commit()
    return created


async def scheduler() -> None:
    while True:
        try:
            await asyncio.to_thread(_run_all)
        except Exception:  # noqa: BLE001
            log.exception("Wiederkehrende Einträge fehlgeschlagen")
        await asyncio.sleep(3600)


def _run_all() -> None:
    from spliddy_api.auth import cleanup_guests

    with session_factory()() as db:
        run_due(db)
    with session_factory()() as db:
        n = cleanup_guests(db)
        if n:
            log.info("%s alte Gast-Konten gelöscht", n)


@router.get("/groups/{group_id}/recurring")
def list_recurring(group_id: uuid.UUID, user: CurrentUser, db: DB) -> list[dict]:
    g = get_group_for(db, user, group_id)
    return [recurring_json(r) for r in db.scalars(select(Recurring).where(Recurring.group_id == g.id).order_by(Recurring.created_at))]


@router.post("/groups/{group_id}/recurring")
def create_recurring(group_id: uuid.UUID, body: RecurringIn, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    template = _validate_template(db, g, body)
    r = Recurring(
        group_id=g.id,
        template=template,
        frequency=body.frequency,
        interval=body.interval,
        start_date=body.start_date,
        next_date=body.start_date,
        end_date=body.end_date,
        active=body.active,
        created_by=user.id,
    )
    db.add(r)
    db.commit()
    run_due(db, g.id)
    db.refresh(r)
    return recurring_json(r)


@router.put("/recurring/{rec_id}")
def update_recurring(rec_id: uuid.UUID, body: RecurringIn, user: CurrentUser, db: DB) -> dict:
    r = db.get(Recurring, rec_id)
    if not r:
        raise HTTPException(404)
    g = get_group_for(db, user, r.group_id)
    r.template = _validate_template(db, g, body)
    if body.start_date != r.start_date or body.frequency != r.frequency or body.interval != r.interval:
        # Neuer Rhythmus: ab dem nächsten Termin nach heute weiterzählen.
        r.start_date, r.frequency, r.interval = body.start_date, body.frequency, body.interval
        n = 0
        while advance(r.start_date, r.frequency, r.interval, n) <= Date.today() and r.start_date <= Date.today():
            n += 1
        r.next_date = advance(r.start_date, r.frequency, r.interval, n) if r.start_date <= Date.today() else r.start_date
    r.end_date = body.end_date
    r.active = body.active
    db.commit()
    return recurring_json(r)


@router.delete("/recurring/{rec_id}")
def delete_recurring(rec_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    r = db.get(Recurring, rec_id)
    if not r:
        raise HTTPException(404)
    get_group_for(db, user, r.group_id)
    db.delete(r)
    db.commit()
    return {"ok": True}
