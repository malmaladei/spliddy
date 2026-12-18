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
