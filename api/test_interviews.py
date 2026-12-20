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
LIVE_EMBED = processing.embed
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

    import github_projects

    def repos(request):
        assert request.url.path == "/users/example/repos"
        return httpx.Response(
            200,
            json=[
                {
                    "name": "API",
                    "owner": {"login": "example"},
                    "private": False,
                    "topics": ["excluded"],
                    "description": "Batch processing",
                    "language": "Python",
                    "fork": False,
                },
                {"fork": True},
            ],
        )

    parts, warning = github_projects.project_text(
        "https://github.com/example",
        detailed=False,
        transport=httpx.MockTransport(repos),
    )
    assert not warning
    assert parts == [("example/API", "API Python Batch processing")]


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


@pytest.mark.parametrize(
    "variables, value",
    [
        ({"LOGIN_CODE": "021456"}, "021456"),
        (
            {"INVITE_URL": "https://example.org/invite#abc"},
            "https://example.org/invite#abc",
        ),
    ],
)
def test_branded_email(monkeypatch, variables, value):
    import base64

    import resend

    monkeypatch.setenv("RESEND_API_KEY", uuid4().hex)
    monkeypatch.setenv("RESEND_FROM", "sender@example.org")
    sent = {}

    def capture(params, options):
        sent.update(params)
        return {"id": "test"}

    monkeypatch.setattr(resend.Emails, "send", capture)
    body = f"Test <img src=x>\n{value}"
    invitations.send_email(
        "recipient@example.org", "Chakra", body, "test", None, variables
    )
    assert sent["text"] == body
    assert "&lt;img src=x&gt;" in sent["html"]
    assert (
        f'href="{value}"' if "INVITE_URL" in variables else f">{value}</strong>"
    ) in sent["html"]
    (logo,) = sent["attachments"]
    assert f"cid:{logo['content_id']}" in sent["html"]
    assert base64.b64decode(logo["content"]).startswith(b"\x89PNG")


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


def test_versioned_memory_and_retrieval(workspace, monkeypatch):
    import github_projects

    client, owner, mail = workspace

    def source(text):
        data = client.post(
            BASE + "uploads", files={"file": ("r.pdf", pdf(text), "application/pdf")}
        ).json()
        return {"upload": data["id"]}

    def person(name):
        return {
            "name": name,
            "email": f"{name}@example.org",
            "resume": source(f"{name} builds infrastructure"),
            "linkedin": f"https://linkedin.com/in/{name}",
            "authorized": True,
        }

    alice = person("alice") | {
        "authorizationVersion": 2,
        "profile": source("Documented profile"),
        "github": "https://github.com/alice",
    }
    bob = person("bob") | {"github": "https://github.com/bob"}
    seen = {}

    def github(url, *, detailed, on_limit):
        seen[url] = detailed
        if not detailed:
            return [(url, "Bob private marker")], None
        return [
            ("alice/rank@123", "Vector search quality"),
            ("duplicate", "Vector search quality"),
        ], "Partial GitHub data"

    monkeypatch.setattr(github_projects, "project_text", github)

    def vectors(texts):
        return [
            str(([1, 0] if "vector" in text.lower() else [0, 1]) + [0] * 1534)
            for text in texts
        ]

    monkeypatch.setattr(processing, "embed", vectors)
    assert client.post(
        BASE + "interviews", json=setup(mode="personalized", people=[alice, bob])
    ).is_success
    state = client.get(BASE + "workspace").json()
    a, b = sorted(state["candidates"], key=lambda c: c["name"])
    assert a["token"] and b["token"]
    assert {m["kind"]: m["state"] for m in a["materials"]} == {
        "resume": "ready",
        "profile": "ready",
        "github": "ready",
    }
    assert {m["kind"] for m in b["materials"]} == {"resume", "github"}
    assert seen == {"https://github.com/alice": True, "https://github.com/bob": False}
    assert not processing.process_one()
    verify(client, mail, a["token"], a["email"])
    session = client.cookies[invitations.COOKIE]
    rows = processing.session_context(session, "Vector search")["background"]
    assert len(rows) == 3
    assert rows[0]["kind"] == "github" and rows[0]["similarity"] > 0.99
    assert rows[0]["provenance"] == "alice/rank@123"
    assert {r["kind"] for r in rows} == {"github", "profile", "resume"}
    assert "bob" not in str(rows).lower()
    app.dependency_overrides[security.recruiter] = lambda: "other"
    assert (
        client.post(
            BASE + "candidates/" + a["id"] + "/retry", json={"kind": "github"}
        ).status_code
        == 409
    )
    app.dependency_overrides[security.recruiter] = lambda: owner

    def offline(texts):
        raise TimeoutError()

    monkeypatch.setattr(processing, "embed", offline)
    limited = processing.session_context(session, "test")
    assert limited["background"] == [] and limited["retrieval"] == "unavailable"

    def revoke(texts):
        with database.transaction() as db:
            db.execute("DELETE FROM registrations WHERE candidate_id=%s", (a["id"],))
        return vectors(texts)

    monkeypatch.setattr(processing, "embed", revoke)
    assert processing.session_context(session, "Vector search") is None


