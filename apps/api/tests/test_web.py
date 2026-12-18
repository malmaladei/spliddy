import importlib

from fastapi.testclient import TestClient


def test_web_serves_spa(tmp_path, monkeypatch) -> None:
    (tmp_path / "index.html").write_text("<html>spliddy</html>")
    (tmp_path / "sw.js").write_text("// sw")
    monkeypatch.setenv("WEB_DIR", str(tmp_path))
    import spliddy_api.main as main

    client = TestClient(importlib.reload(main).app)
    assert client.get("/health").json() == {"status": "ok"}
    assert "spliddy" in client.get("/g/alltag").text
    assert client.get("/sw.js").headers["cache-control"] == "no-cache"
    assert client.get("/fehlt.png").status_code == 404
    assert client.get("/api/nichts").status_code == 404
