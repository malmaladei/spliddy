"""MCP-Server: KI-Agents (Claude, ChatGPT, Cursor, eigene Agents) können Ausgaben erfassen und Fragen zu euren Ausgaben beantworten.

Erreichbar unter `/mcp` (Streamable HTTP). Anmeldung mit einem persönlichen Token aus den
Einstellungen, entweder als `Authorization: Bearer <token>` oder im Pfad: `/mcp/<token>`
(praktisch für Clients, die keine eigenen Header können).
"""

import uuid
from datetime import date as Date
from decimal import Decimal
from typing import Literal

from fastapi import HTTPException
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from pydantic import ValidationError
from sqlalchemy.orm import Session

from spliddy_api.auth import user_from_bearer
from spliddy_api.categories import CATEGORIES
from spliddy_api.db import session_factory
from spliddy_api.entries import (
    EntryIn,
    PayerIn,
    SplitIn,
    apply_entry,
    balances_json,
    create_entry,
    entry_json,
    entry_query,
    get_entry_for,
    log_event,
    stats_for,
)
from spliddy_api.groups import get_group_for, user_groups
from spliddy_api.models import Entry, Group, User

USER_HEADER = "x-spliddy-mcp-user"

mcp = MCPServer(
    name="spliddy",
    title="spliddy",
    instructions=(
        "spliddy ist eine App, um gemeinsame Ausgaben in Gruppen aufzuteilen (wie Splid). "
        "Beträge sind Dezimalzahlen in der Gruppenwährung, sofern nicht anders angegeben. "
        "Personen werden über ihren Namen angesprochen. Ohne Angabe zahlt die angemeldete Person "
        "und die Ausgabe wird gleichmäßig auf alle aktiven Mitglieder verteilt. "
        "Bestehende Einträge mit `edit_entry` ändern (auch umbenennen), nicht löschen und neu anlegen. "
        "Positive Salden heißen: die Person bekommt Geld zurück. "
        f"Kategorien: {', '.join(f'{k} ({v['name']})' for k, v in CATEGORIES.items())}."
    ),
)


def _user(db: Session, ctx: Context) -> User:
    uid = (ctx.headers or {}).get(USER_HEADER)
    user = db.get(User, uuid.UUID(uid)) if uid else None
    if not user:
        raise ToolError("Nicht angemeldet")
    return user


def _group(db: Session, user: User, group: str | None) -> Group:
    groups = user_groups(db, user)
    if not groups:
        raise ToolError("Keine Gruppen vorhanden")
    if not group:
        if len(groups) == 1:
            return groups[0]
        raise ToolError("Mehrere Gruppen vorhanden, bitte `group` angeben: " + ", ".join(g.name for g in groups))
    for g in groups:
        if str(g.id) == group or g.name.lower() == group.lower():
            return g
    matches = [g for g in groups if group.lower() in g.name.lower()]
    if len(matches) == 1:
        return matches[0]
    raise ToolError(f"Gruppe „{group}“ nicht gefunden. Vorhanden: " + ", ".join(g.name for g in groups))


def _member(g: Group, name: str):
    for m in g.members:
        if str(m.id) == name or m.name.lower() == name.lower():
            return m
    matches = [m for m in g.members if m.name.lower().startswith(name.lower())]
    if len(matches) == 1:
        return matches[0]
    raise ToolError(f"Person „{name}“ nicht in {g.name}. Mitglieder: " + ", ".join(m.name for m in g.members))


def _entry(db: Session, user: User, entry_id: str) -> tuple[Group, Entry]:
    try:
        eid = uuid.UUID(entry_id)
    except ValueError as err:
        raise ToolError("Ungültige ID") from err
    return get_entry_for(db, user, eid)


def _me(g: Group, user: User):
    return next((m for m in g.members if m.user_id == user.id), None)


def _names(g: Group) -> dict[str, str]:
    return {str(m.id): m.name for m in g.members}


def _describe(e: Entry, g: Group) -> dict:
    data = entry_json(e)
    names = _names(g)
    out = {
        "id": data["id"],
        "date": data["date"],
        "kind": data["kind"],
        "title": data["title"],
        "category": data["category"],
        "amount": data["amount"],
        "currency": data["currency"],
        "amount_in_group_currency": data["amount_group"],
        "paid_by": {names[p["member_id"]]: p["paid"] for p in data["parts"] if Decimal(p["paid"])},
        "split": {names[p["member_id"]]: p["owed"] for p in data["parts"] if Decimal(p["owed"])},
    }
    if data["notes"]:
        out["notes"] = data["notes"]
    return out