def test_pause_during_embedding(workspace, monkeypatch):
    client, _, _ = workspace
    doc = client.post(
        BASE + "uploads", files={"file": ("r.pdf", pdf(), "application/pdf")}
    ).json()
    person = {
        "name": "Test",
        "email": "candidate@example.org",
        "resume": {"upload": doc["id"]},
        "authorized": True,
        "linkedin": "https://linkedin.com/in/example",
        "authorizationVersion": 2,
    }
    import interviews

    monkeypatch.setattr(interviews, "drain", lambda: None)
    payload = setup(mode="personalized", people=[person])
    assert client.post(BASE + "interviews", json=payload).is_success
    state = client.get(BASE + "workspace").json()
    role = state["interviews"][0]
    role.pop("token")
    assert len(state["candidates"][0]["materials"]) == 1
    original_embed = processing.embed

    def pause(texts):
        assert client.post(
            BASE + "interviews", json=setup(**(role | {"status": "Paused"}))
        ).is_success
        return original_embed(texts)

    monkeypatch.setattr(processing, "embed", pause)
    assert processing.process_one()
    candidate = client.get(BASE + "workspace").json()["candidates"][0]
    assert candidate["materials"][0]["state"] == "pending" and not candidate["token"]
    assert not processing.process_one()
    monkeypatch.setattr(processing, "embed", original_embed)
    assert client.post(
        BASE + "interviews", json=setup(**(role | {"revision": role["revision"] + 1}))
    ).is_success
    assert processing.process_one()
    assert client.get(BASE + "workspace").json()["candidates"][0]["token"]


def test_rate_limited_source_and_retry(workspace, monkeypatch):
    import github_projects
    from source_text import RateLimited

    client, _, _ = workspace
    doc = client.post(
        BASE + "uploads", files={"file": ("r.pdf", pdf(), "application/pdf")}
    ).json()
    person = {
        "name": "Test",
        "email": "test@example.org",
        "authorized": True,
        "authorizationVersion": 2,
        "resume": {"upload": doc["id"]},
        "github": "https://github.com/example",
    }

    def blocked(url, **kwargs):
        raise RateLimited(120)

    monkeypatch.setattr(github_projects, "project_text", blocked)
    assert client.post(
        BASE + "interviews", json=setup(mode="personalized", people=[person])
    ).is_success
    candidate = client.get(BASE + "workspace").json()["candidates"][0]
    assert candidate["token"] and not processing.process_one()
    with database.transaction() as db:
        assert db.execute(
            """SELECT 1 FROM sources WHERE candidate_id=%s AND kind='github'
             AND state='pending' AND available_at>now()+interval '100 seconds'""",
            (candidate["id"],),
        ).fetchone()
        db.execute(
            """UPDATE sources SET available_at=now(), attempts=2
               WHERE candidate_id=%s AND kind='github'""",
            (candidate["id"],),
        )
    assert processing.process_one()
    target = BASE + "candidates/" + candidate["id"] + "/retry"
    assert client.post(target, json={"kind": "github"}).status_code == 409
    with database.transaction() as db:
        db.execute(
            "UPDATE sources SET available_at=now() WHERE candidate_id=%s AND kind='github'",
            (candidate["id"],),
        )
    monkeypatch.setattr(
        github_projects,
        "project_text",
        lambda url, **kwargs: ([("project", "Search API")], None),
    )
    assert client.post(target, json={"kind": "github"}).is_success
    assert all(
        m["state"] == "ready"
        for m in client.get(BASE + "workspace").json()["candidates"][0]["materials"]
    )


