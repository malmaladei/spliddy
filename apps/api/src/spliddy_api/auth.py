"""Anmeldung per Passkey (WebAuthn), Sitzungen per Cookie, API-Tokens für den MCP-Server.

Wer sich registrieren darf:
- das allererste Konto (Einrichtung),
- wer einen Einladungscode einer Gruppe hat (`invite`),
- wer per Login-Link von einem bestehenden Konto kommt (neues Gerät),
- bei OPEN_SIGNUP (Standard: an) jeder, auch erst einmal als Gast ohne Passkey.

Gäste bekommen sofort ein Konto mit Sitzungs-Cookie, damit sie ohne Hürde eine
erste Ausgabe eintragen können. Legen sie später einen Passkey an, wird das
Gast-Konto einfach zum echten Konto. Melden sie sich stattdessen mit einem
bestehenden Passkey an, wandern ihre Gruppen in dieses Konto.
"""

import hashlib
import json
import os
import secrets
import time
import uuid
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from typing import Annotated
from urllib.parse import urlsplit

import webauthn
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from spliddy_api.db import get_session
from spliddy_api.models import (
    ApiToken,
    AuthChallenge,
    AuthSession,
    Credential,
    Group,
    GroupAccess,
    LoginLink,
    Member,
    User,
)

COOKIE = "spliddy_session"
SESSION_DAYS = 365
router = APIRouter(prefix="/api/auth", tags=["auth"])
DB = Annotated[Session, Depends(get_session)]


def avatar_url(user: "User | None") -> str | None:
    if user is None or user.avatar_updated_at is None:
        return None
    return f"/api/users/{user.id}/avatar?v={int(user.avatar_updated_at.timestamp())}"


def user_json(user: "User") -> dict:
    return {"id": str(user.id), "name": user.name, "avatar": avatar_url(user), "guest": user.guest}


def open_signup() -> bool:
    return os.environ.get("OPEN_SIGNUP", "1").lower() not in ("0", "false", "no", "off")


def now() -> datetime:
    return datetime.now(UTC)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# --- Sitzung ----------------------------------------------------------------


def start_session(db: Session, user: User, request: Request, response: Response) -> None:
    token = secrets.token_urlsafe(32)
    db.add(AuthSession(token_hash=hash_token(token), user_id=user.id, user_agent=request.headers.get("user-agent", "")[:300]))
    db.commit()
    response.set_cookie(
        COOKIE,
        token,
        max_age=SESSION_DAYS * 86400,
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="lax",
        path="/",
    )


def user_from_bearer(db: Session, token: str) -> User | None:
    api = db.scalar(select(ApiToken).where(ApiToken.token_hash == hash_token(token)))
    if not api:
        return None
    if not api.last_used_at or now() - api.last_used_at > timedelta(minutes=5):
        api.last_used_at = now()
        db.commit()
    return db.get(User, api.user_id)


def optional_user(request: Request, db: DB) -> User | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return user_from_bearer(db, auth[7:].strip())
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    sess = db.get(AuthSession, hash_token(token))
    if not sess:
        return None
    if now() - sess.last_seen_at > timedelta(hours=1):
        sess.last_seen_at = now()
        db.commit()
    return db.get(User, sess.user_id)


def current_user(user: Annotated[User | None, Depends(optional_user)]) -> User:
    if user is None:
        raise HTTPException(401, "Nicht angemeldet")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


# --- WebAuthn-Hilfen ----------------------------------------------------------


def rp_for(request: Request) -> tuple[str, str]:
    """Relying-Party-ID und erwarteten Origin aus dem Request ableiten.

    `RP_ID` kann per Umgebungsvariable fest gesetzt werden. Sonst gilt der Host, unter
    dem die App aufgerufen wird; der Origin-Header des Browsers muss dazu passen.
    """
    host = request.headers.get("x-forwarded-host") or request.headers.get("host", "")
    origin = request.headers.get("origin") or f"{request.url.scheme}://{host}"
    origin_host = urlsplit(origin).hostname or ""
    rp_id = os.environ.get("RP_ID") or urlsplit(f"//{host}").hostname or ""
    if not (origin_host == rp_id or origin_host.endswith("." + rp_id)):
        raise HTTPException(400, "Unerwarteter Origin")
    return rp_id, origin


