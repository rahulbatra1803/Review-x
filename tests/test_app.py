from fastapi.testclient import TestClient
from app import app, _analyze, CodeRequest

client = TestClient(app)


def test_health_without_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert client.get("/api/health").json()["status"] == "ok"


def test_python_review_is_local_without_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    response = client.post("/api/review", json={"language": "python", "code": "def f(x=[]):\n    try:\n        return x[0]\n    except:\n        return None"})
    assert response.status_code == 200
    data = response.json()
    assert data["ai_enabled"] is False
    assert data["complexity"] >= 2
    assert any("Mutable default" in item["title"] for item in data["findings"])


def test_invalid_python_is_reported_not_executed():
    data = _analyze(CodeRequest(language="python", code="def broken(:\n  pass"))
    assert data["findings"][0]["title"] == "Python syntax error"


def test_code_size_validation():
    response = client.post("/api/review", json={"language": "python", "code": "x" * 40001})
    assert response.status_code == 422


def test_optimizer_is_clear_when_ai_missing(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    response = client.post("/api/optimize", json={"language": "python", "code": "print('hello')"})
    assert response.status_code == 503


import pytest


@pytest.fixture(autouse=True)
def _tmp_db(tmp_path, monkeypatch):
    monkeypatch.setenv("REVIEWX_DB", str(tmp_path / "test.db"))


def _login(email):
    r = client.post("/api/login", json={"email": email})
    assert r.status_code == 200
    return {"Authorization": f"Bearer {r.json()['token']}"}, r.json()


def test_new_email_creates_account_and_relogin_keeps_it():
    _, first = _login("New.User@Example.com")
    assert first["created"] is True and first["email"] == "new.user@example.com"
    _, again = _login("new.user@example.com")
    assert again["created"] is False


def test_invalid_email_rejected():
    assert client.post("/api/login", json={"email": "not-an-email"}).status_code == 422


def test_history_is_saved_per_email(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    a, _ = _login("a@example.com")
    b, _ = _login("b@example.com")
    r = client.post("/api/review", headers=a, json={"language": "python", "code": "def hello():\n    return 1"})
    assert r.json()["saved"] is True
    assert [h["name"] for h in client.get("/api/history", headers=a).json()] == ["hello()"]
    assert client.get("/api/history", headers=b).json() == []
    # same email on a new session sees the same history
    a2, _ = _login("a@example.com")
    item = client.get("/api/history", headers=a2).json()[0]
    assert client.get(f"/api/history/{item['id']}", headers=a2).json()["code"].startswith("def hello")
    assert client.get(f"/api/history/{item['id']}", headers=b).status_code == 404
    client.delete(f"/api/history/{item['id']}", headers=a2)
    assert client.get("/api/history", headers=a2).json() == []


def test_history_requires_login_but_review_works_as_guest(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert client.get("/api/history").status_code == 401
    r = client.post("/api/review", json={"language": "python", "code": "x = 1"})
    assert r.status_code == 200 and r.json()["saved"] is False