@pytest.mark.skipif(
    os.getenv("TEST_OPENAI_EMBEDDINGS") != "1",
    reason="Opt in to live embeddings for synthetic material",
)
def test_live_memory(workspace, monkeypatch):
    """Only the OpenAI transport is live. No candidate mail or profile traffic."""
    import time

    import github_projects

    real_embed = LIVE_EMBED
    timings = []

    def timed_embed(texts):
        start = time.monotonic()
        vectors = real_embed(texts)
        timings.append(round(time.monotonic() - start, 3))
        return vectors

    # Install the live embedding function after the isolated workspace is configured.
    client, _, mail = workspace
    monkeypatch.setattr(processing, "embed", timed_embed)
    import base64

    import httpx

    def github_api(request):
        assert request.url.host == "api.github.com"
        if request.url.path == "/users/synthetic/repos":
            return httpx.Response(
                200,
                json=[
                    {
                        "name": "search",
                        "private": False,
                        "fork": False,
                        "owner": {"login": "synthetic"},
                        "license": {"spdx_id": "MIT"},
                        "description": "A library for text processing",
                        "language": "Python",
                    }
                ],
            )
        if request.url.path.endswith("/languages"):
            return httpx.Response(200, json={"Python": 4096})
        if request.url.path.endswith("/commits"):
            return httpx.Response(200, json=[])
        assert request.url.path == "/repos/synthetic/search/readme"
        content = b"Implemented hybrid search with reciprocal rank fusion and reranking of vector retrieval results."
        return httpx.Response(
            200,
            json={
                "path": "README.md",
                "sha": "d" * 40,
                "encoding": "base64",
                "content": base64.b64encode(content).decode(),
            },
        )

    reader = github_projects.project_text
    monkeypatch.setattr(
        github_projects,
        "project_text",
        lambda url, **kw: reader(url, transport=httpx.MockTransport(github_api), **kw),
    )

    def upload(line):
        return {
            "upload": client.post(
                BASE + "uploads",
                files={"file": ("doc.pdf", pdf(line), "application/pdf")},
            ).json()["id"]
        }

    alice = {
        "name": "Test One",
        "email": "test1@example.org",
        "authorized": True,
        "authorizationVersion": 2,
        "resume": upload("Developed hospital appointment scheduling software."),
        "profile": upload("Coached a volleyball team."),
        "linkedin": "https://www.linkedin.com/in/synthetic",
        "github": "https://github.com/synthetic",
    }
    bob = {
        "name": "Test Two",
        "email": "test2@example.org",
        "authorized": True,
        "resume": upload(
            "Other candidate special marker. Hybrid search with reciprocal rank fusion."
        ),
    }
    start = time.monotonic()
    assert client.post(
        BASE + "interviews", json=setup(mode="personalized", people=[alice, bob])
    ).is_success
    ready = time.monotonic()
    a, b = sorted(
        client.get(BASE + "workspace").json()["candidates"], key=lambda c: c["email"]
    )
    assert a["token"] and b["token"]
    assert len(a["materials"]) == 3 and all(
        m["state"] == "ready" for m in a["materials"]
    )
    verify(client, mail, a["token"], a["email"])
    session = client.cookies[invitations.COOKIE]
    retrieval_start = time.monotonic()
    rows = processing.session_context(
        session, "Which project used reciprocal rank fusion for hybrid search?"
    )["background"]
    elapsed = time.monotonic() - retrieval_start
    assert (
        len(rows) == 5
        and rows[0]["kind"] == "github"
        and "synthetic/search · README.md" in rows[0]["provenance"]
    )
    assert "special marker" not in str(rows)
    print(
        "Synthetic pipeline timing in seconds",
        round(ready - start, 3),
        round(elapsed, 3),
        "embedding requests",
        timings,
    )