def _store_challenge(db: Session, challenge: bytes, purpose: str, data: dict) -> uuid.UUID:
    db.execute(delete(AuthChallenge).where(AuthChallenge.expires_at < now()))
    ch = AuthChallenge(challenge=challenge, purpose=purpose, data=data, expires_at=now() + timedelta(minutes=10))
    db.add(ch)
    db.commit()
    return ch.id


def _take_challenge(db: Session, challenge_id: uuid.UUID, purpose: str) -> AuthChallenge:
    ch = db.get(AuthChallenge, challenge_id)
    if not ch or ch.purpose != purpose or ch.expires_at < now():
        raise HTTPException(400, "Anfrage abgelaufen, bitte noch einmal versuchen")
    db.delete(ch)
    db.flush()
    return ch


class RegisterOptionsIn(BaseModel):
    name: str = Field(default="", max_length=80)
    invite: str | None = None
    login_link: str | None = None


class VerifyIn(BaseModel):
    challenge_id: uuid.UUID
    credential: dict
    device_name: str | None = Field(default=None, max_length=80)


def _user_count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(User)) or 0


@router.get("/status")
def status(db: DB, user: Annotated[User | None, Depends(optional_user)]) -> dict:
    return {
        "user": user_json(user) if user else None,
        "setup": _user_count(db) == 0,
        "open_signup": open_signup(),
    }


# --- Gäste ----------------------------------------------------------------------

GUEST_LIMIT = int(os.environ.get("GUEST_LIMIT_PER_HOUR", "20"))
_guest_hits: dict[str, deque[float]] = defaultdict(deque)


def _rate_limit(request: Request) -> None:
    """Einfacher Schutz pro IP gegen massenhaft angelegte Gast-Konten (im Speicher, pro Prozess)."""
    ip = request.client.host if request.client else "?"
    hits, t = _guest_hits[ip], time.monotonic()
    while hits and t - hits[0] > 3600:
        hits.popleft()
    if len(hits) >= GUEST_LIMIT:
        raise HTTPException(429, "Zu viele neue Konten von hier, bitte später nochmal versuchen")
    hits.append(t)


class GuestIn(BaseModel):
    name: str = Field(default="Ich", min_length=1, max_length=80)
    invite: str | None = None


@router.post("/guest")
def create_guest(body: GuestIn, request: Request, response: Response, db: DB, user: Annotated[User | None, Depends(optional_user)]) -> dict:
    """Ohne Passkey loslegen: Gast-Konto mit Sitzung anlegen."""
    if user is not None:
        return {"user": user_json(user)}
    invited = bool(body.invite) and db.scalar(select(Group).where(Group.invite_code == body.invite, Group.deleted_at.is_(None))) is not None
    if not open_signup() and not invited:
        raise HTTPException(403, "Neue Konten nur per Einladungslink")
    _rate_limit(request)
    user = User(name=body.name.strip(), webauthn_id=secrets.token_bytes(32), guest=True)
    db.add(user)
    db.flush()
    start_session(db, user, request, response)
    return {"user": user_json(user)}


def merge_guest(db: Session, guest: User, target: User) -> None:
    """Gruppen eines Gasts in ein bestehendes Konto übernehmen und den Gast löschen."""
    if guest.id == target.id or not guest.guest:
        return
    for access in db.scalars(select(GroupAccess).where(GroupAccess.user_id == guest.id)).all():
        if db.get(GroupAccess, (access.group_id, target.id)) is None:
            db.add(GroupAccess(group_id=access.group_id, user_id=target.id, notify=access.notify, period=access.period))
    for m in db.scalars(select(Member).where(Member.user_id == guest.id)).all():
        taken = db.scalar(select(Member).where(Member.group_id == m.group_id, Member.user_id == target.id))
        m.user_id = None if taken else target.id
        if not taken and m.name == guest.name:
            m.name = target.name
    db.flush()
    db.execute(delete(User).where(User.id == guest.id))
    db.commit()
    db.expire_all()


