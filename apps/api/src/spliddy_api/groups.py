"""Gruppen, Mitglieder, Einladungen und Fremdwährungen."""

import secrets
import uuid
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from spliddy_api.auth import CurrentUser, optional_user
from spliddy_api.db import get_session
from spliddy_api.models import Group, GroupAccess, GroupCurrency, Member, User

router = APIRouter(prefix="/api", tags=["groups"])
DB = Annotated[Session, Depends(get_session)]

COLORS = ["#0f766e", "#f59e0b", "#8b5cf6", "#ec4899", "#0ea5e9", "#ef4444", "#22c55e", "#6366f1", "#14b8a6", "#f97316"]
TINTS = ["#ccfbf1", "#dbeafe", "#fce7f3", "#fef3c7", "#ede9fe", "#dcfce7", "#ffe4e6", "#e0f2fe"]


def new_invite_code() -> str:
    return secrets.token_urlsafe(9)


def get_group_for(db: Session, user: User, group_id: uuid.UUID) -> Group:
    """Gruppe laden und prüfen, dass das Konto Zugriff hat."""
    g = db.get(Group, group_id)
    if not g or g.deleted_at is not None:
        raise HTTPException(404, "Gruppe nicht gefunden")
    if not db.get(GroupAccess, (g.id, user.id)):
        raise HTTPException(403, "Kein Zugriff auf diese Gruppe")
    return g


def user_groups(db: Session, user: User) -> list[Group]:
    return list(
        db.scalars(
            select(Group)
            .join(GroupAccess, GroupAccess.group_id == Group.id)
            .where(GroupAccess.user_id == user.id, Group.deleted_at.is_(None))
            .order_by(Group.created_at)
        )
    )


def my_member(g: Group, user: User) -> Member | None:
    return next((m for m in g.members if m.user_id == user.id), None)


def member_json(m: Member) -> dict:
    from spliddy_api.auth import avatar_url

    return {
        "id": str(m.id),
        "name": m.name,
        "color": m.color,
        "user_id": str(m.user_id) if m.user_id else None,
        "archived": m.archived,
        "avatar": avatar_url(m.user) if m.user_id else None,
    }


def group_json(g: Group, user: User, with_invite: bool = True) -> dict:
    from sqlalchemy.orm import object_session

    me = my_member(g, user)
    db = object_session(g)
    access = db.get(GroupAccess, (g.id, user.id)) if db else None
    out = {
        "id": str(g.id),
        "name": g.name,
        "emoji": g.emoji,
        "color": g.color,
        "currency": g.currency,
        "members": [member_json(m) for m in g.members],
        "me": str(me.id) if me else None,
        "currencies": [{"code": c.code, "rate": str(c.rate)} for c in g.currencies],
        "created_at": g.created_at.isoformat() if g.created_at else None,
        "period": access.period if access else "month",
    }
    if with_invite:
        out["invite_code"] = g.invite_code
    return out


def grant_access_by_invite(db: Session, user: User, invite: str, member_id: uuid.UUID | None = None) -> Group:
    g = db.scalar(select(Group).where(Group.invite_code == invite, Group.deleted_at.is_(None)))
    if not g:
        raise HTTPException(404, "Einladung ungültig")
    if not db.get(GroupAccess, (g.id, user.id)):
        db.add(GroupAccess(group_id=g.id, user_id=user.id))
    if my_member(g, user) is None:
        member = None
        if member_id:
            member = next((m for m in g.members if m.id == member_id), None)
            if member is None or member.user_id is not None:
                raise HTTPException(400, "Diese Person ist schon mit einem Konto verbunden")
        else:
            # Gleichnamige Person ohne Konto übernehmen, sonst neu anlegen.
            member = next((m for m in g.members if m.user_id is None and m.name.lower() == user.name.lower()), None)
        if member is None:
            member = Member(group=g, name=user.name, color=COLORS[len(g.members) % len(COLORS)])
            db.add(member)
        member.user_id = user.id
    db.flush()
    return g


# --- Bekannte Personen ----------------------------------------------------------