def test_add_profile_pdf_when_url_unavailable(workspace, monkeypatch):
    client, owner, _ = workspace

    def upload(text):
        return {
            "upload": client.post(
                BASE + "uploads",
                files={"file": ("r.pdf", pdf(text), "application/pdf")},
            ).json()["id"]
        }

    person = {
        "name": "Test",
        "email": "test@example.org",
        "authorized": True,
        "authorizationVersion": 2,
        "resume": upload("Technical lead"),
        "linkedin": "https://linkedin.com/in/author",
    }
    assert client.post(
        BASE + "interviews", json=setup(mode="personalized", people=[person])
    ).is_success
    candidate = client.get(BASE + "workspace").json()["candidates"][0]
    target = BASE + "candidates/" + candidate["id"] + "/retry"
    payload = {
        "kind": "profile",
        "replacement": upload("Created data tools"),
        "authorized": True,
    }
    assert not client.post(target, json=payload | {"authorized": False}).is_success
    app.dependency_overrides[security.recruiter] = lambda: "stranger"
    assert client.post(target, json=payload).status_code == 409
    app.dependency_overrides[security.recruiter] = lambda: owner
    assert client.post(target, json=payload).is_success
    assert client.post(target, json=payload).status_code == 409
    updated = client.get(BASE + "workspace").json()["candidates"][0]
    assert updated["token"] == candidate["token"]
    assert {s["kind"]: s["state"] for s in updated["materials"]} == {
        "resume": "ready",
        "profile": "ready",
    }


def test_claim_skips_locked_interview(workspace, monkeypatch):
    import interviews

    client, _, _ = workspace
    doc = client.post(
        BASE + "uploads", files={"file": ("r.pdf", pdf(), "application/pdf")}
    ).json()
    monkeypatch.setattr(interviews, "drain", lambda: None)
    person = {
        "name": "Test",
        "email": "test@example.org",
        "authorized": True,
        "authorizationVersion": 2,
        "resume": {"upload": doc["id"]},
    }
    payload = setup(mode="personalized", people=[person])
    assert client.post(BASE + "interviews", json=payload).is_success
    with database.transaction() as db:
        db.execute(
            "SELECT id FROM interviews WHERE id=%s FOR UPDATE",
            (payload["interview"]["id"],),
        )
        assert processing.claim() is None
    job = processing.claim()
    assert job["authorization_version"] == 2
    assert not processing.claim()


def test_legacy_request_fingerprint(workspace):
    import hashlib

    import interviews

    client, owner, _ = workspace
    person = {
        "name": "Test",
        "email": "test@example.org",
        "authorized": True,
        "linkedin": "https://linkedin.com/in/test",
        "resume": {"url": "https://drive.google.com/file/d/sample/view"},
    }
    payload = setup(mode="personalized", people=[person])
    old = interviews.Setup.model_validate(payload["interview"]).model_dump_json(
        exclude={"people": {"__all__": {"authorizationVersion"}}}
    )
    old = old.replace("www.linkedin.com", "linkedin.com")
    # Recreate a pre-upgrade registration and its saved fingerprint.
    i = payload["interview"]
    with database.transaction() as db:
        db.execute(
            "INSERT INTO interviews(id,owner_id,mode,role,context,duration,rubric,template,status) VALUES(%s,%s,'personalized','AI','',30,'rubric','','Active')",
            (i["id"], owner),
        )
        db.execute(
            "INSERT INTO requests VALUES(%s,%s,%s,%s)",
            (
                owner,
                payload["requestId"],
                hashlib.sha256(old.encode()).hexdigest(),
                i["id"],
            ),
        )
    assert client.post(BASE + "interviews", json=payload).is_success
    person["authorizationVersion"] = 2
    assert client.post(BASE + "interviews", json=payload).status_code == 409


def test_pause_between_embedding_batches(workspace, monkeypatch):
    import httpx

    import interviews

    client, _, _ = workspace
    doc = client.post(
        BASE + "uploads", files={"file": ("r.pdf", pdf(), "application/pdf")}
    ).json()
    monkeypatch.setattr(interviews, "drain", lambda: None)
    payload = setup(
        mode="personalized",
        people=[
            {
                "name": "Test",
                "email": "test@example.org",
                "authorized": True,
                "resume": {"upload": doc["id"]},
            }
        ],
    )
    assert client.post(BASE + "interviews", json=payload).is_success
    monkeypatch.setattr(
        processing,
        "extract",
        lambda _, **kwargs: (
            [(str(i), f"Passage number {i}") for i in range(17)],
            None,
        ),
    )
    monkeypatch.setattr(processing, "embed", LIVE_EMBED)
    monkeypatch.setenv("OPENAI_API_KEY", "test-fixture")
    calls = []

    def pause(url, *, json, **kwargs):
        calls.append(len(json["input"]))
        if len(calls) == 1:
            role = client.get(BASE + "workspace").json()["interviews"][0]
            role.pop("token")
            role["status"] = "Paused"
            assert client.post(BASE + "interviews", json=setup(**role)).is_success
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "data": [
                    {"index": i, "embedding": [0.1] * 1536} for i in range(calls[-1])
                ]
            },
        )

    monkeypatch.setattr(processing.embedding_client(), "post", pause)
    assert processing.process_one()
    assert calls == [16]