def cleanup_guests(db: Session, days: int = 90) -> int:
    """Gast-Konten ohne Passkey löschen, die lange nicht benutzt wurden, samt Gruppen, die sonst niemand sieht."""
    cutoff = now() - timedelta(days=days)
    last_seen = (
        select(func.max(AuthSession.last_seen_at)).where(AuthSession.user_id == User.id).correlate(User).scalar_subquery()
    )
    stale = db.scalars(
        select(User).where(User.guest.is_(True), User.created_at < cutoff, func.coalesce(last_seen, User.created_at) < cutoff)
    ).all()
    for u in stale:
        for access in db.scalars(select(GroupAccess).where(GroupAccess.user_id == u.id)).all():
            others = db.scalar(
                select(func.count()).select_from(GroupAccess).where(GroupAccess.group_id == access.group_id, GroupAccess.user_id != u.id)
            )
            if not others:
                db.execute(delete(Group).where(Group.id == access.group_id))
        db.execute(delete(User).where(User.id == u.id))
    db.commit()
    db.expire_all()
    return len(stale)


@router.post("/register/options")
def register_options(body: RegisterOptionsIn, request: Request, db: DB, user: Annotated[User | None, Depends(optional_user)]) -> dict:
    """Passkey-Registrierung vorbereiten: für ein neues Konto oder ein weiteres Gerät."""
    rp_id, _ = rp_for(request)
    data: dict = {}
    if user is not None:
        # Angemeldet: weiteren Passkey für dieses Konto anlegen.
        target_name, webauthn_id = user.name, user.webauthn_id
        data["user_id"] = str(user.id)
        exclude = [PublicKeyCredentialDescriptor(id=c.id) for c in user.credentials]
    elif body.login_link:
        link = db.get(LoginLink, hash_token(body.login_link))
        if not link or link.used_at or link.expires_at < now():
            raise HTTPException(400, "Login-Link ungültig oder abgelaufen")
        u = db.get(User, link.user_id)
        assert u
        target_name, webauthn_id = u.name, u.webauthn_id
        data["user_id"] = str(u.id)
        data["login_link"] = hash_token(body.login_link)
        exclude = []
    else:
        name = body.name.strip()
        if not name:
            raise HTTPException(400, "Bitte einen Namen angeben")
        if _user_count(db) > 0 and not open_signup():
            if not body.invite or not db.scalar(select(Group).where(Group.invite_code == body.invite, Group.deleted_at.is_(None))):
                raise HTTPException(403, "Neue Konten nur per Einladungslink")
        target_name, webauthn_id = name, secrets.token_bytes(32)
        data.update(name=name, webauthn_id=bytes_to_base64url(webauthn_id), invite=body.invite)
        exclude = []

    options = webauthn.generate_registration_options(
        rp_id=rp_id,
        rp_name="spliddy",
        user_name=target_name,
        user_display_name=target_name,
        user_id=webauthn_id,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.PREFERRED,
        ),
        exclude_credentials=exclude,
    )
    challenge_id = _store_challenge(db, options.challenge, "register", data)
    return {"challenge_id": str(challenge_id), "options": json.loads(webauthn.options_to_json(options))}


@router.post("/register/verify")
def register_verify(body: VerifyIn, request: Request, response: Response, db: DB) -> dict:
    rp_id, origin = rp_for(request)
    ch = _take_challenge(db, body.challenge_id, "register")
    try:
        verified = webauthn.verify_registration_response(
            credential=body.credential, expected_challenge=ch.challenge, expected_rp_id=rp_id, expected_origin=origin
        )
    except Exception as e:  # noqa: BLE001 - Bibliothek wirft verschiedene Fehler
        db.commit()
        raise HTTPException(400, f"Passkey konnte nicht geprüft werden: {e}") from e

    data = ch.data
    if "user_id" in data:
        user = db.get(User, uuid.UUID(data["user_id"]))
        if not user:
            raise HTTPException(400, "Konto nicht gefunden")
        if data.get("login_link"):
            link = db.get(LoginLink, data["login_link"])
            if not link or link.used_at:
                raise HTTPException(400, "Login-Link wurde schon benutzt")
            link.used_at = now()
    else:
        user = User(name=data["name"], webauthn_id=base64url_to_bytes(data["webauthn_id"]))
        db.add(user)
        db.flush()
        if data.get("invite"):
            from spliddy_api.groups import grant_access_by_invite

            grant_access_by_invite(db, user, data["invite"])

    user.guest = False
    transports = (body.credential.get("response") or {}).get("transports")
    db.add(
        Credential(
            id=verified.credential_id,
            user_id=user.id,
            public_key=verified.credential_public_key,
            sign_count=verified.sign_count,
            transports=transports,
            rp_id=rp_id,
            name=(body.device_name or _device_name(request))[:80],
        )
    )
    db.commit()
    start_session(db, user, request, response)
    return {"user": user_json(user)}


