"""Import aus Splid: liest die PDF-„Zusammenfassung“, die Splid unter „Exportieren“ erzeugt.

Die PDF hat je Eintrag eine Zeile mit Titel, Betrag (Originalwährung), Zahler, Datum und je Person
zwei Spalten: bezahlt und Anteil, beide in der Gruppenwährung. Am Ende stehen Ausgleichszahlungen,
Wechselkurse und Gesamtkosten.
"""

import hashlib
import io
import re
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date as Date
from datetime import datetime
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from spliddy_api.auth import CurrentUser
from spliddy_api.categories import guess_category
from spliddy_api.db import get_session
from spliddy_api.entries import balances_json
from spliddy_api.groups import COLORS, TINTS, group_json, new_invite_code
from spliddy_api.models import Entry, EntryEvent, EntryPart, Group, GroupAccess, GroupCurrency, Member, User
from spliddy_api.money import cents, distribute

router = APIRouter(prefix="/api/import", tags=["import"])
DB = Annotated[Session, Depends(get_session)]

NUM = re.compile(r"^-?\d{1,3}(\.\d{3})*,\d{2}$")
DATE = re.compile(r"^\d{2}\.\d{2}\.\d{2,4}$")
SYMBOLS = {"€": "EUR", "$": "USD", "£": "GBP", "CHF": "CHF", "¥": "JPY", "zł": "PLN", "Kč": "CZK", "Ft": "HUF"}
TRANSFER_WORDS = re.compile(r"zahlung|ausgleich|überweis|rückzahl|zurückgezahlt|paypal|schulden", re.I)
MAX_PDF = 30 * 1024 * 1024


def num(text: str) -> Decimal:
    return Decimal(text.replace(".", "").replace(",", "."))


@dataclass
class Row:
    title: str
    amount: Decimal
    symbol: str
    date: Date
    paid: dict[str, Decimal] = field(default_factory=dict)
    share: dict[str, Decimal] = field(default_factory=dict)


@dataclass
class Parsed:
    name: str
    members: list[str]
    rows: list[Row]
    currency: str
    currencies: dict[str, tuple[str, Decimal]]  # Symbol -> (Code, Kurs)
    settlements: list[tuple[str, str, Decimal]]
    totals: dict[str, Decimal]


def _lines(page) -> list[list[dict]]:
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False, extra_attrs=["size"])
    rows: dict[int, list[dict]] = defaultdict(list)
    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
        key = next((k for k in rows if abs(k - w["top"]) < 6), None)
        rows[key if key is not None else round(w["top"])].append(w)
    return [sorted(v, key=lambda w: w["x0"]) for _, v in sorted(rows.items())]


def _parse_date(text: str) -> Date:
    fmt = "%d.%m.%y" if len(text) == 8 else "%d.%m.%Y"
    return datetime.strptime(text, fmt).date()


def parse_pdf(data: bytes) -> Parsed:
    import pdfplumber

    try:
        pdf = pdfplumber.open(io.BytesIO(data))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, "Das ist keine lesbare PDF") from e

    name = ""
    header: dict[str, dict] | None = None
    members: list[str] = []
    rows: list[Row] = []
    currencies: dict[str, tuple[str, Decimal]] = {}
    settlements: list[tuple[str, str, Decimal]] = []
    totals: dict[str, Decimal] = {}
    base_symbol = "€"
    section = "entries"

    with pdf:
        for page in pdf.pages:
            for line in _lines(page):
                texts = [w["text"] for w in line]
                joined = " ".join(texts)
                if not name and "—" in texts:
                    name = " ".join(texts[: texts.index("—")])
                    continue
                if texts[:1] == ["Titel"] and "Betrag" in texts:
                    header = {w["text"]: w for w in line}
                    if not members:
                        start = next(i for i, w in enumerate(line) if w["text"] == "am") + 1
                        members_words = line[start:]
                        # Namen können Leerzeichen enthalten: Wörter mit kleinem Abstand zusammenfassen.
                        groups: list[list[dict]] = []
                        for w in members_words:
                            if groups and w["x0"] - groups[-1][-1]["x1"] < 25:
                                groups[-1].append(w)
                            else:
                                groups.append([w])
                        cols = []
                        for g in groups:
                            label = " ".join(w["text"] for w in g)
                            cols.append((label, (g[0]["x0"] + g[-1]["x1"]) / 2))
                        members = [c[0] for c in cols]
                        header["_cols"] = cols  # type: ignore[assignment]
                    continue
                if joined.strip() == "Ausgleichszahlungen":
                    section = "settle"
                    continue
                if joined.strip() == "Währungen":
                    section = "currencies"
                    continue
                if joined.strip() == "Gesamtkosten":
                    section = "totals"
                    continue

                if section == "entries" and header is not None:
                    row = _parse_row(line, header, members)
                    if row:
                        rows.append(row)
                elif section == "settle":
                    m = re.match(r"^(.+?) schuldet (.+?) (-?[\d.]+,\d{2}) (\S+)$", joined)
                    if m:
                        settlements.append((m.group(1), m.group(2), num(m.group(3))))
                        base_symbol = m.group(4)
                elif section == "currencies":
                    m = re.match(r"^.+\((\w{3})\) [\d.]+,\d+ (\S+) = ([\d.]+,\d+) (\S+)$", joined)
                    if m:
                        currencies[m.group(2)] = (m.group(1), num(m.group(3)))
                        base_symbol = m.group(4)
                elif section == "totals":
                    m = re.match(r"^(.+?) (-?[\d.]+,\d{2}) (\S+)$", joined)
                    if m and m.group(1) != "Summe":
                        totals[m.group(1)] = num(m.group(2))

    if not members or not rows:
        raise HTTPException(400, "Keine Splid-Einträge in der PDF gefunden")
    currency = SYMBOLS.get(base_symbol, base_symbol if len(base_symbol) == 3 else "EUR")
    return Parsed(name or "Splid-Import", members, rows, currency, currencies, settlements, totals)


