"""Integration checks. Always point TEST_DATABASE_URL at an empty disposable database."""

import os
import re
from io import BytesIO
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

import database
import invitations
import materials
import processing
import security
from main import app

BASE = "/api/v1/"
TEST_DB = os.getenv("TEST_DATABASE_URL")


def pdf(line="Reduced database query latency"):
    writer = PdfWriter()
    page = writer.add_blank_page(width=600, height=800)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    content = DecodedStreamObject()
    content.set_data(f"BT /F1 12 Tf 20 720 Td ({line}) Tj ET".encode())
    page[NameObject("/Contents")] = content
    buf = BytesIO()
    writer.write(buf)
    return buf.getvalue()


class Files:
    def __init__(self):
        self.objects = {}

    def put_object(self, Key, Body, **kwargs):
        self.objects[Key] = Body

    def get_object(self, Key, **kwargs):
        return {"Body": BytesIO(self.objects[Key])}

    def delete_object(self, Key, **kwargs):
        self.objects.pop(Key, None)


@pytest.fixture
def workspace(monkeypatch):
    if not TEST_DB:
        pytest.skip("Set TEST_DATABASE_URL to a disposable pgvector database")
    assert TEST_DB != os.getenv("DATABASE_URL")
    monkeypatch.setenv("DATABASE_URL", TEST_DB)
    monkeypatch.setenv("WEB_ORIGIN", "http://testserver")
    monkeypatch.setenv("OTP_SECRET", uuid4().hex)
    with psycopg.connect(TEST_DB) as con:
        con.execute((database.ROOT / "schema.sql").read_text())
    owner = "test_" + uuid4().hex
    app.dependency_overrides[security.recruiter] = lambda: owner
    mail = []
    files = Files()
    monkeypatch.setattr(invitations, "send_email", lambda *args: mail.append(args))
    monkeypatch.setattr(processing, "storage", lambda: files)
    monkeypatch.setattr(materials, "storage", lambda: files)
    monkeypatch.setattr(
        processing, "embed", lambda texts: [str([0.1] * 1536) for _ in texts]
    )
    with TestClient(app) as client:
        yield client, owner, mail
    app.dependency_overrides.clear()
    with database.transaction() as db:
        db.execute("DELETE FROM interviews WHERE owner_id=%s", (owner,))
        db.execute("DELETE FROM uploads WHERE owner_id=%s", (owner,))
    database.pool().close()
    database.pool.cache_clear()


def setup(**options):
    return {
        "requestId": str(uuid4()),
        "interview": {
            "id": str(uuid4()),
            "role": "Backend Engineer",
            "mode": "general",
            "status": "Active",
            "duration": 30,
            "rubric": "SQL\nTesting",
            "template": "Explain an index.",
        }
        | options,
    }


def test_unauthenticated():
    with TestClient(app) as client:
        assert client.get(BASE + "workspace").status_code == 401
        assert client.get("/api/health").json() == {"status": "ok"}


def verify(client, mail, token, email):
    res = client.post(
        BASE + "public/request", json={"token": token, "email": email, "name": "Tester"}
    )
    assert res.status_code == 200, res.text
    code = re.search(r"\b\d{6}\b", mail[-1][2])[0]
    data = {"token": token, "challenge": res.json()["challenge"], "code": code}
    assert (
        client.post(
            BASE + "public/verify",
            json=data | {"code": "000000" if code != "000000" else "999999"},
        ).status_code
        == 400
    )
    assert client.post(BASE + "public/verify", json=data).status_code == 200
    assert client.post(BASE + "public/verify", json=data).status_code == 400
    assert client.post(BASE + "public/registration", json={"token": token}).json()[
        "registered"
    ]


def test_general(workspace):
    client, owner, mail = workspace
    body = setup()
    for _ in range(2):
        assert client.post(BASE + "interviews", json=body).status_code == 200
    roles = client.get(BASE + "workspace").json()["interviews"]
    assert len(roles) == 1 and roles[0]["template"] == "Explain an index."
    token = roles[0].pop("token")
    email = f"{uuid4().hex}@example.com"
    assert client.post(
        BASE + "send", json={"token": token, "email": email, "requestId": str(uuid4())}
    ).is_success
    assert f"/invite#{token}" in mail[0][2]
    verify(client, mail, token, email)
    assert (
        processing.session_context(client.cookies[invitations.COOKIE], "test")[
            "background"
        ]
        == []
    )
    with database.transaction() as db:
        db.execute(
            "UPDATE challenges SET created_at=now()-interval '2 minutes' WHERE token=%s",
            (token,),
        )
    verify(client, mail, token, email)
    assert len(client.get(BASE + "workspace").json()["candidates"]) == 1
    app.dependency_overrides[security.recruiter] = lambda: "other"
    assert client.get(BASE + "workspace").json()["interviews"] == []
    assert client.post(BASE + "interviews", json=setup(**roles[0])).status_code == 404
    app.dependency_overrides[security.recruiter] = lambda: owner
    assert client.post(
        BASE + "interviews", json=setup(**(roles[0] | {"status": "Paused"}))
    ).is_success
    assert (
        client.post(BASE + "public/resolve", json={"token": token}).status_code == 404
    )