def _device_name(request: Request) -> str:
    ua = request.headers.get("user-agent", "")
    for key, label in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Macintosh", "Mac"), ("Android", "Android"), ("Windows", "Windows")):
        if key in ua:
            return label
    return "Passkey"


@router.post("/login/options")
def login_options(request: Request, db: DB) -> dict:
    rp_id, _ = rp_for(request)
    options = webauthn.generate_authentication_options(
        rp_id=rp_id, user_verification=UserVerificationRequirement.PREFERRED
    )
    challenge_id = _store_challenge(db, options.challenge, "login", {})
    return {"challenge_id": str(challenge_id), "options": json.loads(webauthn.options_to_json(options))}


@router.post("/login/verify")
def login_verify(body: VerifyIn, request: Request, response: Response, db: DB) -> dict:
    rp_id, origin = rp_for(request)
    ch = _take_challenge(db, body.challenge_id, "login")
    raw_id = body.credential.get("rawId") or body.credential.get("id") or ""
    cred = db.get(Credential, base64url_to_bytes(raw_id))
    if not cred:
        db.commit()
        raise HTTPException(400, "Dieser Passkey ist hier nicht bekannt")
    try:
        verified = webauthn.verify_authentication_response(
            credential=body.credential,
            expected_challenge=ch.challenge,
            expected_rp_id=rp_id,
            expected_origin=origin,
            credential_public_key=cred.public_key,
            credential_current_sign_count=cred.sign_count,
        )
    except Exception as e:  # noqa: BLE001
        db.commit()
        raise HTTPException(400, f"Anmeldung fehlgeschlagen: {e}") from e
    cred.sign_count = verified.new_sign_count
    cred.last_used_at = now()
    cred.rp_id = rp_id
    db.commit()
    current = optional_user(request, db)
    if current is not None and current.guest:
        merge_guest(db, current, cred.user)
    start_session(db, cred.user, request, response)
    return {"user": user_json(cred.user)}


@router.post("/logout")
def logout(request: Request, response: Response, db: DB) -> dict:
    token = request.cookies.get(COOKIE)
    if token:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == hash_token(token)))
        db.commit()
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


# --- Konto: Name, Passkeys, Login-Links, API-Tokens ---------------------------


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@router.patch("/me")
def rename(body: NameIn, user: CurrentUser, db: DB) -> dict:
    old, user.name = user.name, body.name.strip()
    # Personen in Gruppen, die noch den alten Kontonamen tragen (etwa „Ich“ beim Gast), mit umbenennen.
    for m in db.scalars(select(Member).where(Member.user_id == user.id, Member.name == old)).all():
        m.name = user.name
    # Gruppennamen aus dem Onboarding („Ich & Leonie“) mitziehen.
    prefix = f"{old} & "
    for g in db.scalars(select(Group).join(GroupAccess).where(GroupAccess.user_id == user.id, Group.name.startswith(prefix))).all():
        g.name = user.name + " & " + g.name.removeprefix(prefix)
    db.commit()
    return user_json(user)


AVATAR_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_AVATAR = 2 * 1024 * 1024


@router.put("/me/avatar")
async def set_avatar(user: CurrentUser, db: DB, file: Annotated[UploadFile, File()]) -> dict:
    ctype = (file.content_type or "").split(";")[0].strip().lower()
    if ctype not in AVATAR_TYPES:
        raise HTTPException(400, "Bitte ein JPEG-, PNG- oder WebP-Bild")
    data = await file.read(MAX_AVATAR + 1)
    if len(data) > MAX_AVATAR:
        raise HTTPException(413, "Bild ist zu groß (max. 2 MB)")
    user.avatar, user.avatar_type, user.avatar_updated_at = data, ctype, now()
    db.commit()
    return user_json(user)


