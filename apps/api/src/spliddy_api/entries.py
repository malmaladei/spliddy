"""Einträge (Ausgaben, Einnahmen, Überweisungen), Salden, Ausgleich, Verlauf, Papierkorb, Statistik."""

import uuid
from datetime import date as Date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import Select, String, and_, case, cast, func, or_, select
from sqlalchemy.orm import Session

from spliddy_api.auth import CurrentUser, now
from spliddy_api.categories import CATEGORIES, emoji_for, guess_category
from spliddy_api.db import get_session
from spliddy_api.groups import get_group_for, member_json
from spliddy_api.models import Entry, EntryEvent, EntryPart, Group, Member, User
from spliddy_api.money import SplitError, cents, compute_owed, settle

router = APIRouter(prefix="/api", tags=["entries"])
DB = Annotated[Session, Depends(get_session)]

Kind = Literal["expense", "income", "transfer"]
SplitMode = Literal["equal", "shares", "percent", "amounts"]


class PayerIn(BaseModel):
    member_id: uuid.UUID
    amount: Decimal | None = None  # None = ganzer Betrag (nur bei genau einer Person)


class SplitIn(BaseModel):
    member_id: uuid.UUID
    weight: Decimal = Decimal(1)


class EntryIn(BaseModel):
    id: uuid.UUID | None = None  # vom Client erzeugt, macht Offline-Sync idempotent
    kind: Kind = "expense"
    title: str = Field(default="", max_length=200)
    emoji: str | None = Field(default=None, max_length=16)
    category: str | None = None
    amount: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    rate: Decimal | None = Field(default=None, gt=0)
    date: Date | None = None
    split_mode: SplitMode = "equal"
    payers: list[PayerIn] = Field(min_length=1)
    split: list[SplitIn] = Field(min_length=1)
    notes: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def _check(self) -> "EntryIn":
        if self.category and self.category not in CATEGORIES:
            raise ValueError(f"Unbekannte Kategorie: {self.category}")
        if self.kind == "transfer" and (len(self.payers) != 1 or len(self.split) != 1):
            raise ValueError("Eine Überweisung hat genau eine Person, die zahlt, und eine, die empfängt")
        return self


# --- Serialisierung -------------------------------------------------------------


def entry_json(e: Entry, users: dict[uuid.UUID, str] | None = None) -> dict:
    return {
        "id": str(e.id),
        "group_id": str(e.group_id),
        "kind": e.kind,
        "title": e.title,
        "emoji": e.emoji or emoji_for(e.category),
        "category": e.category,
        "amount": str(e.amount),
        "currency": e.currency,
        "rate": str(e.rate.normalize()) if e.rate != 1 else "1",
        "amount_group": str(cents(e.amount * e.rate)),
        "date": e.date.isoformat(),
        "split_mode": e.split_mode,
        "parts": [
            {
                "member_id": str(p.member_id),
                "paid": str(p.paid),
                "owed": str(p.owed),
                "weight": str(p.weight.normalize()) if p.weight is not None else None,
            }
            for p in e.parts
        ],
        "notes": e.notes,
        "receipts": [{"id": str(r.id), "content_type": r.content_type, "size": r.size} for r in e.receipts],
        "created_at": e.created_at.isoformat() if e.created_at else None,
        "updated_at": e.updated_at.isoformat() if e.updated_at else None,
        "created_by": (users or {}).get(e.created_by) if e.created_by else None,
        "deleted_at": e.deleted_at.isoformat() if e.deleted_at else None,
        "recurring_id": str(e.recurring_id) if e.recurring_id else None,
    }


