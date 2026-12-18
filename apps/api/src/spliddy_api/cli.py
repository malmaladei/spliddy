"""Admin-Befehle für den Server, z. B. im Coolify-Terminal des Containers.

    python -m spliddy_api.cli users
    python -m spliddy_api.cli login-link [NAME] [--minutes 60]

`login-link` erzeugt einen Einmal-Link, mit dem ein Nutzer einen neuen Passkey
anlegen kann, etwa nachdem die Domain gewechselt hat und alte Passkeys nicht
mehr passen. Der Link wird nur hier ausgegeben, nie gespeichert (nur sein Hash).
"""

import argparse
import os
import secrets
import sys
from datetime import timedelta

from sqlalchemy import func, select

from .auth import hash_token, now
from .db import session_factory
from .models import Credential, LoginLink, User


def _users(db) -> list[tuple[User, int]]:
    rows = db.execute(
        select(User, func.count(Credential.id))
        .outerjoin(Credential, Credential.user_id == User.id)
        .group_by(User.id)
        .order_by(User.created_at)
    ).all()
    return [(u, n) for u, n in rows]


def cmd_users(args: argparse.Namespace) -> int:
    with session_factory()() as db:
        for user, n in _users(db):
            print(f"{user.id}  {user.name}  ({n} Passkey{'s' if n != 1 else ''})")
    return 0


def cmd_login_link(args: argparse.Namespace) -> int:
    with session_factory()() as db:
        users = _users(db)
        if args.name:
            q = args.name.casefold()
            users = [(u, n) for u, n in users if q in u.name.casefold() or str(u.id) == args.name]
        if not users:
            print("Kein passender Nutzer gefunden. Alle Nutzer: python -m spliddy_api.cli users", file=sys.stderr)
            return 1
        if len(users) > 1:
            print("Mehrere Nutzer passen, bitte Namen oder ID genauer angeben:", file=sys.stderr)
            for u, _ in users:
                print(f"  {u.id}  {u.name}", file=sys.stderr)
            return 1
        user = users[0][0]
        token = secrets.token_urlsafe(24)
        expires = now() + timedelta(minutes=args.minutes)
        db.add(LoginLink(token_hash=hash_token(token), user_id=user.id, expires_at=expires))
        db.commit()
    base = (args.base_url or os.environ.get("PUBLIC_URL") or "https://<deine-domain>").rstrip("/")
    print(f"Einmal-Link für {user.name}, gültig {args.minutes} Minuten:")
    print(f"{base}/login/{token}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m spliddy_api.cli", description="Spliddy-Adminbefehle")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("users", help="Nutzer mit Anzahl Passkeys auflisten").set_defaults(func=cmd_users)
    p = sub.add_parser("login-link", help="Einmal-Link zum Anlegen eines neuen Passkeys erzeugen")
    p.add_argument("name", nargs="?", help="Name (Teilstring) oder ID; leer, wenn es nur einen Nutzer gibt")
    p.add_argument("--minutes", type=int, default=60)
    p.add_argument("--base-url", help="z. B. https://spliddy.example.com (sonst PUBLIC_URL)")
    p.set_defaults(func=cmd_login_link)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