def _parse_row(line: list[dict], header: dict, members: list[str]) -> Row | None:
    created = header.get("Erstellt")
    datum = header.get("Datum")
    von = header.get("Von")
    betrag = header.get("Betrag")
    if not (created and datum and von and betrag):
        return None
    cols: list[tuple[str, float]] = header["_cols"]
    left_of_people = min(c[1] for c in cols) - 120

    date_tokens = [w for w in line if DATE.match(w["text"]) and w["x0"] > datum["x0"] - 30 and w["x1"] < left_of_people]
    if not date_tokens:
        return None
    # „Datum“ ist oft „–“, dann gilt „Erstellt am“.
    when = _parse_date(date_tokens[0]["text"])

    pre = [w for w in line if w["x1"] < von["x0"] - 5]
    # Betrag und Währungssymbol stehen direkt vor der Von-Spalte.
    amount_idx = max((i for i, w in enumerate(pre) if NUM.match(w["text"].lstrip("-"))), default=None)
    if amount_idx is None:
        return None
    amount = num(pre[amount_idx]["text"])
    symbol = " ".join(w["text"] for w in pre[amount_idx + 1 :]) or "€"
    title = " ".join(w["text"] for w in pre[:amount_idx]).strip()
    if title == "–":
        title = ""

    row = Row(title=title, amount=amount, symbol=symbol, date=when)
    for w in line:
        if w["x0"] < left_of_people or not NUM.match(w["text"].lstrip("-")):
            continue
        center = (w["x0"] + w["x1"]) / 2
        person, pcenter = min(cols, key=lambda c: abs(c[1] - center))
        target = row.paid if center < pcenter else row.share
        target[person] = target.get(person, Decimal(0)) + num(w["text"])
    if not row.paid and not row.share:
        return None
    return row


# --- Umwandeln in Einträge ---------------------------------------------------------


def build_entries(parsed: Parsed, g: Group, member_ids: dict[str, uuid.UUID], user: User | None) -> list[Entry]:
    out: list[Entry] = []
    seen: dict[str, int] = defaultdict(int)
    drift: dict[str, Decimal] = defaultdict(Decimal)
    for row in parsed.rows:
        code, _ = parsed.currencies.get(row.symbol, (SYMBOLS.get(row.symbol, parsed.currency), Decimal(1)))
        if row.symbol in SYMBOLS and SYMBOLS[row.symbol] == parsed.currency:
            code = parsed.currency
        paid_total = sum(row.paid.values(), Decimal(0))
        kind = "expense"
        sign = Decimal(1)
        if paid_total < 0:
            kind, sign = "income", Decimal(-1)
            paid_total = -paid_total
        if paid_total == 0:
            continue
        rate = Decimal(1) if code == parsed.currency else (paid_total / row.amount).quantize(Decimal("0.00000001"))

        payers = {p: sign * v for p, v in row.paid.items() if v}
        sharers = {p: -sign * v for p, v in row.share.items()}
        if (
            kind == "expense"
            and len(payers) == 1
            and len(sharers) == 1
            and next(iter(payers)) != next(iter(sharers))
            and TRANSFER_WORDS.search(row.title or "")
        ):
            kind = "transfer"

        # Bezahlt in Originalwährung
        if len(payers) == 1:
            paid_orig = {next(iter(payers)): row.amount}
        else:
            paid_orig = distribute(row.amount, payers)
        # Anteile: gleich verteilt, wenn die PDF-Werte (fast) gleich sind, sonst feste Beträge.
        values = list(sharers.values())
        if not sharers:
            continue
        if max(values) - min(values) <= Decimal("0.01"):
            mode = "equal"
            # Splid rechnet mit Bruchteilen von Cents. Den Rest-Cent bekommt deshalb, wer bisher
            # durch Rundung am wenigsten bezahlt hat, damit sich die Rundung über alle Einträge ausgleicht.
            order = sorted(sharers, key=lambda p: -drift[p])
            owed = distribute(row.amount, {p: Decimal(1) for p in order})
            exact = row.amount / len(sharers)
            for p in sharers:
                drift[p] += (exact - owed[p]) * rate
            weights = {p: Decimal(1) for p in sharers}
        else:
            mode = "amounts"
            owed = distribute(row.amount, {p: v for p, v in sharers.items() if v > 0} or {p: Decimal(1) for p in sharers})
            weights = dict(owed)
        title = row.title
        ref_base = f"{row.date}|{title}|{row.amount}|{row.symbol}"
        seen[ref_base] += 1
        ref = hashlib.sha1(f"{ref_base}|{seen[ref_base]}".encode()).hexdigest()[:20]
        e = Entry(
            id=uuid.uuid4(),
            group_id=g.id,
            kind=kind,
            title=title or ("Überweisung" if kind == "transfer" else ""),
            category="transfer" if kind == "transfer" else guess_category(title),
            amount=row.amount,
            currency=code,
            rate=rate,
            date=row.date,
            split_mode=mode,
            created_by=user.id if user else None,
            import_ref=f"splid:{ref}",
        )
        for person in dict.fromkeys([*paid_orig, *owed]):
            e.parts.append(
                EntryPart(
                    member_id=member_ids[person],
                    paid=paid_orig.get(person, Decimal(0)),
                    owed=owed.get(person, Decimal(0)),
                    weight=weights.get(person),
                )
            )
        out.append(e)
    return out