def test_personalized(workspace):
    client, _owner, mail = workspace

    def upload(data):
        res = client.post(
            BASE + "uploads", files={"file": ("resume.pdf", data, "application/pdf")}
        )
        assert res.status_code == 200
        return {"upload": res.json()["id"]}

    people = [
        {
            "name": name,
            "email": f"{uuid4().hex}@example.com",
            "resume": upload(data),
            "authorized": True,
        }
        for name, data in [("Priya", pdf()), ("Rahul", pdf(""))]
    ]
    people[0]["profile"] = upload(pdf("Database specialist"))
    payload = setup(mode="personalized", people=people)
    assert client.post(BASE + "interviews", json=payload).is_success
    state = client.get(BASE + "workspace").json()
    role = state["interviews"][0]
    role.pop("token")
    a, b = sorted(state["candidates"], key=lambda p: p["name"])
    assert a["token"] and not b["token"] and b["status"] == "Needs attention"
    assert client.post(
        BASE + "candidates/" + b["id"] + "/retry",
        json={
            "kind": "resume",
            "replacement": upload(pdf("Different person")),
            "authorized": True,
        },
    ).is_success
    assert all(c["token"] for c in client.get(BASE + "workspace").json()["candidates"])
    verify(client, mail, a["token"], "different@example.com")
    assert mail[-1][0] == a["email"]
    session = client.cookies[invitations.COOKIE]
    ctx = processing.session_context(session, "database experience")
    rows = ctx["background"]
    assert all("Different person" not in p["content"] for p in rows)
    assert {r["kind"] for r in rows} == {"profile", "resume"}
    assert not processing.session_context("other", "database experience")
    assert client.post(
        BASE + "interviews", json=setup(**(role | {"status": "Archived"}))
    ).is_success
    assert (
        client.post(BASE + "public/resolve", json={"token": a["token"]}).status_code
        == 404
    )
    with database.transaction() as db:
        db.execute(
            "UPDATE interviews SET purge_at=now()-interval '1 minute' WHERE id=%s",
            (role["id"],),
        )
    assert not processing.session_context(session, "database experience")
    processing.cleanup()
    assert all(
        c["status"] == "Expired" and not c["materials"]
        for c in client.get(BASE + "workspace").json()["candidates"]
    )
    assert not materials.storage().objects


def test_invalid_sources(workspace):
    client, _, _ = workspace
    for doc in (
        {},
        {"url": "https://example.com/not-allowed"},
        {"url": "https://drive.google.com.evil.example/"},
    ):
        person = {
            "name": "Test",
            "email": "tester@example.com",
            "resume": doc,
            "authorized": True,
        }
        assert (
            client.post(
                BASE + "interviews", json=setup(mode="personalized", people=[person])
            ).status_code
            == 422
        )
    assert not client.get(BASE + "workspace").json()["interviews"]


def test_link_redirect_and_github(monkeypatch):
    from contextlib import contextmanager

    import httpx

    calls = []

    @contextmanager
    def stub(method, url, **kwargs):
        calls.append(url)
        yield httpx.Response(
            302, headers={"Location": "https://unrelated.example/test.pdf"}
        )

    monkeypatch.setattr(httpx, "stream", stub)
    with pytest.raises(materials.MaterialError):
        materials.download("https://drive.google.com/file/d/sample/view")
    assert calls == [
        "https://drive.usercontent.google.com/download?id=sample&export=download&confirm=t"
    ]

    def repos(url, **kwargs):
        assert url == "https://api.github.com/users/example/repos"
        return httpx.Response(
            200,
            request=httpx.Request("GET", url),
            json=[
                {
                    "name": "API",
                    "full_name": "example/API",
                    "description": "Batch processing",
                    "language": "Python",
                    "fork": False,
                },
                {"fork": True},
            ],
        )

    monkeypatch.setattr(httpx, "get", repos)
    assert materials.github_text("https://github.com/example") == [
        ("example/API", "API Python Batch processing")
    ]


def test_resend_contract(monkeypatch):
    import resend

    monkeypatch.setenv("RESEND_API_KEY", uuid4().hex)
    monkeypatch.setenv("RESEND_FROM", "sender@example.org")

    calls = []

    def capture(url, headers, json, **kwargs):
        assert url == "https://api.resend.com/emails"
        assert (
            json["to"] == ["recipient@example.org"]
            and json["from"] == "sender@example.org"
        )
        calls.append((headers["Idempotency-Key"], json))
        if len(calls) == 1:
            return b"{}", 503, {"content-type": "application/json"}
        return b'{"id":"test"}', 200, {"content-type": "application/json"}

    monkeypatch.setattr(resend.default_http_client, "request", capture)
    monkeypatch.setattr(invitations.time, "sleep", lambda _: None)
    invitations.send_email(
        "recipient@example.org",
        "test",
        "Invite",
        "request",
        "test-template",
        {"ROLE_TITLE": "Engineer"},
    )
    assert len(calls) == 2 and calls[0] == calls[1]
    key, data = calls[0]
    assert (
        key == "request"
        and "text" not in data
        and data["template"]["variables"] == {"ROLE_TITLE": "Engineer"}
    )


def test_clerk_validation(monkeypatch):
    import time
    from types import SimpleNamespace

    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = int(time.time())
    origin = "https://example.org"
    claims = {
        "iss": "https://example.auth",
        "sub": "test",
        "sid": "session",
        "azp": origin,
        "nbf": now - 1,
        "exp": now + 60,
    }
    monkeypatch.setenv("WEB_ORIGIN", origin)
    monkeypatch.setattr(
        security,
        "clerk",
        lambda: (
            claims["iss"],
            SimpleNamespace(
                get_signing_key_from_jwt=lambda token: SimpleNamespace(
                    key=key.public_key()
                )
            ),
        ),
    )

    def authenticate(values):
        token = jwt.encode(values, key, algorithm="RS256")
        return security.recruiter(
            SimpleNamespace(headers={"authorization": f"Bearer {token}"})
        )

    assert authenticate(claims) == "test"
    for change in [
        {"azp": "https://wrong.example.org"},
        {"exp": now - 5},
        {"sts": "pending"},
    ]:
        with pytest.raises(security.HTTPException):
            authenticate(claims | change)