def _user_names(db: Session, ids: set[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return {u.id: u.name for u in db.scalars(select(User).where(User.id.in_(ids)))}


# --- Anlegen / Ändern -------------------------------------------------------------


def apply_entry(db: Session, g: Group, e: Entry, body: EntryIn) -> None:
    members = {m.id: m for m in g.members}
    for ref in [*(p.member_id for p in body.payers), *(s.member_id for s in body.split)]:
        if ref not in members:
            raise HTTPException(400, "Person gehört nicht zur Gruppe")

    currency = (body.currency or g.currency).upper()
    if currency == g.currency:
        rate = Decimal(1)
    elif body.rate is not None:
        rate = body.rate
    else:
        known = next((c for c in g.currencies if c.code == currency), None)
        if not known:
            raise HTTPException(400, f"Für {currency} ist kein Wechselkurs hinterlegt")
        rate = known.rate

    amount = cents(body.amount)
    # Wer hat bezahlt?
    if len(body.payers) == 1 and body.payers[0].amount is None:
        paid = {body.payers[0].member_id: amount}
    else:
        paid = {}
        for p in body.payers:
            if p.amount is None:
                raise HTTPException(400, "Bei mehreren Zahlenden braucht jede Person einen Betrag")
            paid[p.member_id] = paid.get(p.member_id, Decimal(0)) + cents(p.amount)
        if sum(paid.values()) != amount:
            raise HTTPException(400, "Die bezahlten Beträge ergeben nicht den Gesamtbetrag")

    mode = "equal" if body.kind == "transfer" else body.split_mode
    weights = {s.member_id: s.weight for s in body.split}
    try:
        owed = compute_owed(amount, mode, weights)
    except SplitError as err:
        raise HTTPException(400, str(err)) from err

    title = body.title.strip()
    category = body.category or ("transfer" if body.kind == "transfer" else guess_category(title))

    e.kind = body.kind
    e.title = title
    e.emoji = body.emoji or None
    e.category = category
    e.amount = amount
    e.currency = currency
    e.rate = rate
    e.date = body.date or Date.today()
    e.split_mode = mode
    e.notes = body.notes or None

    parts = {p.member_id: p for p in e.parts}
    for mid in list(parts):
        if mid not in paid and mid not in owed:
            e.parts.remove(parts.pop(mid))
    for mid in dict.fromkeys([*paid, *owed]):
        part = parts.get(mid)
        if part is None:
            part = EntryPart(member_id=mid)
            e.parts.append(part)
        part.paid = paid.get(mid, Decimal(0))
        part.owed = owed.get(mid, Decimal(0))
        part.weight = weights.get(mid) if mid in owed else None


def log_event(db: Session, e: Entry, user: User | None, action: str) -> None:
    db.flush()
    db.add(EntryEvent(group_id=e.group_id, entry_id=e.id, user_id=user.id if user else None, action=action, snapshot=entry_json(e)))


def create_entry(db: Session, g: Group, user: User | None, body: EntryIn, *, recurring_id: uuid.UUID | None = None) -> tuple[Entry, bool]:
    """Neuen Eintrag anlegen. Gibt (Eintrag, neu_angelegt) zurück; gleiche Client-ID ist idempotent."""
    if body.id is not None:
        existing = db.get(Entry, body.id)
        if existing is not None:
            if existing.group_id != g.id:
                raise HTTPException(409, "ID schon vergeben")
            return existing, False
    e = Entry(id=body.id or uuid.uuid4(), group_id=g.id, created_by=user.id if user else None, recurring_id=recurring_id)
    apply_entry(db, g, e, body)
    db.add(e)
    log_event(db, e, user, "created")
    db.commit()
    db.refresh(e)
    return e, True


def get_entry_for(db: Session, user: User, entry_id: uuid.UUID) -> tuple[Group, Entry]:
    e = db.get(Entry, entry_id)
    if not e:
        raise HTTPException(404, "Eintrag nicht gefunden")
    g = get_group_for(db, user, e.group_id)
    return g, e


# --- Salden -------------------------------------------------------------------------


def _effect_sum():
    sign = case((Entry.kind == "income", -1), else_=1)
    return func.sum(sign * (EntryPart.paid - EntryPart.owed) * Entry.rate)


def balances_for(db: Session, g: Group) -> dict[uuid.UUID, Decimal]:
    rows = db.execute(
        select(EntryPart.member_id, _effect_sum())
        .join(Entry, Entry.id == EntryPart.entry_id)
        .where(Entry.group_id == g.id, Entry.deleted_at.is_(None))
        .group_by(EntryPart.member_id)
    ).all()
    out = {m.id: Decimal(0) for m in g.members}
    for mid, value in rows:
        out[mid] = cents(value or 0)
    return out


def group_total(db: Session, g: Group) -> Decimal:
    value = db.scalar(
        select(func.sum(Entry.amount * Entry.rate)).where(
            Entry.group_id == g.id, Entry.deleted_at.is_(None), Entry.kind == "expense"
        )
    )
    return cents(value or 0)


def balances_json(db: Session, g: Group) -> dict:
    bal = balances_for(db, g)
    # Rundungsreste (z. B. bei Fremdwährungen) so verteilen, dass die Summe 0 ist.
    drift = sum(bal.values())
    if drift and bal:
        biggest = max(bal, key=lambda k: abs(bal[k]))
        bal[biggest] -= drift
    spent = dict(
        db.execute(
            select(EntryPart.member_id, func.sum(EntryPart.owed * Entry.rate))
            .join(Entry, Entry.id == EntryPart.entry_id)
            .where(Entry.group_id == g.id, Entry.deleted_at.is_(None), Entry.kind == "expense")
            .group_by(EntryPart.member_id)
        ).all()
    )
    paid = dict(
        db.execute(
            select(EntryPart.member_id, func.sum(EntryPart.paid * Entry.rate))
            .join(Entry, Entry.id == EntryPart.entry_id)
            .where(Entry.group_id == g.id, Entry.deleted_at.is_(None), Entry.kind == "expense")
            .group_by(EntryPart.member_id)
        ).all()
    )
    return {
        "currency": g.currency,
        "total": str(group_total(db, g)),
        "balances": [
            {
                "member_id": str(m.id),
                "balance": str(bal.get(m.id, Decimal(0))),
                "spent": str(cents(spent.get(m.id) or 0)),
                "paid": str(cents(paid.get(m.id) or 0)),
            }
            for m in g.members
        ],
        "settlements": [
            {"from": str(a), "to": str(b), "amount": str(amt)} for a, b, amt in settle(bal)
        ],
    }


@router.get("/groups/{group_id}/balances")
def get_balances(group_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    return balances_json(db, get_group_for(db, user, group_id))


# --- Liste, Suche, Filter -----------------------------------------------------------


def entry_query(
    g: Group,
    *,
    q: str | None = None,
    category: str | None = None,
    member: uuid.UUID | None = None,
    kind: str | None = None,
    date_from: Date | None = None,
    date_to: Date | None = None,
    trash: bool = False,
) -> Select:
    stmt = select(Entry).where(Entry.group_id == g.id)
    stmt = stmt.where(Entry.deleted_at.is_not(None) if trash else Entry.deleted_at.is_(None))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Entry.title.ilike(like), Entry.notes.ilike(like), cast(Entry.amount, String).ilike(like)))
    if category:
        stmt = stmt.where(Entry.category.in_(category.split(",")))
    if kind:
        stmt = stmt.where(Entry.kind.in_(kind.split(",")))
    if member:
        stmt = stmt.where(
            Entry.id.in_(
                select(EntryPart.entry_id).where(
                    EntryPart.member_id == member, or_(EntryPart.paid != 0, EntryPart.owed != 0)
                )
            )
        )
    if date_from:
        stmt = stmt.where(Entry.date >= date_from)
    if date_to:
        stmt = stmt.where(Entry.date <= date_to)
    return stmt


@router.get("/groups/{group_id}/entries")
def list_entries(
    group_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    q: str | None = None,
    category: str | None = None,
    member: uuid.UUID | None = None,
    kind: str | None = None,
    date_from: Annotated[Date | None, Query(alias="from")] = None,
    date_to: Annotated[Date | None, Query(alias="to")] = None,
    trash: bool = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    g = get_group_for(db, user, group_id)
    stmt = entry_query(g, q=q, category=category, member=member, kind=kind, date_from=date_from, date_to=date_to, trash=trash)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    order = (Entry.deleted_at.desc(),) if trash else (Entry.date.desc(), Entry.created_at.desc())
    rows = list(db.scalars(stmt.order_by(*order).limit(limit).offset(offset)))
    names = _user_names(db, {e.created_by for e in rows})
    return {"total": total, "entries": [entry_json(e, names) for e in rows]}


@router.post("/groups/{group_id}/entries")
def post_entry(group_id: uuid.UUID, body: EntryIn, user: CurrentUser, db: DB, tasks: BackgroundTasks) -> dict:
    g = get_group_for(db, user, group_id)
    e, created = create_entry(db, g, user, body)
    if created:
        from spliddy_api.push import notify_new_entry

        tasks.add_task(notify_new_entry, e.id, user.id)
    return entry_json(e, {user.id: user.name})


@router.get("/entries/{entry_id}")
def get_entry(entry_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    _, e = get_entry_for(db, user, entry_id)
    return entry_json(e, _user_names(db, {e.created_by}))


@router.put("/entries/{entry_id}")
def put_entry(entry_id: uuid.UUID, body: EntryIn, user: CurrentUser, db: DB) -> dict:
    g, e = get_entry_for(db, user, entry_id)
    apply_entry(db, g, e, body)
    log_event(db, e, user, "updated")
    db.commit()
    db.refresh(e)
    return entry_json(e, _user_names(db, {e.created_by}))


@router.delete("/entries/{entry_id}")
def delete_entry(entry_id: uuid.UUID, user: CurrentUser, db: DB, purge: bool = False) -> dict:
    """In den Papierkorb legen, mit `purge=true` endgültig löschen (nur aus dem Papierkorb)."""
    _, e = get_entry_for(db, user, entry_id)
    if purge:
        if e.deleted_at is None:
            raise HTTPException(400, "Erst in den Papierkorb legen")
        db.delete(e)
    elif e.deleted_at is None:
        e.deleted_at = now()
        log_event(db, e, user, "deleted")
    db.commit()
    return {"ok": True}


@router.post("/entries/{entry_id}/restore")
def restore_entry(entry_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    _, e = get_entry_for(db, user, entry_id)
    if e.deleted_at is not None:
        e.deleted_at = None
        log_event(db, e, user, "restored")
        db.commit()
    return entry_json(e, _user_names(db, {e.created_by}))


@router.get("/entries/{entry_id}/history")
def entry_history(entry_id: uuid.UUID, user: CurrentUser, db: DB) -> list[dict]:
    _, e = get_entry_for(db, user, entry_id)
    events = list(db.scalars(select(EntryEvent).where(EntryEvent.entry_id == e.id).order_by(EntryEvent.at)))
    names = _user_names(db, {ev.user_id for ev in events})
    return [
        {"action": ev.action, "at": ev.at.isoformat(), "user": names.get(ev.user_id), "snapshot": ev.snapshot}
        for ev in events
    ]


@router.get("/groups/{group_id}/activity")
def group_activity(group_id: uuid.UUID, user: CurrentUser, db: DB, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> list[dict]:
    """Letzte Änderungen in der Gruppe (Verlauf)."""
    g = get_group_for(db, user, group_id)
    events = list(db.scalars(select(EntryEvent).where(EntryEvent.group_id == g.id).order_by(EntryEvent.at.desc()).limit(limit)))
    names = _user_names(db, {ev.user_id for ev in events})
    return [
        {
            "action": ev.action,
            "at": ev.at.isoformat(),
            "user": names.get(ev.user_id),
            "entry_id": str(ev.entry_id),
            "title": ev.snapshot.get("title"),
            "emoji": ev.snapshot.get("emoji"),
            "amount": ev.snapshot.get("amount"),
            "currency": ev.snapshot.get("currency"),
            "kind": ev.snapshot.get("kind"),
        }
        for ev in events
    ]


# --- Ausgleich ------------------------------------------------------------------------


class SettleIn(BaseModel):
    id: uuid.UUID | None = None
    from_member: uuid.UUID
    to_member: uuid.UUID
    amount: Decimal = Field(gt=0)
    date: Date | None = None


@router.post("/groups/{group_id}/settle")
def settle_up(group_id: uuid.UUID, body: SettleIn, user: CurrentUser, db: DB) -> dict:
    """Ausgleichszahlung als erledigt markieren (legt eine Überweisung an)."""
    g = get_group_for(db, user, group_id)
    e, _ = create_entry(
        db,
        g,
        user,
        EntryIn(
            id=body.id,
            kind="transfer",
            title="Ausgleich",
            amount=body.amount,
            date=body.date,
            payers=[PayerIn(member_id=body.from_member)],
            split=[SplitIn(member_id=body.to_member)],
        ),
    )
    return entry_json(e, {user.id: user.name})


# --- Statistik ---------------------------------------------------------------------------


def stats_for(
    db: Session, g: Group, *, date_from: Date | None = None, date_to: Date | None = None, member: uuid.UUID | None = None
) -> dict:
    """Ausgaben nach Kategorie, Monat und Person (Gruppenwährung).

    Mit `member` zählt nur der Anteil dieser Person, sonst der volle Betrag.
    """
    conds = [Entry.group_id == g.id, Entry.deleted_at.is_(None), Entry.kind == "expense"]
    if date_from:
        conds.append(Entry.date >= date_from)
    if date_to:
        conds.append(Entry.date <= date_to)
    if member:
        value = func.sum(EntryPart.owed * Entry.rate)
        base = select().select_from(Entry).join(EntryPart, and_(EntryPart.entry_id == Entry.id, EntryPart.member_id == member))
    else:
        value = func.sum(Entry.amount * Entry.rate)
        base = select().select_from(Entry)
    month = func.to_char(Entry.date, "YYYY-MM")
    by_cat = db.execute(base.add_columns(Entry.category, value, func.count()).where(*conds).group_by(Entry.category)).all()
    by_month = db.execute(base.add_columns(month, value).where(*conds).group_by(month).order_by(month)).all()
    by_member = db.execute(
        select(EntryPart.member_id, func.sum(EntryPart.owed * Entry.rate))
        .join(Entry, Entry.id == EntryPart.entry_id)
        .where(*conds)
        .group_by(EntryPart.member_id)
    ).all()
    total = sum((v or 0 for _, v, _ in by_cat), Decimal(0))
    return {
        "currency": g.currency,
        "total": str(cents(total)),
        "by_category": sorted(
            (
                {"category": c, "name": CATEGORIES.get(c, CATEGORIES["other"])["name"], "emoji": emoji_for(c), "amount": str(cents(v or 0)), "count": n}
                for c, v, n in by_cat
            ),
            key=lambda x: -Decimal(x["amount"]),
        ),
        "by_month": [{"month": m, "amount": str(cents(v or 0))} for m, v in by_month],
        "by_member": [{"member_id": str(m), "amount": str(cents(v or 0))} for m, v in by_member],
    }


@router.get("/groups/{group_id}/stats")
def get_stats(
    group_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    date_from: Annotated[Date | None, Query(alias="from")] = None,
    date_to: Annotated[Date | None, Query(alias="to")] = None,
    member: uuid.UUID | None = None,
) -> dict:
    g = get_group_for(db, user, group_id)
    return stats_for(db, g, date_from=date_from, date_to=date_to, member=member)


@router.get("/categories")
def categories() -> list[dict]:
    return [{"id": k, **v} for k, v in CATEGORIES.items()]


__all__ = ["router", "EntryIn", "PayerIn", "SplitIn", "create_entry", "entry_json", "balances_for", "member_json", "Member"]
