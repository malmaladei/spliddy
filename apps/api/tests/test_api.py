import uuid
from datetime import date, timedelta
from decimal import Decimal as D
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.conftest import make_user


def make_group(client, members=("Leonie",), **kw) -> dict:
    r = client.post("/api/groups", json={"name": "Alltag", "emoji": "🏡", "members": [{"name": m} for m in members], **kw})
    assert r.status_code == 200, r.text
    return r.json()


def ids(g) -> dict[str, str]:
    return {m["name"]: m["id"] for m in g["members"]}


def expense(client, g, amount, payer, split, **kw):
    m = ids(g)
    body = {
        "title": kw.pop("title", "Rewe"),
        "amount": str(amount),
        "payers": [{"member_id": m[payer]}],
        "split": [{"member_id": m[n], "weight": str(w)} for n, w in (split.items() if isinstance(split, dict) else ((n, 1) for n in split))],
        **kw,
    }
    r = client.post(f"/api/groups/{g['id']}/entries", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def balances(client, g) -> dict[str, D]:
    m = {v: k for k, v in ids(g).items()}
    data = client.get(f"/api/groups/{g['id']}/balances").json()
    return {m[b["member_id"]]: D(b["balance"]) for b in data["balances"]}


def test_auth_required(app) -> None:
    from fastapi.testclient import TestClient

    c = TestClient(app)
    assert c.get("/api/groups").status_code == 401
    assert c.get("/api/auth/status").json() == {"user": None, "setup": True, "open_signup": True}


def test_group_and_equal_split(client) -> None:
    g = make_group(client, members=("Leonie", "Kim"))
    assert [m["name"] for m in g["members"]] == ["Philipp", "Leonie", "Kim"]
    assert g["me"] == ids(g)["Philipp"]
    e = expense(client, g, "10.00", "Philipp", ["Philipp", "Leonie", "Kim"])
    assert e["category"] == "groceries"
    assert sorted(D(p["owed"]) for p in e["parts"]) == [D("3.33"), D("3.33"), D("3.34")]
    b = balances(client, g)
    assert sum(b.values()) == 0
    assert b["Philipp"] in (D("6.67"), D("6.66"))
    groups = client.get("/api/groups").json()
    assert groups[0]["total"] == "10.00"


def test_split_modes_and_multi_payer(client) -> None:
    g = make_group(client)
    m = ids(g)
    expense(client, g, "90", "Philipp", {"Philipp": 2, "Leonie": 1}, split_mode="shares")
    expense(client, g, "100", "Leonie", {"Philipp": 70, "Leonie": 30}, split_mode="percent")
    assert balances(client, g) == {"Philipp": D("-40.00"), "Leonie": D("40.00")}
    r = client.post(
        f"/api/groups/{g['id']}/entries",
        json={
            "title": "Hotel",
            "amount": "200",
            "payers": [{"member_id": m["Philipp"], "amount": "150"}, {"member_id": m["Leonie"], "amount": "50"}],
            "split": [{"member_id": m["Philipp"], "weight": "100"}, {"member_id": m["Leonie"], "weight": "100"}],
            "split_mode": "amounts",
        },
    )
    assert r.status_code == 200, r.text
    assert balances(client, g) == {"Philipp": D("10.00"), "Leonie": D("-10.00")}
    bad = client.post(
        f"/api/groups/{g['id']}/entries",
        json={"amount": "10", "payers": [{"member_id": m["Philipp"]}], "split": [{"member_id": m["Leonie"], "weight": "3"}], "split_mode": "amounts"},
    )
    assert bad.status_code == 400


def test_income_transfer_and_settle(client) -> None:
    g = make_group(client)
    m = ids(g)
    expense(client, g, "100", "Philipp", ["Philipp", "Leonie"])
    # Einnahme: Leonie bekommt 20 € Pfand zurück, gehört beiden.
    expense(client, g, "20", "Leonie", ["Philipp", "Leonie"], kind="income", title="Pfand")
    assert balances(client, g) == {"Philipp": D("60.00"), "Leonie": D("-60.00")}
    data = client.get(f"/api/groups/{g['id']}/balances").json()
    assert data["settlements"] == [{"from": m["Leonie"], "to": m["Philipp"], "amount": "60.00"}]
    r = client.post(f"/api/groups/{g['id']}/settle", json={"from_member": m["Leonie"], "to_member": m["Philipp"], "amount": "60.00"})
    assert r.json()["kind"] == "transfer"
    assert balances(client, g) == {"Philipp": D(0), "Leonie": D(0)}
    assert client.get(f"/api/groups/{g['id']}/balances").json()["settlements"] == []


def test_foreign_currency(client) -> None:
    g = make_group(client)
    r = client.put(f"/api/groups/{g['id']}/currencies", json={"code": "chf", "rate": "1.05"})
    assert r.json()["currencies"] == [{"code": "CHF", "rate": "1.05000000"}]
    e = expense(client, g, "100", "Philipp", ["Philipp", "Leonie"], currency="CHF")
    assert e["amount_group"] == "105.00"
    assert balances(client, g)["Philipp"] == D("52.50")
    e2 = expense(client, g, "10", "Philipp", ["Leonie"], currency="NOK", rate="0.09")
    assert e2["rate"] == "0.09"
    no_rate = client.post(
        f"/api/groups/{g['id']}/entries",
        json={"amount": "1", "currency": "USD", "payers": [{"member_id": ids(g)["Philipp"]}], "split": [{"member_id": ids(g)["Leonie"]}]},
    )
    assert no_rate.status_code == 400


def test_idempotent_client_id(client) -> None:
    g = make_group(client)
    eid = str(uuid.uuid4())
    a = expense(client, g, "5", "Philipp", ["Leonie"], id=eid)
    b = expense(client, g, "5", "Philipp", ["Leonie"], id=eid)
    assert a["id"] == b["id"] == eid
    assert client.get(f"/api/groups/{g['id']}/entries").json()["total"] == 1


def test_edit_trash_restore_history(client) -> None:
    g = make_group(client)
    m = ids(g)
    e = expense(client, g, "40", "Philipp", ["Philipp", "Leonie"])
    r = client.put(
        f"/api/entries/{e['id']}",
        json={"title": "Edeka", "amount": "50", "payers": [{"member_id": m["Philipp"]}], "split": [{"member_id": m["Leonie"]}]},
    )
    assert r.json()["title"] == "Edeka"
    assert balances(client, g)["Philipp"] == D("50.00")
    assert client.delete(f"/api/entries/{e['id']}").json() == {"ok": True}
    assert balances(client, g)["Philipp"] == D(0)
    trash = client.get(f"/api/groups/{g['id']}/entries?trash=true").json()
    assert trash["total"] == 1
    client.post(f"/api/entries/{e['id']}/restore")
    assert balances(client, g)["Philipp"] == D("50.00")
    hist = client.get(f"/api/entries/{e['id']}/history").json()
    assert [h["action"] for h in hist] == ["created", "updated", "deleted", "restored"]
    assert hist[0]["user"] == "Philipp"
    assert hist[0]["snapshot"]["title"] == "Rewe"
    act = client.get(f"/api/groups/{g['id']}/activity").json()
    assert act[0]["action"] == "restored"
    assert client.delete(f"/api/entries/{e['id']}?purge=true").status_code == 400
    client.delete(f"/api/entries/{e['id']}")
    assert client.delete(f"/api/entries/{e['id']}?purge=true").status_code == 200
    assert client.get(f"/api/entries/{e['id']}").status_code == 404


def test_search_filter_stats(client) -> None:
    g = make_group(client)
    m = ids(g)
    expense(client, g, "30", "Philipp", ["Philipp", "Leonie"], title="Rewe", date="2026-12-03")
    expense(client, g, "50", "Leonie", ["Philipp", "Leonie"], title="Pizza Abend", date="2026-12-10")
    expense(client, g, "70", "Leonie", ["Leonie"], title="Tanken", date="2026-11-20")
    base = f"/api/groups/{g['id']}"
    assert client.get(f"{base}/entries?q=pizza").json()["total"] == 1
    assert client.get(f"{base}/entries?category=restaurant,groceries").json()["total"] == 2
    assert client.get(f"{base}/entries?from=2026-12-01&to=2026-12-31").json()["total"] == 2
    assert client.get(f"{base}/entries?member={m['Philipp']}").json()["total"] == 2
    page = client.get(f"{base}/entries?limit=1&offset=1").json()
    assert page["total"] == 3 and page["entries"][0]["title"] == "Rewe"
    s = client.get(f"{base}/stats?from=2026-12-01").json()
    assert s["total"] == "80.00"
    assert {c["category"]: c["amount"] for c in s["by_category"]} == {"groceries": "30.00", "restaurant": "50.00"}
    mine = client.get(f"{base}/stats?member={m['Philipp']}").json()
    assert mine["total"] == "40.00"
    allm = client.get(f"{base}/stats").json()
    assert [x["month"] for x in allm["by_month"]] == ["2026-11", "2026-12"]


def test_access_and_invite(client, other_client) -> None:
    g = make_group(client)
    assert other_client.get(f"/api/groups/{g['id']}").status_code == 403
    info = other_client.get(f"/api/invites/{g['invite_code']}").json()
    assert info["group"]["name"] == "Alltag"
    leonie = next(m for m in info["members"] if m["name"] == "Leonie")
    assert not leonie["taken"]
    r = other_client.post(f"/api/invites/{g['invite_code']}/join", json={"member_id": leonie["id"]})
    assert r.status_code == 200
    assert r.json()["me"] == leonie["id"]
    assert other_client.get(f"/api/groups/{g['id']}").status_code == 200
    # Einladung zurücksetzen: alter Code ungültig
    new = client.post(f"/api/groups/{g['id']}/invite/reset").json()["invite_code"]
    assert new != g["invite_code"]
    assert client.get(f"/api/invites/{g['invite_code']}").status_code == 404


def test_members(client) -> None:
    g = make_group(client)
    r = client.post(f"/api/groups/{g['id']}/members", json={"name": "Kim"})
    kim = r.json()
    assert client.patch(f"/api/groups/{g['id']}/members/{kim['id']}", json={"name": "Kimi"}).json()["name"] == "Kimi"
    expense(client, client.get(f"/api/groups/{g['id']}").json(), "9", "Philipp", ["Kimi"])
    assert client.delete(f"/api/groups/{g['id']}/members/{kim['id']}").status_code == 400
    assert client.patch(f"/api/groups/{g['id']}/members/{kim['id']}", json={"archived": True}).json()["archived"] is True


def test_export(client) -> None:
    g = make_group(client)
    expense(client, g, "12.50", "Philipp", ["Philipp", "Leonie"], title="Café „Glück“ ☕️")
    csv = client.get(f"/api/groups/{g['id']}/export.csv")
    assert csv.status_code == 200
    text = csv.content.decode("utf-8-sig")
    assert "Café „Glück“ ☕️" in text and "12,50" in text
    pdf = client.get(f"/api/groups/{g['id']}/export.pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


def test_receipts(client, other_client) -> None:
    g = make_group(client)
    e = expense(client, g, "5", "Philipp", ["Leonie"])
    r = client.post(f"/api/entries/{e['id']}/receipts", files={"file": ("bon.jpg", b"\xff\xd8\xff fake", "image/jpeg")})
    assert r.status_code == 200, r.text
    rid = r.json()["receipts"][0]["id"]
    got = client.get(f"/api/receipts/{rid}")
    assert got.content == b"\xff\xd8\xff fake" and got.headers["content-type"] == "image/jpeg"
    assert other_client.get(f"/api/receipts/{rid}").status_code == 403
    assert client.post(f"/api/entries/{e['id']}/receipts", files={"file": ("x.exe", b"MZ", "application/x-msdownload")}).status_code == 400
    client.delete(f"/api/receipts/{rid}")
    assert client.get(f"/api/entries/{e['id']}").json()["receipts"] == []


def test_recurring(client, db) -> None:
    from spliddy_api.recurring import advance, run_due

    assert advance(date(2026, 1, 31), "monthly", 1, 1) == date(2026, 2, 28)
    g = make_group(client)
    m = ids(g)
    start = date.today() - timedelta(days=65)
    r = client.post(
        f"/api/groups/{g['id']}/recurring",
        json={
            "template": {"title": "Miete", "amount": "1000", "payers": [{"member_id": m["Philipp"]}], "split": [{"member_id": m["Philipp"]}, {"member_id": m["Leonie"]}]},
            "frequency": "monthly",
            "start_date": start.isoformat(),
        },
    )
    assert r.status_code == 200, r.text
    entries = client.get(f"/api/groups/{g['id']}/entries").json()
    assert entries["total"] == 3
    assert all(e["recurring_id"] == r.json()["id"] for e in entries["entries"])
    assert entries["entries"][0]["category"] == "housing"
    assert run_due(db) == 0  # idempotent
    assert date.fromisoformat(r.json()["next_date"]) > date.today()


def test_tokens_and_bearer(client, app) -> None:
    from fastapi.testclient import TestClient

    t = client.post("/api/auth/tokens", json={"name": "Claude"}).json()
    assert t["token"].startswith("spl_")
    c = TestClient(app)
    assert c.get("/api/groups", headers={"Authorization": f"Bearer {t['token']}"}).status_code == 200
    client.delete(f"/api/auth/tokens/{t['id']}")
    assert c.get("/api/groups", headers={"Authorization": f"Bearer {t['token']}"}).status_code == 401


def test_webauthn_options(app) -> None:
    from fastapi.testclient import TestClient

    c = TestClient(app, base_url="https://spliddy.example.com")
    r = c.post("/api/auth/register/options", json={"name": "Philipp"}, headers={"Origin": "https://spliddy.example.com"})
    assert r.status_code == 200, r.text
    opts = r.json()["options"]
    assert opts["rp"]["id"] == "spliddy.example.com"
    assert opts["authenticatorSelection"]["residentKey"] == "required"
    bad = c.post("/api/auth/register/options", json={"name": "X"}, headers={"Origin": "https://evil.example.org"})
    assert bad.status_code == 400
    login = c.post("/api/auth/login/options", headers={"Origin": "https://spliddy.example.com"})
    assert login.json()["options"]["rpId"] == "spliddy.example.com"


def test_registration_needs_invite_after_setup(client, app, monkeypatch) -> None:
    monkeypatch.setenv("OPEN_SIGNUP", "0")
    from fastapi.testclient import TestClient

    c = TestClient(app, base_url="https://s.example.com")
    r = c.post("/api/auth/register/options", json={"name": "Fremd"}, headers={"Origin": "https://s.example.com"})
    assert r.status_code == 403
    g = make_group(client)
    r = c.post("/api/auth/register/options", json={"name": "Leonie", "invite": g["invite_code"]}, headers={"Origin": "https://s.example.com"})
    assert r.status_code == 200


def test_claim_member(client, other_client) -> None:
    g = make_group(client, members=("Leonie", "Kim"))
    m = ids(g)
    r = client.post(f"/api/groups/{g['id']}/members/{m['Kim']}/claim")
    assert r.json()["me"] == m["Kim"]
    members = {x["name"]: x["user_id"] for x in r.json()["members"]}
    assert members["Philipp"] is None and members["Kim"] is not None
    other_client.post(f"/api/invites/{g['invite_code']}/join", json={"member_id": m["Leonie"]})
    assert client.post(f"/api/groups/{g['id']}/members/{m['Leonie']}/claim").status_code == 400


def test_my_period(client) -> None:
    g = make_group(client)
    assert g["period"] == "month"
    r = client.patch(f"/api/groups/{g['id']}/me", json={"period": "all"})
    assert r.json()["period"] == "all"
    assert client.get(f"/api/groups/{g['id']}").json()["period"] == "all"
    assert client.patch(f"/api/groups/{g['id']}/me", json={"period": "decade"}).status_code == 422


def test_avatar(client, other_client, app) -> None:
    g = make_group(client)
    r = client.put("/api/auth/me/avatar", files={"file": ("me.jpg", b"\xff\xd8jpeg", "image/jpeg")})
    assert r.status_code == 200, r.text
    url = r.json()["avatar"]
    assert url and client.get(url).content == b"\xff\xd8jpeg"
    assert client.get("/api/auth/status").json()["user"]["avatar"] == url
    me = next(m for m in client.get(f"/api/groups/{g['id']}").json()["members"] if m["name"] == "Philipp")
    assert me["avatar"] == url
    assert other_client.get(url).status_code == 404  # keine gemeinsame Gruppe
    other_client.post(f"/api/invites/{g['invite_code']}/join", json={})
    assert other_client.get(url).status_code == 200
    assert client.put("/api/auth/me/avatar", files={"file": ("x.gif", b"GIF", "image/gif")}).status_code == 400
    assert client.delete("/api/auth/me/avatar").json()["avatar"] is None


def test_cli_login_link(client, other_client, capsys):
    from spliddy_api import cli

    assert cli.main(["login-link", "nobody"]) == 1
    assert cli.main(["login-link"]) == 1  # zwei Nutzer, mehrdeutig
    assert cli.main(["login-link", "phil", "--base-url", "https://x.test/"]) == 0
    out = capsys.readouterr().out
    link = out.strip().splitlines()[-1]
    assert link.startswith("https://x.test/login/")
    token = link.rsplit("/", 1)[1]
    r = client.get(f"/api/auth/login-link/{token}")
    assert r.status_code == 200 and r.json()["name"] == "Philipp"
    assert cli.main(["users"]) == 0


def test_guest_flow(app, db, monkeypatch):
    from datetime import timedelta

    from spliddy_api import auth
    from spliddy_api.models import AuthSession, Group, User

    with TestClient(app) as c:
        assert c.get("/api/auth/status").json()["open_signup"] is True
        r = c.post("/api/auth/guest", json={})
        assert r.status_code == 200 and r.json()["user"]["guest"] is True
        g = c.post("/api/groups", json={"name": "Meine Ausgaben"}).json()
        me = g["members"][0]["id"]
        e = c.post(f"/api/groups/{g['id']}/entries", json={"title": "Pizza", "amount": "20", "payers": [{"member_id": me}], "split": [{"member_id": me}]})
        assert e.status_code == 200
        # Umbenennen zieht die Person „Ich“ in der Gruppe mit
        c.patch("/api/auth/me", json={"name": "Philipp"})
        assert c.get(f"/api/groups/{g['id']}").json()["members"][0]["name"] == "Philipp"
        g2 = c.post("/api/groups", json={"name": "Ich & Leonie"}).json()
        c.patch("/api/auth/me", json={"name": "Ich"})
        c.patch("/api/auth/me", json={"name": "Phil"})
        assert c.get(f"/api/groups/{g2['id']}").json()["name"] == "Phil & Leonie"
        c.patch("/api/auth/me", json={"name": "Philipp"})
        # Nochmal /guest mit Sitzung: gleiches Konto
        assert c.post("/api/auth/guest", json={}).json()["user"]["name"] == "Philipp"

    # Ohne OPEN_SIGNUP nur mit Einladung
    monkeypatch.setenv("OPEN_SIGNUP", "0")
    with TestClient(app) as c2:
        assert c2.post("/api/auth/guest", json={}).status_code == 403
        assert c2.post("/api/auth/guest", json={"name": "Leonie", "invite": g["invite_code"]}).status_code == 200
        joined = c2.post(f"/api/invites/{g['invite_code']}/join", json={})
        assert joined.status_code == 200

    # Gast mit bestehendem Konto zusammenführen
    guest = db.scalar(select(User).where(User.name == "Philipp"))
    target, _ = make_user(db, "Philipp echt")
    auth.merge_guest(db, guest, target)
    assert db.get(User, guest.id) is None
    assert any(m.user_id == target.id for m in db.get(Group, uuid.UUID(g["id"])).members)

    # Aufräumen: alter Gast ohne Aktivität, Gruppe nur für ihn
    with TestClient(app) as c3:
        monkeypatch.setenv("OPEN_SIGNUP", "1")
        c3.post("/api/auth/guest", json={"name": "Alt"})
        old_g = c3.post("/api/groups", json={"name": "Weg"}).json()
    old = db.scalar(select(User).where(User.name == "Alt"))
    past = auth.now() - timedelta(days=200)
    old.created_at = past
    for s in db.scalars(select(AuthSession).where(AuthSession.user_id == old.id)):
        s.last_seen_at = past
    db.commit()
    assert auth.cleanup_guests(db) == 1
    assert db.get(Group, uuid.UUID(old_g["id"])) is None
    assert db.get(Group, uuid.UUID(g["id"])) is not None


def test_guest_rate_limit(app, monkeypatch):
    from spliddy_api import auth

    monkeypatch.setattr(auth, "GUEST_LIMIT", 2)
    auth._guest_hits.clear()
    codes = []
    for _ in range(3):
        with TestClient(app) as c:
            codes.append(c.post("/api/auth/guest", json={}).status_code)
    auth._guest_hits.clear()
    assert codes == [200, 200, 429]


def test_member_login_link(client, other_client, db) -> None:
    from spliddy_api.models import Credential, User

    g = make_group(client, members=("Leonie", "Kim"))
    m = ids(g)
    other_client.post(f"/api/invites/{g['invite_code']}/join", json={"member_id": m["Leonie"]})
    url = f"/api/groups/{g['id']}/members/{{}}/login-link"
    assert client.post(url.format(m["Kim"])).status_code == 400  # ohne Konto
    assert client.post(url.format(m["Philipp"])).status_code == 400  # man selbst
    leonie = db.scalar(select(User).where(User.name == "Leonie"))
    # alter Passkey ohne bekannte Domain: Link erlaubt
    db.add(Credential(id=b"old", user_id=leonie.id, public_key=b"k", rp_id=None))
    db.commit()
    r = client.post(url.format(m["Leonie"]))
    assert r.status_code == 200
    assert client.get(f"/api/auth/login-link/{r.json()['token']}").json()["name"] == "Leonie"
    # sobald ein Passkey auf dieser Domain funktioniert: gesperrt
    db.add(Credential(id=b"new", user_id=leonie.id, public_key=b"k", rp_id="testserver"))
    db.commit()
    assert client.post(url.format(m["Leonie"])).status_code == 403
    # fremde Gruppe: kein Zugriff
    g2 = make_group(other_client, members=())
    assert client.post(f"/api/groups/{g2['id']}/members/{g2['members'][0]['id']}/login-link").status_code in (403, 404)


def test_merge_member(client, other_client, db) -> None:
    from datetime import timedelta

    from spliddy_api.auth import now
    from spliddy_api.models import AuthSession, User

    g = make_group(client, members=("Leonie",))
    m = ids(g)
    # Leonie tritt zweimal bei: einmal als „Leonie“, einmal als neue Person (zweites Konto)
    other_client.post(f"/api/invites/{g['invite_code']}/join", json={"member_id": m["Leonie"]})
    second, token = make_user(db, "Leonie")
    with TestClient(client.app) as c3:
        c3.cookies.set("spliddy_session", token)
        g3 = c3.post(f"/api/invites/{g['invite_code']}/join", json={}).json()
    dup = next(x["id"] for x in g3["members"] if x["name"] == "Leonie" and x["user_id"] == str(second.id))
    # altes Konto lange nicht aktiv
    old = db.scalar(select(User).join(AuthSession).where(User.name == "Leonie", User.id != second.id))
    for s in db.scalars(select(AuthSession).where(AuthSession.user_id == old.id)):
        s.last_seen_at = now() - timedelta(days=30)
    db.commit()

    e1 = client.post(f"/api/groups/{g['id']}/entries", json={"title": "A", "amount": "30", "payers": [{"member_id": m["Leonie"]}], "split": [{"member_id": m["Philipp"]}, {"member_id": m["Leonie"]}, {"member_id": dup}]}).json()
    client.post(f"/api/groups/{g['id']}/entries", json={"title": "B", "amount": "10", "payers": [{"member_id": dup}], "split": [{"member_id": m["Philipp"]}]})
    before = {b["member_id"]: D(b["balance"]) for b in client.get(f"/api/groups/{g['id']}/balances").json()["balances"]}

    r = client.post(f"/api/groups/{g['id']}/members/{dup}/merge", json={"into": m["Leonie"]})
    assert r.status_code == 200, r.text
    members = {x["id"]: x for x in r.json()["members"]}
    assert dup not in members
    # das zuletzt aktive (zweite) Konto bleibt verbunden
    assert members[m["Leonie"]]["user_id"] == str(second.id)
    after = {b["member_id"]: D(b["balance"]) for b in client.get(f"/api/groups/{g['id']}/balances").json()["balances"]}
    assert after[m["Leonie"]] == before[m["Leonie"]] + before[dup]
    assert after[m["Philipp"]] == before[m["Philipp"]]
    e = client.get(f"/api/entries/{e1['id']}").json()
    assert e["split_mode"] == "amounts" and len(e["parts"]) == 2
    # altes Konto hat keinen Zugriff mehr
    assert other_client.get(f"/api/groups/{g['id']}").status_code in (403, 404)


def test_known_people(client, other_client, app, db) -> None:
    assert client.get("/api/people").json() == []
    a = make_group(client, members=("Leonie", "Kim"))
    other_client.post(f"/api/invites/{a['invite_code']}/join", json={"member_id": ids(a)["Leonie"]})
    old = make_group(client, members=("Leonie",))  # etwa importiert, noch ohne Konto

    # Leonie nur einmal, mit Konto und zuerst; ich selbst nicht.
    people = client.get("/api/people").json()
    assert [(p["name"], p["user_id"] is not None) for p in people] == [("Leonie", True), ("Kim", False)]
    leonie = {"name": "Leonie", "user_id": people[0]["user_id"]}

    # Neue Gruppe: Leonie ist verbunden und sieht sie ohne Einladungslink.
    r = client.post("/api/groups", json={"name": "Friendsmas", "members": [leonie, leonie, {"name": "Kim"}]})
    assert r.status_code == 200, r.text
    assert [(m["name"], m["user_id"] is not None) for m in r.json()["members"]] == [("Philipp", True), ("Leonie", True), ("Kim", False)]
    assert other_client.get(f"/api/groups/{r.json()['id']}").json()["me"] == ids(r.json())["Leonie"]

    # Bestehende Gruppe: gleichnamige Person ohne Konto wird verbunden, nicht verdoppelt.
    r = client.post(f"/api/groups/{old['id']}/members", json=leonie)
    assert r.json()["id"] == ids(old)["Leonie"] and r.json()["user_id"] == leonie["user_id"]
    assert len(other_client.get(f"/api/groups/{old['id']}").json()["members"]) == 2
    assert client.post(f"/api/groups/{old['id']}/members", json=leonie).status_code == 400

    # Fremde Konten lassen sich nicht hinzufügen.
    stranger, token = make_user(db, "Fremd")
    bad = {"name": "Fremd", "user_id": str(stranger.id)}
    assert client.post("/api/groups", json={"name": "X", "members": [bad]}).status_code == 403
    assert client.post(f"/api/groups/{old['id']}/members", json=bad).status_code == 403
    with TestClient(app) as c:
        c.cookies.set("spliddy_session", token)
        assert c.get("/api/people").json() == []

    # Wer alle gemeinsamen Gruppen verlassen hat, kann nicht wieder verbunden werden.
    for g in other_client.get("/api/groups").json():
        other_client.post(f"/api/groups/{g['id']}/leave")
    assert all(p["user_id"] is None for p in client.get("/api/people").json())
    assert client.post("/api/groups", json={"name": "Y", "members": [leonie]}).status_code == 403
