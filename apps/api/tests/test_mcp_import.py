import json
import os
from datetime import date
from decimal import Decimal as D

import pytest

from tests.test_api import make_group


def rpc(client, method, params=None, token=None, path="/mcp"):
    headers = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = client.post(path, headers=headers, content=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}))
    return r


def call(client, token, name, **args):
    r = rpc(client, "tools/call", {"name": name, "arguments": args}, token)
    assert r.status_code == 200, r.text
    res = r.json()["result"]
    assert not res.get("isError"), res
    return res.get("structuredContent") or json.loads(res["content"][0]["text"])


def test_mcp(client, app) -> None:
    from fastapi.testclient import TestClient

    g = make_group(client)
    token = client.post("/api/auth/tokens", json={"name": "Claude"}).json()["token"]
    with TestClient(app) as c:
        assert rpc(c, "tools/list").status_code == 401
        assert rpc(c, "tools/list", token="spl_falsch").status_code == 401
        tools = rpc(c, "tools/list", token=token).json()["result"]["tools"]
        assert {"add_expense", "get_balances", "spending_summary", "list_entries"} <= {t["name"] for t in tools}

        created = call(c, token, "add_expense", title="Pizza", amount="30", date="2026-12-05")
        assert created["created"]["category"] == "restaurant"
        assert created["created"]["split"] == {"Philipp": "15.00", "Leonie": "15.00"}
        call(c, token, "add_expense", title="Rewe", amount="20", paid_by="leonie", split_between=["Philipp"], date="2026-11-05")
        bal = call(c, token, "get_balances")
        assert bal["balances"] == {"Philipp": "-5.00", "Leonie": "5.00"}
        assert bal["settle_up"] == [{"from": "Philipp", "to": "Leonie", "amount": "5.00"}]
        summary = call(c, token, "spending_summary", date_from="2026-12-01", date_to="2026-12-31")
        assert summary["total"] == "30.00"
        listed = call(c, token, "list_entries", search="rew")
        assert listed["count"] == 1
        # Token im Pfad
        r = rpc(c, "tools/call", {"name": "list_groups", "arguments": {}}, path=f"/mcp/{token}")
        assert r.status_code == 200 and "Alltag" in r.text
        call(c, token, "add_transfer", from_person="Philipp", to_person="Leonie", amount="5")
        assert call(c, token, "get_balances")["settle_up"] == []
        deleted = call(c, token, "delete_entry", entry_id=listed["entries"][0]["id"])
        assert deleted["deleted"]["title"] == "Rewe"
    assert g


def test_mcp_edit_entry(client, app, db) -> None:
    from fastapi.testclient import TestClient

    from spliddy_api.models import EntryPart

    make_group(client)
    token = client.post("/api/auth/tokens", json={"name": "Claude"}).json()["token"]
    with TestClient(app) as c:

        def error(**args) -> str:
            res = rpc(c, "tools/call", {"name": "edit_entry", "arguments": args}, token).json()["result"]
            assert res["isError"], res
            return res["content"][0]["text"]

        old = call(c, token, "add_expense", title="Aktomat", amount="50.17", date="2026-12-05", notes="Wein")["created"]
        eid = old["id"]
        # Rest-Cent andersherum, wie es der Splid-Import machen kann: Umbenennen darf ihn nicht verschieben
        parts = sorted(db.query(EntryPart).filter_by(entry_id=eid), key=lambda p: p.owed)
        parts[0].owed, parts[1].owed = parts[1].owed, parts[0].owed
        db.commit()
        swapped = call(c, token, "list_entries")["entries"][0]
        assert swapped["split"] != old["split"]

        new = call(c, token, "edit_entry", entry_id=eid, title="Agromart (Lebensmittel, Wein)")["updated"]
        assert new == {**swapped, "title": "Agromart (Lebensmittel, Wein)"}
        assert [h["action"] for h in client.get(f"/api/entries/{eid}/history").json()] == ["created", "updated"]

        new = call(c, token, "edit_entry", entry_id=eid, amount="60", paid_by="Leonie", category="groceries", notes="")["updated"]
        assert new["paid_by"] == {"Leonie": "60.00"} and new["split"] == {"Philipp": "30.00", "Leonie": "30.00"}
        assert new["category"] == "groceries" and "notes" not in new and new["date"] == "2026-12-05"

        new = call(c, token, "edit_entry", entry_id=eid, split_mode="percent", split_weights={"Philipp": "25", "Leonie": "75"})["updated"]
        assert new["split"] == {"Philipp": "15.00", "Leonie": "45.00"}
        new = call(c, token, "edit_entry", entry_id=eid, amount="100")["updated"]
        assert new["split"] == {"Philipp": "25.00", "Leonie": "75.00"}
        new = call(c, token, "edit_entry", entry_id=eid, split_between=["Philipp"])["updated"]
        assert new["split"] == {"Philipp": "100.00"}
        assert call(c, token, "get_balances")["balances"] == {"Philipp": "-100.00", "Leonie": "100.00"}

        assert "split_weights" in error(entry_id=eid, split_mode="shares")
        assert "Unbekannte Kategorie" in error(entry_id=eid, category="quatsch")
        assert "Ungültige ID" in error(entry_id="quatsch", title="x")

        t = call(c, token, "add_transfer", from_person="Philipp", to_person="Leonie", amount="5")["created"]
        t = call(c, token, "edit_entry", entry_id=t["id"], amount="7", title="Bar")["updated"]
        assert (t["kind"], t["title"], t["paid_by"], t["split"]) == ("transfer", "Bar", {"Philipp": "7.00"}, {"Leonie": "7.00"})

        call(c, token, "delete_entry", entry_id=eid)
        assert "Papierkorb" in error(entry_id=eid, title="x")