def summary(parsed: Parsed) -> dict:
    expected = {p: Decimal(0) for p in parsed.members}
    for debtor, creditor, amount in parsed.settlements:
        expected[debtor] -= amount
        expected[creditor] += amount
    return {
        "name": parsed.name,
        "members": parsed.members,
        "currency": parsed.currency,
        "currencies": [{"symbol": s, "code": c, "rate": str(r)} for s, (c, r) in parsed.currencies.items()],
        "entries": len(parsed.rows),
        "first_date": min(r.date for r in parsed.rows).isoformat(),
        "last_date": max(r.date for r in parsed.rows).isoformat(),
        "expected_balances": {p: str(v) for p, v in expected.items()},
        "settlements": [{"from": a, "to": b, "amount": str(v)} for a, b, v in parsed.settlements],
    }


async def _read(file: UploadFile) -> bytes:
    data = await file.read(MAX_PDF + 1)
    if len(data) > MAX_PDF:
        raise HTTPException(413, "PDF ist zu groß")
    return data


@router.post("/splid/preview")
async def preview(user: CurrentUser, file: Annotated[UploadFile, File()]) -> dict:
    from starlette.concurrency import run_in_threadpool

    parsed = await run_in_threadpool(parse_pdf, await _read(file))
    return summary(parsed)


@router.post("/splid")
async def import_splid(
    user: CurrentUser,
    db: DB,
    file: Annotated[UploadFile, File()],
    me: Annotated[str | None, Form()] = None,
    name: Annotated[str | None, Form()] = None,
    emoji: Annotated[str, Form()] = "🧾",
) -> dict:
    """Neue Gruppe aus einer Splid-PDF anlegen. `me` ist der eigene Name in der Splid-Gruppe."""
    from starlette.concurrency import run_in_threadpool

    parsed = await run_in_threadpool(parse_pdf, await _read(file))
    return await run_in_threadpool(_create, db, user, parsed, me, name, emoji)


def _create(db: Session, user: User, parsed: Parsed, me: str | None, name: str | None, emoji: str) -> dict:
    if me and me not in parsed.members:
        raise HTTPException(400, f"{me} kommt in der Gruppe nicht vor")
    g = Group(name=(name or parsed.name)[:120], emoji=emoji[:16] or "🧾", color=TINTS[1], currency=parsed.currency, invite_code=new_invite_code())
    db.add(g)
    db.flush()
    db.add(GroupAccess(group_id=g.id, user_id=user.id))
    member_ids: dict[str, uuid.UUID] = {}
    for i, person in enumerate(parsed.members):
        m = Member(group_id=g.id, name=person, color=COLORS[i % len(COLORS)], user_id=user.id if person == me else None)
        db.add(m)
        db.flush()
        member_ids[person] = m.id
    for symbol, (code, rate) in parsed.currencies.items():
        if code != parsed.currency:
            db.add(GroupCurrency(group_id=g.id, code=code, rate=rate))
    entries = build_entries(parsed, g, member_ids, user)
    db.add_all(entries)
    db.flush()
    from spliddy_api.entries import entry_json

    for e in entries:
        db.add(EntryEvent(group_id=g.id, entry_id=e.id, user_id=user.id, action="imported", snapshot=entry_json(e)))
    db.commit()
    db.refresh(g)

    bal = balances_json(db, g)
    names = {str(v): k for k, v in member_ids.items()}
    expected = summary(parsed)["expected_balances"]
    check = {
        names[b["member_id"]]: {"imported": b["balance"], "splid": expected.get(names[b["member_id"]], "0")}
        for b in bal["balances"]
    }
    return {"group": group_json(g, user), "imported": len(entries), "check": check}