def known_people(db: Session, user: User) -> list[dict]:
    """Personen aus den eigenen Gruppen, als Vorschläge beim Hinzufügen.

    Personen mit Konto kommen zuerst, danach nach Anzahl gemeinsamer Gruppen. `user_id` ist nur
    gesetzt, wenn das Konto mindestens eine Gruppe noch mit mir teilt (also nicht ausgetreten ist).
    """
    from spliddy_api.auth import avatar_url

    groups = user_groups(db, user)
    access = {
        (a.group_id, a.user_id)
        for a in db.scalars(select(GroupAccess).where(GroupAccess.group_id.in_([g.id for g in groups])))
    }
    people: dict[uuid.UUID | str, dict] = {}
    for g in reversed(groups):  # Name und Farbe aus der neuesten gemeinsamen Gruppe
        for m in g.members:
            if m.archived or m.user_id == user.id:
                continue
            linked = m.user_id is not None and (g.id, m.user_id) in access
            p = people.setdefault(
                m.user_id if linked else m.name.strip().lower(),
                {
                    "name": m.name,
                    "color": m.color,
                    "user_id": str(m.user_id) if linked else None,
                    "avatar": avatar_url(m.user) if linked else None,
                    "groups": 0,
                },
            )
            p["groups"] += 1
    # Dieselbe Person steht oft in einer Gruppe mit und in einer anderen ohne Konto: nur einmal vorschlagen.
    taken = {p["name"].strip().lower() for p in people.values() if p["user_id"]} | {user.name.strip().lower()}
    out = [p for p in people.values() if p["user_id"] or p["name"].strip().lower() not in taken]
    return sorted(out, key=lambda p: (p["user_id"] is None, -p["groups"], p["name"].lower()))


def check_known(db: Session, user: User, user_ids: set[uuid.UUID]) -> None:
    """Fremde Konten darf man nur hinzufügen, wenn man schon eine Gruppe mit ihnen teilt."""
    if user_ids and not user_ids <= {uuid.UUID(p["user_id"]) for p in known_people(db, user) if p["user_id"]}:
        raise HTTPException(403, "Mit dieser Person teilst du noch keine Gruppe")


@router.get("/people")
def list_people(user: CurrentUser, db: DB) -> list[dict]:
    return known_people(db, user)


# --- Gruppen ------------------------------------------------------------------


class MemberIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str | None = Field(default=None, max_length=16)
    # Konto einer bekannten Person (siehe /people): sie sieht die Gruppe dann sofort, ohne Einladungslink.
    user_id: uuid.UUID | None = None


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    emoji: str = Field(default="👥", max_length=16)
    color: str | None = Field(default=None, max_length=16)
    currency: str = Field(default="EUR", min_length=3, max_length=3)
    members: list[MemberIn] = []


class GroupPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    emoji: str | None = Field(default=None, max_length=16)
    color: str | None = Field(default=None, max_length=16)
    currency: str | None = Field(default=None, min_length=3, max_length=3)


def create_group(db: Session, user: User, body: GroupIn) -> Group:
    linked = {m.user_id for m in body.members if m.user_id and m.user_id != user.id}
    check_known(db, user, linked)
    n = len(user_groups(db, user))
    g = Group(
        name=body.name.strip(),
        emoji=body.emoji or "👥",
        color=body.color or TINTS[n % len(TINTS)],
        currency=body.currency.upper(),
        invite_code=new_invite_code(),
    )
    db.add(g)
    db.flush()
    db.add(GroupAccess(group_id=g.id, user_id=user.id))
    db.add(Member(group=g, name=user.name, color=COLORS[0], user_id=user.id))
    for i, m in enumerate(body.members, start=1):
        if m.user_id is None and m.name.strip().lower() == user.name.lower():
            continue
        if m.user_id is not None:
            if m.user_id not in linked:  # ich selbst oder doppelt angegeben
                continue
            linked.remove(m.user_id)
            db.add(GroupAccess(group_id=g.id, user_id=m.user_id))
        db.add(Member(group=g, name=m.name.strip(), color=m.color or COLORS[i % len(COLORS)], user_id=m.user_id))
    db.commit()
    db.refresh(g)
    return g


@router.get("/groups")
def list_groups(user: CurrentUser, db: DB) -> list[dict]:
    from spliddy_api.entries import balances_for, group_total

    out = []
    for g in user_groups(db, user):
        data = group_json(g, user, with_invite=False)
        bal = balances_for(db, g)
        data["my_balance"] = str(bal.get(uuid.UUID(data["me"]), Decimal(0))) if data["me"] else "0.00"
        data["total"] = str(group_total(db, g))
        out.append(data)
    return out


