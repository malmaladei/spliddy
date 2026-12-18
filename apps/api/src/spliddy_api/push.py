"""Web-Push-Mitteilungen. Die VAPID-Schlüssel werden beim ersten Bedarf erzeugt und in der DB gespeichert,
oder per Umgebungsvariablen `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` vorgegeben."""

import base64
import json
import logging
import os
import uuid
from typing import Annotated

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from spliddy_api.auth import CurrentUser
from spliddy_api.db import get_session, session_factory
from spliddy_api.models import AppSetting, Entry, Group, GroupAccess, Member, PushSubscription, User

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/push", tags=["push"])
DB = Annotated[Session, Depends(get_session)]


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def vapid_keys(db: Session) -> tuple[str, str]:
    """(public_key als base64url für den Browser, private_key als PEM)."""
    if os.environ.get("VAPID_PUBLIC_KEY") and os.environ.get("VAPID_PRIVATE_KEY"):
        return os.environ["VAPID_PUBLIC_KEY"], os.environ["VAPID_PRIVATE_KEY"].replace("\\n", "\n")
    pub = db.get(AppSetting, "vapid_public")
    priv = db.get(AppSetting, "vapid_private")
    if pub and priv:
        return pub.value, priv.value
    key = ec.generate_private_key(ec.SECP256R1())
    priv_pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    pub_raw = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    db.add(AppSetting(key="vapid_public", value=_b64(pub_raw)))
    db.add(AppSetting(key="vapid_private", value=priv_pem))
    db.commit()
    return _b64(pub_raw), priv_pem


@router.get("/key")
def public_key(db: DB) -> dict:
    return {"key": vapid_keys(db)[0]}


class SubscriptionIn(BaseModel):
    endpoint: str
    keys: dict[str, str]


@router.post("/subscribe")
def subscribe(body: SubscriptionIn, user: CurrentUser, db: DB) -> dict:
    sub = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint))
    if sub is None:
        sub = PushSubscription(endpoint=body.endpoint, user_id=user.id, p256dh=body.keys["p256dh"], auth=body.keys["auth"])
        db.add(sub)
    else:
        sub.user_id, sub.p256dh, sub.auth = user.id, body.keys["p256dh"], body.keys["auth"]
    db.commit()
    return {"ok": True}


class UnsubscribeIn(BaseModel):
    endpoint: str


@router.post("/unsubscribe")
def unsubscribe(body: UnsubscribeIn, user: CurrentUser, db: DB) -> dict:
    db.execute(delete(PushSubscription).where(PushSubscription.endpoint == body.endpoint, PushSubscription.user_id == user.id))
    db.commit()
    return {"ok": True}


@router.post("/test")
def test_push(user: CurrentUser, db: DB) -> dict:
    sent = send_to_users(db, [user.id], {"title": "spliddy", "body": "Mitteilungen funktionieren 🎉", "url": "/"})
    return {"sent": sent}


def send_to_users(db: Session, user_ids: list[uuid.UUID], payload: dict) -> int:
    if not user_ids:
        return 0
    from py_vapid import Vapid
    from pywebpush import WebPushException, webpush

    subs = list(db.scalars(select(PushSubscription).where(PushSubscription.user_id.in_(user_ids))))
    if not subs:
        return 0
    _, priv = vapid_keys(db)
    vapid = Vapid.from_pem(priv.encode())
    sent = 0
    for sub in subs:
        try:
            webpush(
                subscription_info={"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                data=json.dumps(payload),
                vapid_private_key=vapid,
                vapid_claims={"sub": os.environ.get("VAPID_SUBJECT", "mailto:spliddy@example.invalid")},
                ttl=86400,
            )
            sent += 1
        except WebPushException as e:
            status = getattr(e.response, "status_code", None)
            if status in (404, 410):
                db.delete(sub)
            else:
                log.warning("Push fehlgeschlagen: %s", e)
        except Exception as e:  # noqa: BLE001
            log.warning("Push fehlgeschlagen: %s", e)
    db.commit()
    return sent


def _fmt(amount, currency: str) -> str:
    text = f"{amount:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{text} {'€' if currency == 'EUR' else currency}"


def notify_new_entry(entry_id: uuid.UUID, author_id: uuid.UUID | None) -> None:
    """Allen anderen Konten der Gruppe eine Mitteilung schicken (läuft im Hintergrund)."""
    try:
        with session_factory()() as db:
            e = db.get(Entry, entry_id)
            if not e:
                return
            g = db.get(Group, e.group_id)
            assert g
            user_ids = list(
                db.scalars(
                    select(GroupAccess.user_id).where(
                        GroupAccess.group_id == g.id, GroupAccess.notify.is_(True), GroupAccess.user_id != author_id
                    )
                )
            )
            author = db.get(User, author_id) if author_id else None
            payer = max(e.parts, key=lambda p: p.paid, default=None)
            payer_name = db.get(Member, payer.member_id).name if payer else "Jemand"
            who = author.name if author else payer_name
            if e.kind == "transfer":
                body = f"{who}: Überweisung über {_fmt(e.amount, e.currency)}"
            elif e.kind == "income":
                body = f"{who}: Einnahme „{e.title}“ {_fmt(e.amount, e.currency)}"
            else:
                body = f"{who}: {e.emoji or ''} {e.title or 'Ausgabe'} – {_fmt(e.amount, e.currency)}".replace("  ", " ")
            send_to_users(db, user_ids, {"title": f"{g.emoji} {g.name}", "body": body, "url": f"/g/{g.id}", "tag": str(g.id)})
    except Exception:  # noqa: BLE001
        log.exception("Push für neuen Eintrag fehlgeschlagen")