def test_build_entries_synthetic(client, db) -> None:
    from spliddy_api.models import Group, Member
    from spliddy_api.splid_import import Parsed, Row, build_entries

    parsed = Parsed(
        name="Test",
        members=["A", "B"],
        currency="EUR",
        currencies={"CHF": ("CHF", D("0.8611"))},
        settlements=[],
        totals={},
        rows=[
            Row("Rewe", D("10.00"), "€", date(2020, 1, 1), {"A": D("10.00")}, {"A": D("-5.00"), "B": D("-5.00")}),
            Row("Zahlung", D("7.00"), "€", date(2020, 1, 2), {"B": D("7.00")}, {"A": D("-7.00")}),
            Row("Fondue", D("130.00"), "CHF", date(2020, 1, 3), {"A": D("111.94")}, {"A": D("-55.97"), "B": D("-55.97")}),
            Row("Geschenk", D("61.00"), "€", date(2020, 1, 4), {"A": D("61.00")}, {"B": D("-61.00")}),
            Row("Ungleich", D("10.00"), "€", date(2020, 1, 5), {"A": D("10.00")}, {"A": D("-7.00"), "B": D("-3.00")}),
        ],
    )
    g = Group(name="x", currency="EUR", invite_code="abc")
    db.add(g)
    db.flush()
    a, b = Member(group_id=g.id, name="A"), Member(group_id=g.id, name="B")
    db.add_all([a, b])
    db.flush()
    entries = build_entries(parsed, g, {"A": a.id, "B": b.id}, None)
    kinds = [e.kind for e in entries]
    assert kinds == ["expense", "transfer", "expense", "expense", "expense"]
    fondue = entries[2]
    assert fondue.currency == "CHF" and fondue.rate == D("0.86107692")
    assert entries[4].split_mode == "amounts"
    assert {p.member_id: p.owed for p in entries[4].parts} == {a.id: D("7.00"), b.id: D("3.00")}


@pytest.mark.skipif(not os.environ.get("SPLID_PDF"), reason="SPLID_PDF nicht gesetzt (private Testdaten)")
def test_import_real_pdf(client) -> None:
    data = open(os.environ["SPLID_PDF"], "rb").read()
    prev = client.post("/api/import/splid/preview", files={"file": ("s.pdf", data, "application/pdf")}).json()
    assert prev["entries"] > 0
    r = client.post("/api/import/splid", files={"file": ("s.pdf", data, "application/pdf")}, data={"me": prev["members"][-1]})
    assert r.status_code == 200, r.text
    out = r.json()
    print(out["imported"], out["check"])
    for person, v in out["check"].items():
        assert abs(D(v["imported"]) - D(v["splid"])) <= D("0.05"), (person, v)
