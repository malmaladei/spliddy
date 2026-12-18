"""Belege, Wechselkurse und Export (CSV/PDF)."""

import csv
import io
import time
import uuid
from datetime import date as Date
from decimal import Decimal
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from spliddy_api.auth import CurrentUser
from spliddy_api.categories import CATEGORIES
from spliddy_api.db import get_session
from spliddy_api.entries import balances_json, entry_json, entry_query, get_entry_for
from spliddy_api.groups import get_group_for
from spliddy_api.models import Entry, Receipt

router = APIRouter(prefix="/api", tags=["extras"])
DB = Annotated[Session, Depends(get_session)]

MAX_RECEIPT = 8 * 1024 * 1024
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"}


# --- Belege -----------------------------------------------------------------------


@router.post("/entries/{entry_id}/receipts")
async def upload_receipt(entry_id: uuid.UUID, user: CurrentUser, db: DB, file: Annotated[UploadFile, File()]) -> dict:
    _, e = get_entry_for(db, user, entry_id)
    ctype = (file.content_type or "").split(";")[0].strip().lower()
    if ctype not in ALLOWED_TYPES:
        raise HTTPException(400, "Nur Bilder oder PDF")
    data = await file.read(MAX_RECEIPT + 1)
    if len(data) > MAX_RECEIPT:
        raise HTTPException(413, "Beleg ist zu groß (max. 8 MB)")
    r = Receipt(entry_id=e.id, content_type=ctype, data=data, size=len(data))
    db.add(r)
    db.commit()
    db.refresh(e)
    return entry_json(e)