@router.delete("/me/avatar")
def delete_avatar(user: CurrentUser, db: DB) -> dict:
    user.avatar = user.avatar_type = user.avatar_updated_at = None
    db.commit()
    return user_json(user)


users_router = APIRouter(prefix="/api/users", tags=["auth"])


@users_router.get("/{user_id}/avatar")
def get_avatar(user_id: uuid.UUID, user: CurrentUser, db: DB) -> Response:
    """Profilfoto: nur für das eigene Konto und Personen aus gemeinsamen Gruppen."""
    from spliddy_api.models import GroupAccess

    if user_id != user.id:
        mine = select(GroupAccess.group_id).where(GroupAccess.user_id == user.id)
        shared = db.scalar(select(GroupAccess.group_id).where(GroupAccess.user_id == user_id, GroupAccess.group_id.in_(mine)).limit(1))
        if not shared:
            raise HTTPException(404)
    target = db.get(User, user_id)
    if not target or target.avatar is None:
        raise HTTPException(404)
    return Response(target.avatar, media_type=target.avatar_type or "image/jpeg", headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get("/passkeys")
def passkeys(user: CurrentUser) -> list[dict]:
    return [
        {
            "id": bytes_to_base64url(c.id),
            "name": c.name,
            "created_at": c.created_at.isoformat(),
            "last_used_at": c.last_used_at.isoformat() if c.last_used_at else None,
        }
        for c in sorted(user.credentials, key=lambda c: c.created_at)
    ]


@router.delete("/passkeys/{cred_id}")
def delete_passkey(cred_id: str, user: CurrentUser, db: DB) -> dict:
    cred = db.get(Credential, base64url_to_bytes(cred_id))
    if not cred or cred.user_id != user.id:
        raise HTTPException(404)
    if len(user.credentials) <= 1:
        raise HTTPException(400, "Der letzte Passkey kann nicht gelöscht werden")
    db.delete(cred)
    db.commit()
    return {"ok": True}


def new_login_link(db: Session, user: User, minutes: int = 15) -> dict:
    token = secrets.token_urlsafe(24)
    expires = now() + timedelta(minutes=minutes)
    db.add(LoginLink(token_hash=hash_token(token), user_id=user.id, expires_at=expires))
    db.commit()
    return {"token": token, "expires_at": expires.isoformat()}


@router.post("/login-link")
def create_login_link(user: CurrentUser, db: DB) -> dict:
    """Einmal-Link (15 Minuten), um auf einem weiteren Gerät einen Passkey anzulegen."""
    return new_login_link(db, user)


@router.get("/login-link/{token}")
def check_login_link(token: str, db: DB) -> dict:
    link = db.get(LoginLink, hash_token(token))
    if not link or link.used_at or link.expires_at < now():
        raise HTTPException(404, "Login-Link ungültig oder abgelaufen")
    user = db.get(User, link.user_id)
    return {"name": user.name if user else ""}


class TokenIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@router.get("/tokens")
def list_tokens(user: CurrentUser, db: DB) -> list[dict]:
    rows = db.scalars(select(ApiToken).where(ApiToken.user_id == user.id).order_by(ApiToken.created_at))
    return [
        {
            "id": str(t.id),
            "name": t.name,
            "created_at": t.created_at.isoformat(),
            "last_used_at": t.last_used_at.isoformat() if t.last_used_at else None,
        }
        for t in rows
    ]


@router.post("/tokens")
def create_token(body: TokenIn, user: CurrentUser, db: DB) -> dict:
    token = "spl_" + secrets.token_urlsafe(32)
    t = ApiToken(user_id=user.id, name=body.name.strip(), token_hash=hash_token(token))
    db.add(t)
    db.commit()
    return {"id": str(t.id), "name": t.name, "token": token}


@router.delete("/tokens/{token_id}")
def delete_token(token_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    t = db.get(ApiToken, token_id)
    if not t or t.user_id != user.id:
        raise HTTPException(404)
    db.delete(t)
    db.commit()
    return {"ok": True}