def _run(ctx: Context, fn):
    with session_factory()() as db:
        try:
            user = _user(db, ctx)
            return fn(db, user)
        except HTTPException as e:
            raise ToolError(str(e.detail)) from e
        except ValidationError as e:
            raise ToolError("; ".join(x["msg"] for x in e.errors())) from e


READ = ToolAnnotations(readOnlyHint=True, openWorldHint=False)
WRITE = ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False)


@mcp.tool(annotations=READ)
def list_groups(ctx: Context) -> list[dict]:
    """Alle Gruppen mit Mitgliedern, Währung und dem eigenen Saldo."""

    def run(db: Session, user: User):
        out = []
        for g in user_groups(db, user):
            bal = balances_json(db, g)
            me = _me(g, user)
            mine = next((b["balance"] for b in bal["balances"] if me and b["member_id"] == str(me.id)), None)
            out.append(
                {
                    "id": str(g.id),
                    "name": g.name,
                    "emoji": g.emoji,
                    "currency": g.currency,
                    "members": [m.name for m in g.members if not m.archived],
                    "me": me.name if me else None,
                    "my_balance": mine,
                    "total_expenses": bal["total"],
                    "other_currencies": {c.code: str(c.rate) for c in g.currencies},
                }
            )
        return out

    return _run(ctx, run)


@mcp.tool(annotations=READ)
def get_balances(ctx: Context, group: str | None = None) -> dict:
    """Salden je Person und Vorschläge, wer wem wie viel überweisen muss, um auszugleichen."""

    def run(db: Session, user: User):
        g = _group(db, user, group)
        bal = balances_json(db, g)
        names = _names(g)
        return {
            "group": g.name,
            "currency": g.currency,
            "total_expenses": bal["total"],
            "balances": {names[b["member_id"]]: b["balance"] for b in bal["balances"]},
            "settle_up": [
                {"from": names[s["from"]], "to": names[s["to"]], "amount": s["amount"]} for s in bal["settlements"]
            ],
        }

    return _run(ctx, run)


@mcp.tool(annotations=READ)
def list_entries(
    ctx: Context,
    group: str | None = None,
    search: str | None = None,
    category: str | None = None,
    person: str | None = None,
    date_from: Date | None = None,
    date_to: Date | None = None,
    kind: Literal["expense", "income", "transfer"] | None = None,
    limit: int = 50,
) -> dict:
    """Einträge suchen und auflisten, neueste zuerst. `person` filtert auf Einträge, an denen die Person beteiligt ist."""

    def run(db: Session, user: User):
        g = _group(db, user, group)
        member = _member(g, person).id if person else None
        stmt = entry_query(g, q=search, category=category, member=member, kind=kind, date_from=date_from, date_to=date_to)
        rows = list(db.scalars(stmt.order_by(Entry.date.desc(), Entry.created_at.desc()).limit(max(1, min(limit, 500)))))
        return {"group": g.name, "currency": g.currency, "count": len(rows), "entries": [_describe(e, g) for e in rows]}

    return _run(ctx, run)


@mcp.tool(annotations=READ)
def spending_summary(
    ctx: Context,
    group: str | None = None,
    date_from: Date | None = None,
    date_to: Date | None = None,
    person: str | None = None,
) -> dict:
    """Ausgaben summiert nach Kategorie, Monat und Person, optional für einen Zeitraum.

    Mit `person` zählt nur deren Anteil. Beispiel: „Was haben wir im Dezember für Essen ausgegeben?“
    → date_from=2026-12-01, date_to=2026-12-31, dann Kategorien groceries und restaurant ansehen.
    """

    def run(db: Session, user: User):
        g = _group(db, user, group)
        member = _member(g, person).id if person else None
        s = stats_for(db, g, date_from=date_from, date_to=date_to, member=member)
        names = _names(g)
        s["by_member"] = {names[x["member_id"]]: x["amount"] for x in s["by_member"]}
        s["group"] = g.name
        return s

    return _run(ctx, run)