@router.get("/receipts/{receipt_id}")
def get_receipt(receipt_id: uuid.UUID, user: CurrentUser, db: DB) -> Response:
    r = db.get(Receipt, receipt_id)
    if not r:
        raise HTTPException(404)
    get_entry_for(db, user, r.entry_id)
    return Response(r.data, media_type=r.content_type, headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.delete("/receipts/{receipt_id}")
def delete_receipt(receipt_id: uuid.UUID, user: CurrentUser, db: DB) -> dict:
    r = db.get(Receipt, receipt_id)
    if not r:
        raise HTTPException(404)
    get_entry_for(db, user, r.entry_id)
    db.delete(r)
    db.commit()
    return {"ok": True}


# --- Wechselkurse (EZB über frankfurter.app) ---------------------------------------

_rates_cache: dict[str, tuple[float, dict]] = {}


def fetch_rates(base: str) -> dict:
    base = base.upper()
    hit = _rates_cache.get(base)
    if hit and time.time() - hit[0] < 6 * 3600:
        return hit[1]
    try:
        r = httpx.get(f"https://api.frankfurter.app/latest?from={base}", timeout=8)
        r.raise_for_status()
        data = r.json()
    except Exception as e:  # noqa: BLE001
        if hit:
            return hit[1]
        raise HTTPException(502, "Wechselkurse gerade nicht erreichbar, bitte Kurs von Hand eintragen") from e
    _rates_cache[base] = (time.time(), data)
    return data


@router.get("/rates")
def rates(user: CurrentUser, base: str = "EUR", to: str | None = None) -> dict:
    """Kurs als „Basiswährung je 1 Einheit Fremdwährung“, also wie in der Gruppe gespeichert."""
    data = fetch_rates(base)
    out = {code: str((Decimal(1) / Decimal(str(v))).quantize(Decimal("0.00000001"))) for code, v in data.get("rates", {}).items()}
    if to:
        code = to.upper()
        if code not in out:
            raise HTTPException(404, f"Kein Kurs für {code}")
        return {"base": base.upper(), "date": data.get("date"), "code": code, "rate": out[code]}
    return {"base": base.upper(), "date": data.get("date"), "rates": out}


# --- Export -----------------------------------------------------------------------------


def _export_entries(db: Session, g, date_from: Date | None, date_to: Date | None) -> list[Entry]:
    stmt = entry_query(g, date_from=date_from, date_to=date_to).order_by(Entry.date, Entry.created_at)
    return list(db.scalars(stmt))


def _de(value: Decimal | str) -> str:
    text = f"{Decimal(value):,.2f}"
    return text.replace(",", "X").replace(".", ",").replace("X", ".")


def _safe_filename(name: str) -> str:
    keep = "".join(c if c.isalnum() or c in " -_" else "_" for c in name).strip()
    return keep or "spliddy"


@router.get("/groups/{group_id}/export.csv")
def export_csv(
    group_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    date_from: Annotated[Date | None, Query(alias="from")] = None,
    date_to: Annotated[Date | None, Query(alias="to")] = None,
) -> Response:
    g = get_group_for(db, user, group_id)
    members = [m for m in g.members]
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(
        ["Datum", "Art", "Titel", "Kategorie", "Betrag", "Währung", "Kurs", f"Betrag {g.currency}", "Bezahlt von", "Notiz"]
        + [f"{m.name} bezahlt" for m in members]
        + [f"{m.name} Anteil" for m in members]
    )
    kinds = {"expense": "Ausgabe", "income": "Einnahme", "transfer": "Überweisung"}
    names = {m.id: m.name for m in members}
    for e in _export_entries(db, g, date_from, date_to):
        paid = {p.member_id: p.paid for p in e.parts}
        owed = {p.member_id: p.owed for p in e.parts}
        payers = ", ".join(names[p.member_id] for p in e.parts if p.paid)
        w.writerow(
            [
                e.date.isoformat(),
                kinds.get(e.kind, e.kind),
                e.title,
                CATEGORIES.get(e.category, CATEGORIES["other"])["name"],
                _de(e.amount),
                e.currency,
                str(e.rate.normalize()),
                _de(e.amount * e.rate),
                payers,
                e.notes or "",
            ]
            + [_de(paid.get(m.id, 0)) for m in members]
            + [_de(owed.get(m.id, 0)) for m in members]
        )
    # BOM, damit Excel die Umlaute richtig erkennt.
    data = "\ufeff" + buf.getvalue()
    fname = _safe_filename(g.name)
    return Response(
        data.encode(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}.csv"'},
    )


@router.get("/groups/{group_id}/export.pdf")
def export_pdf(
    group_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    date_from: Annotated[Date | None, Query(alias="from")] = None,
    date_to: Annotated[Date | None, Query(alias="to")] = None,
) -> Response:
    from fpdf import FPDF

    g = get_group_for(db, user, group_id)
    names = {m.id: m.name for m in g.members}
    entries = _export_entries(db, g, date_from, date_to)
    bal = balances_json(db, g)

    def t(s: str) -> str:
        # Kernschriften von fpdf können nur Latin-1: Emojis raus, € als EUR.
        return s.replace("€", "EUR").replace("–", "-").replace("„", '"').replace("“", '"').encode("latin-1", "ignore").decode("latin-1").strip() if s else ""

    def money(v, cur: str) -> str:
        return f"{_de(v)} {cur}"

    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(True, margin=15)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 18)
    pdf.cell(0, 10, t(g.name), new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    span = ""
    if date_from or date_to:
        span = f" | Zeitraum {date_from or '...'} bis {date_to or '...'}"
    pdf.cell(0, 6, t(f"Stand {Date.today():%d.%m.%Y} | {len(entries)} Einträge{span}"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "Salden", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    for b in bal["balances"]:
        mid = uuid.UUID(b["member_id"])
        pdf.cell(60, 6, t(names[mid]))
        pdf.cell(40, 6, money(b["balance"], g.currency), align="R")
        pdf.cell(60, 6, t(f"Ausgaben-Anteil {money(b['spent'], g.currency)}"), align="R", new_x="LMARGIN", new_y="NEXT")
    if bal["settlements"]:
        pdf.ln(2)
        pdf.set_font("Helvetica", "B", 12)
        pdf.cell(0, 8, "Ausgleichszahlungen", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 10)
        for s in bal["settlements"]:
            line = f"{names[uuid.UUID(s['from'])]} zahlt an {names[uuid.UUID(s['to'])]}: {money(s['amount'], g.currency)}"
            pdf.cell(0, 6, t(line), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "Einträge", new_x="LMARGIN", new_y="NEXT")
    cols = [(22, "Datum"), (68, "Titel"), (32, "Betrag"), (32, f"in {g.currency}"), (36, "Bezahlt von")]
    pdf.set_font("Helvetica", "B", 9)
    pdf.set_fill_color(240, 238, 232)
    for w, h in cols:
        pdf.cell(w, 7, t(h), fill=True, align="R" if h.startswith(("Betrag", "in ")) else "L")
    pdf.ln()
    pdf.set_font("Helvetica", "", 9)
    for e in entries:
        payer = ", ".join(names[p.member_id] for p in e.parts if p.paid)
        title = e.title or ("Überweisung" if e.kind == "transfer" else "")
        if e.kind == "transfer":
            to = ", ".join(names[p.member_id] for p in e.parts if p.owed)
            title = f"{title} an {to}"
        elif e.kind == "income":
            title = f"{title} (Einnahme)"
        pdf.cell(22, 6, f"{e.date:%d.%m.%Y}")
        pdf.cell(68, 6, t(title)[:42])
        pdf.cell(32, 6, money(e.amount, e.currency), align="R")
        pdf.cell(32, 6, money(e.amount * e.rate, g.currency), align="R")
        pdf.cell(36, 6, t(payer)[:22], new_x="LMARGIN", new_y="NEXT")
    pdf.ln(3)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(0, 6, t(f"Gesamtausgaben: {money(bal['total'], g.currency)}"), new_x="LMARGIN", new_y="NEXT")

    fname = _safe_filename(g.name)
    return Response(
        bytes(pdf.output()),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}.pdf"'},
    )