@router.post("/groups")
def post_group(body: GroupIn, user: CurrentUser, db: DB) -> dict:
    return group_json(create_group(db, user, body), user)


@router.get("/groups/{group_id}")
def get_group(group_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    from spliddy_api.recurring import run_due

    g = get_group_for(db, user, group_id)
    run_due(db, g.id)
    return group_json(g, user)


@router.patch("/groups/{group_id}")
def patch_group(group_id: uuid.UUID, body: GroupPatch, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(g, field, value.upper() if field == "currency" else value)
    db.commit()
    return group_json(g, user)


@router.delete("/groups/{group_id}")
def delete_group(group_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    from spliddy_api.auth import now

    g = get_group_for(db, user, group_id)
    g.deleted_at = now()
    db.commit()
    return {"ok": True}


class MySettings(BaseModel):
    period: Literal["month", "year", "all"] | None = None
    notify: bool | None = None


@router.patch("/groups/{group_id}/me")
def patch_my_settings(group_id: uuid.UUID, body: MySettings, user: CurrentUser, db: DB) -> dict:
    """Persönliche Einstellungen für diese Gruppe (z. B. Anzeigezeitraum)."""
    g = get_group_for(db, user, group_id)
    acc = db.get(GroupAccess, (g.id, user.id))
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(acc, field, value)
    db.commit()
    return group_json(g, user)


@router.post("/groups/{group_id}/leave")
def leave_group(group_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    acc = db.get(GroupAccess, (g.id, user.id))
    db.delete(acc)
    db.commit()
    return {"ok": True}


@router.post("/groups/{group_id}/invite/reset")
def reset_invite(group_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    g.invite_code = new_invite_code()
    db.commit()
    return group_json(g, user)


# --- Mitglieder ---------------------------------------------------------------


class MemberPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    color: str | None = Field(default=None, max_length=16)
    archived: bool | None = None


@router.post("/groups/{group_id}/members")
def add_member(group_id: uuid.UUID, body: MemberIn, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    name = body.name.strip()
    m = None
    if body.user_id is not None:
        if any(x.user_id == body.user_id for x in g.members):
            raise HTTPException(400, "Diese Person ist schon in der Gruppe")
        check_known(db, user, {body.user_id})
        # Gleichnamige Person ohne Konto (etwa aus einem Import) verbinden statt sie zu verdoppeln.
        m = next((x for x in g.members if x.user_id is None and x.name.strip().lower() == name.lower()), None)
        if not db.get(GroupAccess, (g.id, body.user_id)):
            db.add(GroupAccess(group_id=g.id, user_id=body.user_id))
    if m is None:
        m = Member(group=g, name=name, color=body.color or COLORS[len(g.members) % len(COLORS)])
        db.add(m)
    if body.user_id is not None:
        m.user_id = body.user_id
        m.archived = False
    db.commit()
    db.refresh(m)
    return member_json(m)


@router.patch("/groups/{group_id}/members/{member_id}")
def patch_member(group_id: uuid.UUID, member_id: uuid.UUID, body: MemberPatch, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    m = next((m for m in g.members if m.id == member_id), None)
    if not m:
        raise HTTPException(404)
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(m, field, value)
    db.commit()
    return member_json(m)


@router.post("/groups/{group_id}/members/{member_id}/claim")
def claim_member(group_id: uuid.UUID, member_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    """„Das bin ich“: eine Person ohne Konto mit dem eigenen Konto verbinden (z. B. nach einem Import)."""
    g = get_group_for(db, user, group_id)
    m = next((m for m in g.members if m.id == member_id), None)
    if not m:
        raise HTTPException(404)
    if m.user_id == user.id:
        return group_json(g, user)
    if m.user_id is not None:
        raise HTTPException(400, "Diese Person ist schon mit einem anderen Konto verbunden")
    current = my_member(g, user)
    if current is not None:
        current.user_id = None
        db.flush()
    m.user_id = user.id
    db.commit()
    db.refresh(g)
    return group_json(g, user)


@router.post("/groups/{group_id}/members/{member_id}/login-link")
def member_login_link(group_id: uuid.UUID, member_id: uuid.UUID, request: Request, user: CurrentUser, db: DB) -> dict:
    """Anmelde-Link für eine andere Person der Gruppe, deren Passkey auf dieser Domain nicht mehr passt.

    Etwa nach einem Domainwechsel: Passkeys sind an die Domain gebunden. Damit das kein Weg wird,
    fremde Konten zu übernehmen, geht es nur, solange die Person auf dieser Domain noch nie mit
    einem Passkey angemeldet war. Der Link legt einen zusätzlichen Passkey an, gilt 24 Stunden und einmal.
    """
    from spliddy_api.auth import new_login_link, rp_for
    from spliddy_api.models import Credential, User

    g = get_group_for(db, user, group_id)
    m = next((x for x in g.members if x.id == member_id), None)
    if m is None:
        raise HTTPException(404, "Person nicht gefunden")
    if m.user_id is None:
        raise HTTPException(400, "Diese Person hat noch kein Konto. Schick ihr den Einladungslink.")
    if m.user_id == user.id:
        raise HTTPException(400, "Für dich selbst: Einstellungen → Passkeys → Login-Link")
    target = db.get(User, m.user_id)
    if target is None or target.guest:
        raise HTTPException(400, "Diese Person hat noch keinen Passkey")
    rp_id, _ = rp_for(request)
    works_here = db.scalar(select(Credential).where(Credential.user_id == target.id, Credential.rp_id == rp_id).limit(1))
    if works_here is not None:
        raise HTTPException(403, f"{m.name} hat schon einen Passkey für diese Domain. Einen neuen Login-Link kann {m.name} selbst in den Einstellungen erzeugen.")
    return new_login_link(db, target, minutes=24 * 60)


class MergeIn(BaseModel):
    into: uuid.UUID


def _merge_template(t: dict, src: str, dst: str) -> dict:
    """Personen-IDs in einer Vorlage für wiederkehrende Einträge ersetzen und doppelte zusammenfassen."""
    t = dict(t)
    for key, field in (("payers", "amount"), ("split", "weight")):
        out: dict[str, dict] = {}
        for item in t.get(key) or []:
            item = dict(item)
            if item.get("member_id") == src:
                item["member_id"] = dst
            prev = out.get(item["member_id"])
            if prev is None:
                out[item["member_id"]] = item
            elif prev.get(field) is not None and item.get(field) is not None:
                prev[field] = str(Decimal(str(prev[field])) + Decimal(str(item[field])))
        t[key] = list(out.values())
    return t


@router.post("/groups/{group_id}/members/{member_id}/merge")
def merge_member(group_id: uuid.UUID, member_id: uuid.UUID, body: MergeIn, user: CurrentUser, db: DB) -> dict:
    """Zwei Personen einer Gruppe zu einer zusammenführen, etwa wenn jemand doppelt beigetreten ist.

    Alle Anteile wandern zur Zielperson; kommen beide im selben Eintrag vor, werden die Beträge
    addiert (der Eintrag wird dann als Aufteilung nach Beträgen gespeichert, damit nichts kippt).
    Sind beide mit verschiedenen Konten verbunden, bleibt das zuletzt aktive Konto verbunden;
    das andere verliert den Zugriff auf diese Gruppe. Konten selbst werden nicht zusammengelegt.
    """
    from sqlalchemy import func

    from spliddy_api.models import AuthSession, Entry, EntryPart, Recurring

    g = get_group_for(db, user, group_id)
    src = next((m for m in g.members if m.id == member_id), None)
    dst = next((m for m in g.members if m.id == body.into), None)
    if src is None or dst is None:
        raise HTTPException(404, "Person nicht gefunden")
    if src.id == dst.id:
        raise HTTPException(400, "Bitte eine andere Person wählen")

    # Anteile verschieben
    for part in db.scalars(select(EntryPart).where(EntryPart.member_id == src.id)).all():
        other = db.get(EntryPart, (part.entry_id, dst.id))
        if other is None:
            part.member_id = dst.id
            continue
        other.paid += part.paid
        other.owed += part.owed
        db.delete(part)
        db.flush()
        e = db.get(Entry, part.entry_id)
        if e is not None and e.kind != "transfer":
            e.split_mode = "amounts"
            for p in db.scalars(select(EntryPart).where(EntryPart.entry_id == e.id)).all():
                p.weight = p.owed if p.owed else None
    db.flush()

    for r in db.scalars(select(Recurring).where(Recurring.group_id == g.id)).all():
        r.template = _merge_template(r.template, str(src.id), str(dst.id))

    # Konto-Verknüpfung
    dropped_user = None
    if src.user_id and dst.user_id and src.user_id != dst.user_id:
        def last_seen(uid: uuid.UUID):
            return db.scalar(select(func.max(AuthSession.last_seen_at)).where(AuthSession.user_id == uid))

        a, b = last_seen(src.user_id), last_seen(dst.user_id)
        keep_src = a is not None and (b is None or a > b)
        dropped_user = dst.user_id if keep_src else src.user_id
        if keep_src:
            uid = src.user_id
            src.user_id = None
            dst.user_id = None
            db.flush()
            dst.user_id = uid
        if dropped_user != user.id:
            access = db.get(GroupAccess, (g.id, dropped_user))
            if access is not None:
                db.delete(access)
    elif src.user_id and not dst.user_id:
        uid, src.user_id = src.user_id, None
        db.flush()
        dst.user_id = uid
    if not src.archived:
        dst.archived = False
    src.user_id = None
    db.flush()
    db.delete(src)
    db.commit()
    db.refresh(g)
    return group_json(g, user)


@router.delete("/groups/{group_id}/members/{member_id}")
def delete_member(group_id: uuid.UUID, member_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    """Nur möglich, solange die Person in keinem Eintrag vorkommt. Sonst archivieren."""
    from spliddy_api.models import EntryPart

    g = get_group_for(db, user, group_id)
    m = next((m for m in g.members if m.id == member_id), None)
    if not m:
        raise HTTPException(404)
    if db.scalar(select(EntryPart).where(EntryPart.member_id == m.id).limit(1)):
        raise HTTPException(400, "Person kommt in Einträgen vor und kann nur archiviert werden")
    db.delete(m)
    db.commit()
    return {"ok": True}


# --- Einladungen ----------------------------------------------------------------


@router.get("/invites/{code}")
def invite_info(code: str, db: DB, user: Annotated[User | None, Depends(optional_user)]) -> dict:
    """Öffentlich: was steckt hinter einem Einladungslink?"""
    g = db.scalar(select(Group).where(Group.invite_code == code, Group.deleted_at.is_(None)))
    if not g:
        raise HTTPException(404, "Einladung ungültig")
    return {
        "group": {"id": str(g.id), "name": g.name, "emoji": g.emoji, "color": g.color},
        "members": [{"id": str(m.id), "name": m.name, "color": m.color, "taken": m.user_id is not None} for m in g.members if not m.archived],
        "joined": bool(user and db.get(GroupAccess, (g.id, user.id))),
    }


class JoinIn(BaseModel):
    member_id: uuid.UUID | None = None


@router.post("/invites/{code}/join")
def join(code: str, body: JoinIn, user: CurrentUser, db: DB) -> dict:
    g = grant_access_by_invite(db, user, code, body.member_id)
    db.commit()
    return group_json(g, user)


# --- Währungen --------------------------------------------------------------------


class CurrencyIn(BaseModel):
    code: str = Field(min_length=3, max_length=3)
    rate: Decimal = Field(gt=0)


@router.put("/groups/{group_id}/currencies")
def put_currency(group_id: uuid.UUID, body: CurrencyIn, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    code = body.code.upper()
    if code == g.currency:
        raise HTTPException(400, "Das ist schon die Gruppenwährung")
    cur = db.get(GroupCurrency, (g.id, code))
    if cur:
        cur.rate = body.rate
    else:
        db.add(GroupCurrency(group_id=g.id, code=code, rate=body.rate))
    db.commit()
    db.refresh(g)
    return group_json(g, user)


@router.delete("/groups/{group_id}/currencies/{code}")
def delete_currency(group_id: uuid.UUID, code: str, user: CurrentUser, db: DB) -> dict:
    g = get_group_for(db, user, group_id)
    cur = db.get(GroupCurrency, (g.id, code.upper()))
    if cur:
        db.delete(cur)
        db.commit()
    db.refresh(g)
    return group_json(g, user)