@mcp.tool(annotations=WRITE)
def add_expense(
    ctx: Context,
    title: str,
    amount: Decimal,
    group: str | None = None,
    paid_by: str | None = None,
    split_between: list[str] | None = None,
    split_mode: Literal["equal", "shares", "percent", "amounts"] = "equal",
    split_weights: dict[str, Decimal] | None = None,
    currency: str | None = None,
    date: Date | None = None,
    category: str | None = None,
    notes: str | None = None,
    kind: Literal["expense", "income"] = "expense",
) -> dict:
    """Ausgabe (oder Einnahme) erfassen.

    - `paid_by`: Name der zahlenden Person, Standard: ich selbst.
    - `split_between`: Namen, Standard: alle aktiven Mitglieder, gleichmäßig.
    - `split_mode` mit `split_weights` ({Name: Wert}) für Anteile, Prozent oder feste Beträge.
    - `currency`: z. B. "CHF"; der Kurs kommt aus der Gruppe.
    - `category`: wird sonst aus dem Titel erraten.
    """

    def run(db: Session, user: User):
        g = _group(db, user, group)
        payer = _member(g, paid_by) if paid_by else _me(g, user)
        if payer is None:
            raise ToolError("Bitte `paid_by` angeben")
        if split_weights:
            split = [SplitIn(member_id=_member(g, n).id, weight=w) for n, w in split_weights.items()]
        elif split_between:
            split = [SplitIn(member_id=_member(g, n).id) for n in split_between]
        else:
            split = [SplitIn(member_id=m.id) for m in g.members if not m.archived]
        body = EntryIn(
            kind=kind,
            title=title,
            amount=amount,
            currency=currency,
            date=date,
            category=category,
            split_mode=split_mode if split_weights else "equal",
            payers=[PayerIn(member_id=payer.id)],
            split=split,
            notes=notes,
        )
        e, _ = create_entry(db, g, user, body)
        from spliddy_api.push import notify_new_entry

        notify_new_entry(e.id, user.id)
        return {"created": _describe(e, g)}

    return _run(ctx, run)


@mcp.tool(annotations=WRITE)
def add_transfer(
    ctx: Context, from_person: str, to_person: str, amount: Decimal, group: str | None = None, date: Date | None = None, title: str = "Ausgleich"
) -> dict:
    """Überweisung zwischen zwei Personen erfassen, z. B. wenn jemand Schulden zurückzahlt."""

    def run(db: Session, user: User):
        g = _group(db, user, group)
        body = EntryIn(
            kind="transfer",
            title=title,
            amount=amount,
            date=date,
            payers=[PayerIn(member_id=_member(g, from_person).id)],
            split=[SplitIn(member_id=_member(g, to_person).id)],
        )
        e, _ = create_entry(db, g, user, body)
        return {"created": _describe(e, g)}

    return _run(ctx, run)


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=True, idempotentHint=True, openWorldHint=False))
def edit_entry(
    ctx: Context,
    entry_id: str,
    title: str | None = None,
    amount: Decimal | None = None,
    date: Date | None = None,
    category: str | None = None,
    notes: str | None = None,
    paid_by: str | None = None,
    split_between: list[str] | None = None,
    split_mode: Literal["equal", "shares", "percent", "amounts"] | None = None,
    split_weights: dict[str, Decimal] | None = None,
    currency: str | None = None,
    kind: Literal["expense", "income"] | None = None,
) -> dict:
    """Bestehenden Eintrag umbenennen oder ändern. Nur angegebene Felder ändern sich, alles andere bleibt.

    - `entry_id`: aus `list_entries`.
    - `category` bleibt beim Umbenennen gleich, bei Bedarf mit angeben.
    - `notes`: ersetzt die Notiz, "" löscht sie.
    - `paid_by`: diese Person hat den ganzen Betrag bezahlt.
    - `split_between`: Namen, gleichmäßig aufgeteilt.
    - `split_mode` mit `split_weights` ({Name: Wert}) für Anteile, Prozent oder feste Beträge.
    - Bei Überweisungen ist `paid_by` der Absender und `split_between` der eine Empfänger.
    """

    def run(db: Session, user: User):
        g, e = _entry(db, user, entry_id)
        if e.deleted_at is not None:
            raise ToolError("Der Eintrag liegt im Papierkorb, bitte erst in der App wiederherstellen")
        if e.kind == "transfer" and (kind or split_mode or split_weights):
            raise ToolError("Bei einer Überweisung lassen sich Art und Aufteilung nicht ändern")

        new_amount = e.amount if amount is None else amount
        payers_before = [p for p in e.parts if p.paid]
        if paid_by:
            payers = [PayerIn(member_id=_member(g, paid_by).id)]
        elif len(payers_before) == 1:
            payers = [PayerIn(member_id=payers_before[0].member_id)]
        elif new_amount != e.amount:
            raise ToolError("Mehrere Personen haben bezahlt, zum Ändern des Betrags bitte `paid_by` angeben")
        else:
            payers = [PayerIn(member_id=p.member_id, amount=p.paid) for p in payers_before]

        mode = split_mode or ("equal" if split_between and not split_weights else e.split_mode)
        if split_weights:
            if mode == "equal":
                raise ToolError("Zu `split_weights` bitte `split_mode` shares, percent oder amounts angeben")
            split = [SplitIn(member_id=_member(g, n).id, weight=w) for n, w in split_weights.items()]
        elif mode != "equal" and (split_mode or split_between):
            raise ToolError(f"Für `split_mode` {mode} bitte `split_weights` angeben")
        elif split_between:
            split = [SplitIn(member_id=_member(g, n).id) for n in split_between]
        elif split_mode:
            split = [SplitIn(member_id=p.member_id) for p in e.parts if p.owed]
        else:
            split = [SplitIn(member_id=p.member_id, weight=p.weight) for p in e.parts if p.weight is not None]

        same_split = new_amount == e.amount and not (split_between or split_mode or split_weights)
        owed_before = {p.member_id: p.owed for p in e.parts}
        new_currency = (currency or e.currency).upper()
        body = EntryIn(
            kind=kind or e.kind,
            title=e.title if title is None else title,
            emoji=e.emoji,
            category=category or e.category,
            amount=new_amount,
            currency=new_currency,
            rate=e.rate if new_currency == e.currency else None,
            date=date or e.date,
            split_mode=mode,
            payers=payers,
            split=split,
            notes=e.notes if notes is None else notes,
        )
        apply_entry(db, g, e, body)
        if same_split:
            # Rest-Cents (z. B. aus dem Splid-Import) nicht neu verteilen, sonst ändern sich Salden.
            for p in e.parts:
                p.owed = owed_before.get(p.member_id, Decimal(0))
        log_event(db, e, user, "updated")
        db.commit()
        db.refresh(e)
        return {"updated": _describe(e, g)}

    return _run(ctx, run)


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=False))
def delete_entry(ctx: Context, entry_id: str) -> dict:
    """Eintrag in den Papierkorb legen (lässt sich in der App wiederherstellen)."""

    def run(db: Session, user: User):
        from spliddy_api.auth import now

        g, e = _entry(db, user, entry_id)
        if e.deleted_at is None:
            e.deleted_at = now()
            log_event(db, e, user, "deleted")
            db.commit()
        return {"deleted": _describe(e, g)}

    return _run(ctx, run)