def test_pdf_does_not_wait_for_github(workspace, monkeypatch):
    import github_projects
    import interviews

    client, _, _ = workspace
    monkeypatch.setattr(interviews, "drain", lambda: None)

    def upload(text):
        return {
            "upload": client.post(
                BASE + "uploads",
                files={"file": ("file.pdf", pdf(text), "application/pdf")},
            ).json()["id"]
        }

    person = {
        "name": "Sample",
        "email": "sample@example.org",
        "authorized": True,
        "authorizationVersion": 2,
        "resume": upload("Data engineer"),
        "profile": upload("LinkedIn pipeline project"),
        "linkedin": "https://linkedin.com/in/sample",
        "github": "https://github.com/example",
    }
    assert client.post(
        BASE + "interviews", json=setup(mode="personalized", people=[person])
    ).is_success
    with database.transaction() as db:
        db.execute(
            "UPDATE sources SET available_at=now()-interval '1 hour' WHERE kind='github'"
        )
    monkeypatch.setattr(
        github_projects,
        "project_text",
        lambda url, **kwargs: ([("project", "API")], None),
    )
    processing.pause_github(80)
    assert processing.process_one()
    assert processing.process_one()
    c = client.get(BASE + "workspace").json()["candidates"][0]
    assert c["token"]
    assert {m["kind"]: m["state"] for m in c["materials"]} == {
        "resume": "ready",
        "profile": "ready",
        "github": "waiting",
    }
    assert not processing.process_one()
    with database.transaction() as db:
        db.execute("UPDATE github_quota SET retry_at=now()")
    assert processing.process_one()


def test_shared_github_cooldown_does_not_block_documents(workspace, monkeypatch):
    import time

    import httpx

    import github_projects

    client, _, _ = workspace
    calls = []

    def respond(request):
        name = request.url.path.split("/")[2]
        calls.append(name)
        return httpx.Response(
            200,
            headers={
                "x-ratelimit-remaining": "0",
                "x-ratelimit-reset": str(int(time.time()) + 60),
            },
            json=[
                {
                    "name": "project",
                    "owner": {"login": name},
                    "private": False,
                    "fork": False,
                }
            ],
        )

    original = github_projects.project_text
    monkeypatch.setattr(
        github_projects,
        "project_text",
        lambda url, **kw: original(url, transport=httpx.MockTransport(respond), **kw),
    )

    def add(name):
        doc = client.post(
            BASE + "uploads", files={"file": ("r.pdf", pdf(), "application/pdf")}
        ).json()
        person = {
            "name": name,
            "email": f"{name}@example.org",
            "authorized": True,
            "authorizationVersion": 2,
            "resume": {"upload": doc["id"]},
            "github": f"https://github.com/{name}",
        }
        assert client.post(
            BASE + "interviews", json=setup(mode="personalized", people=[person])
        ).is_success

    try:
        add("one")
        add("two")
        assert calls == ["one"]
        people = client.get(BASE + "workspace").json()["candidates"]
        assert all(p["token"] for p in people)
        queued = next(p for p in people if p["name"] == "two")
        assert any(
            m["kind"] == "github" and m["state"] == "waiting"
            for m in queued["materials"]
        )
        with database.transaction() as db:
            db.execute("UPDATE github_quota SET retry_at=now()")
        assert processing.process_one()
        assert calls == ["one", "two"]
    finally:
        with database.transaction() as db:
            db.execute("UPDATE github_quota SET retry_at=now()")


def test_custom_duration(workspace):
    client, _, _ = workspace
    for invalid in [2, 61, 3.5, "3", True]:
        assert (
            client.post(BASE + "interviews", json=setup(duration=invalid)).status_code
            == 422
        )
    for minutes in [3, 7, 60]:
        assert client.post(BASE + "interviews", json=setup(duration=minutes)).is_success
    assert sorted(
        i["duration"] for i in client.get(BASE + "workspace").json()["interviews"]
    ) == [3, 7, 60]