@mcp.tool(annotations=READ)
def list_categories(ctx: Context) -> dict:
    """Verfügbare Kategorien (ID → Name und Emoji)."""
    return {k: f"{v['emoji']} {v['name']}" for k, v in CATEGORIES.items()}


# --- ASGI-Einbindung -----------------------------------------------------------------

_http_app = None


def http_app():
    global _http_app
    if _http_app is None:
        _http_app = mcp.streamable_http_app(streamable_http_path="/mcp", stateless_http=True, json_response=True, host="0.0.0.0")
    return _http_app


def lifespan_manager():
    """Pro App-Start ein frischer Session-Manager (run() geht nur einmal je Instanz)."""
    global _http_app
    _http_app = None
    http_app()
    return mcp.session_manager.run()


async def _reject(send, status: int, message: str) -> None:
    body = ('{"error": "%s"}' % message).encode()
    headers = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
    if status == 401:
        headers.append((b"www-authenticate", b'Bearer realm="spliddy"'))
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


class MCPAuthMiddleware:
    """Leitet /mcp und /mcp/<token> an den MCP-Server weiter, nach Prüfung des Tokens."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        if scope["type"] != "http" or not (path == "/mcp" or path.startswith("/mcp/")):
            return await self.app(scope, receive, send)

        headers = [(k, v) for k, v in scope.get("headers", []) if k.lower() != USER_HEADER.encode()]
        token = None
        for k, v in headers:
            if k.lower() == b"authorization" and v.lower().startswith(b"bearer "):
                token = v[7:].decode().strip()
        rest = path[len("/mcp/") :].strip("/") if path.startswith("/mcp/") else ""
        if rest:
            token = rest

        if not token:
            return await _reject(send, 401, "Token fehlt")
        from starlette.concurrency import run_in_threadpool

        def lookup() -> str | None:
            with session_factory()() as db:
                user = user_from_bearer(db, token)
                return str(user.id) if user else None

        uid = await run_in_threadpool(lookup)
        if not uid:
            return await _reject(send, 401, "Token ungültig")
        headers.append((USER_HEADER.encode(), uid.encode()))
        scope = {**scope, "path": "/mcp", "raw_path": b"/mcp", "headers": headers}
        await http_app()(scope, receive, send)


__all__ = ["mcp", "MCPAuthMiddleware", "lifespan_manager"]
