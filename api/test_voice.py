"""Exercise the same HTTP contract as the browser and worker, without paid calls."""

from uuid import uuid4

import pytest
from livekit import api

import processing
import recordings
import reports
import rooms
import security
from database import transaction
from main import app
from test_interviews import BASE, pdf, setup, verify, workspace  # noqa: F401

PUBLIC = BASE + "public/attempts/"


@pytest.fixture
def flow(workspace, monkeypatch):  # noqa: F811
    client, _owner, mail = workspace
    monkeypatch.setenv("CHAKRA_WORKER_SECRET", "isolated-test")
    monkeypatch.setenv("LIVEKIT_API_KEY", "test")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "x" * 48)
    monkeypatch.setenv("LIVEKIT_URL", "wss://test.invalid")
    monkeypatch.setattr(rooms, "dispatch", lambda *_: None)
    monkeypatch.setattr(rooms, "close", lambda *_: None)
    monkeypatch.setattr(
        reports,
        "assess",
        lambda skills, turns: [
            {
                "skill": s,
                "score": 4,
                "strength": "Explained tradeoffs",
                "gap": "",
                "rationale": "Specific example",
                "citations": [{"turn": "t1", "quote": "compound index"}],
            }
            for s in skills
        ],
    )
    assert client.post(BASE + "interviews", json=setup()).is_success
    token = client.get(BASE + "workspace").json()["interviews"][0]["token"]
    verify(client, mail, token, "demo@example.com")
    client.headers["origin"] = "http://testserver"
    return client, {
        "client": str(uuid4()),
        "policy": "voice-v1",
        "transcript": True,
        "rules": True,
        "audio": False,
        "webcam": False,
        "screen": False,
        "cameraReady": True,
        "fullscreenReady": True,
    }


def begin(client, payload):
    start = client.post(PUBLIC + "start", json=payload)
    assert start.is_success, start.text
    sid = start.json()["id"]
    assert client.post(PUBLIC + "start", json=payload).json()["id"] == sid
    credentials = client.post(
        PUBLIC + "join", json={"client": payload["client"]}
    ).json()
    assert api.TokenVerifier().verify(
        credentials["token"]
    ).video.room == rooms.room_name(sid)
    worker = f"/internal/attempts/{sid}/"
    headers = {"Authorization": "Bearer isolated-test"}
    claim = {"room": rooms.room_name(sid), "identity": "agent1"}
    assert client.post(worker + "claim", json=claim).status_code == 403
    response = client.post(worker + "claim", json=claim, headers=headers)
    assert response.is_success, response.text
    headers["x-attempt-lease"] = response.json()["lease"]
    assert client.post(worker + "claim", json=claim, headers=headers).status_code == 409
    assert client.post(
        PUBLIC + "events",
        json={"client": payload["client"], "kind": "ready", "id": str(uuid4())},
    ).is_success
    return sid, worker, headers


def test_consent_and_accommodations(flow):
    c, p = flow
    assert c.post(PUBLIC + "start", json=p | {"transcript": False}).status_code == 422
    assert c.post(PUBLIC + "start", json=p | {"screen": True}).status_code == 422
    assert c.post(PUBLIC + "start", json=p | {"cameraReady": False}).status_code == 422
    assert (
        c.post(
            PUBLIC + "start", json=p, headers={"origin": "https://wrong.invalid"}
        ).status_code
        == 403
    )
    candidate = c.get(BASE + "workspace").json()["candidates"][0]["id"]
    assert c.post(
        BASE + f"candidates/{candidate}/accommodations",
        json={"camera": True, "fullscreen": False},
    ).is_success
    assert c.post(PUBLIC + "start", json=p | {"cameraReady": False}).is_success
    assert c.post(PUBLIC + "join", json={"client": str(uuid4())}).status_code == 409


def test_personalized_worker_access(flow, workspace, monkeypatch):  # noqa: F811
    c, p = flow
    _, _, mail = workspace
    people = []
    for name in ("Alex", "Sam"):
        upload = c.post(
            BASE + "uploads",
            files={
                "file": ("cv.pdf", pdf(name + " indexed a catalog"), "application/pdf")
            },
        )
        people.append(
            {
                "name": name,
                "email": name.lower() + "@example.com",
                "authorized": True,
                "resume": {"upload": upload.json()["id"]},
            }
        )
    assert c.post(
        BASE + "interviews", json=setup(mode="personalized", people=people)
    ).is_success
    person = next(
        row
        for row in c.get(BASE + "workspace").json()["candidates"]
        if row["name"] == "Alex"
    )
    verify(c, mail, person["token"], person["email"])
    sid, worker, headers = begin(c, p)
    query = {"question": "catalog"}
    result = c.post(worker + "context", headers=headers, json=query)
    assert [row["content"] for row in result.json()["background"]] == [
        "Alex indexed a catalog"
    ]

    def revoke(texts):
        with transaction() as db:
            db.execute(
                "UPDATE attempts SET lease=gen_random_uuid() WHERE id=%s", (sid,)
            )
        return [str([0.1] * 1536) for _ in texts]

    monkeypatch.setattr(processing, "embed", revoke)
    assert c.post(worker + "context", headers=headers, json=query).status_code == 403


def test_fast_rejoin_requires_new_device_readiness(flow):
    c, p = flow
    _, worker, headers = begin(c, p)
    before = c.post(worker + "heartbeat", headers=headers).json()
    assert before["state"] == "running"
    assert c.post(PUBLIC + "join", json={"client": p["client"]}).is_success
    assert c.post(worker + "heartbeat", headers=headers).json()["state"] == "paused"
    assert c.post(
        PUBLIC + "events",
        json={"client": p["client"], "kind": "ready", "id": str(uuid4())},
    ).is_success
    after = c.post(worker + "heartbeat", headers=headers).json()
    assert after["state"] == "running" and before["deadline"] == after["deadline"]


def test_verified_voice_to_decision(flow):
    c, p = flow
    sid, worker, headers = begin(c, p)
    path = BASE + f"attempts/{sid}/"
    state = c.post(worker + "heartbeat", headers=headers).json()
    assert state["state"] == "running" and state["deadline"]
    assert c.post(
        worker + "context", headers=headers, json={"question": "SQL"}
    ).json() == {"background": []}
    turn = {
        "id": "t1",
        "speaker": "candidate",
        "content": "I used a compound index",
        "start": 10,
        "end": 20,
        "complete": True,
        "topic": 0,
        "probes": 1,
    }
    assert c.post(worker + "turns", headers=headers, json=turn).json() == {
        "saved": True
    }
    assert c.post(worker + "turns", headers=headers, json=turn).json() == {
        "saved": False
    }
    assert (
        c.post(
            worker + "turns", headers=headers, json=turn | {"content": "changed"}
        ).status_code
        == 409
    )
    assert c.get(PUBLIC + "current").json()["turns"][0]["content"] == turn["content"]
    assert (
        c.post(
            PUBLIC + "events",
            json={"client": p["client"], "kind": "hidden", "id": str(uuid4())},
        ).json()["state"]
        == "paused"
    )
    assert c.post(
        PUBLIC + "events",
        json={"client": p["client"], "kind": "ready", "id": str(uuid4())},
    ).is_success
    assert (
        c.post(worker + "heartbeat", headers=headers).json()["deadline"]
        == state["deadline"]
    )
    for _ in range(2):
        assert c.post(PUBLIC + "end", json={"client": p["client"]}).is_success
    result = c.get(path + "report").json()
    assert (
        result["state"] == "ready"
        and result["skills"][0]["citations"][0]["start"] == 10
    )
    assert not result["recording"] and len(result["turns"]) == 1
    assert (
        c.post(
            worker + "context", headers=headers, json={"question": "test"}
        ).status_code
        == 403
    )
    decision = {"choice": "Rejected", "requestId": str(uuid4()), "revision": 0}
    for _ in range(2):
        assert c.post(path + "decision", json=decision).json() == {"revision": 1}
    assert c.get(BASE + "workspace").json()["candidates"][0]["status"] == "Rejected"
    app.dependency_overrides[security.recruiter] = lambda: "other-owner"
    assert c.get(path + "report").status_code == 404
    assert c.post(path + "playback").status_code == 404
    assert c.delete(path + "recording").status_code == 404


def test_worker_replacement_pause_and_expiry(flow):
    c, p = flow
    sid, worker, headers = begin(c, p)
    deadline = c.post(worker + "heartbeat", headers=headers).json()["deadline"]
    with transaction() as db:
        db.execute(
            "UPDATE interviews SET status='Paused' WHERE id=(SELECT interview_id FROM candidates WHERE id=(SELECT candidate_id FROM attempts WHERE id=%s))",
            (sid,),
        )
        db.execute(
            "UPDATE attempts SET lease_until=now()-interval '1 second' WHERE id=%s",
            (sid,),
        )
    assert c.post(PUBLIC + "start", json=p).status_code == 409
    assert c.get(PUBLIC + "current").json()["deadline"] == deadline
    resp = c.post(
        worker + "claim",
        headers=headers,
        json={"room": rooms.room_name(sid), "identity": "agent2"},
    )
    assert resp.is_success
    assert c.post(worker + "heartbeat", headers=headers).status_code == 403
    headers["x-attempt-lease"] = resp.json()["lease"]
    assert c.post(
        worker + "context", headers=headers, json={"question": "SQL"}
    ).is_success
    with transaction() as db:
        db.execute(
            "UPDATE attempts SET deadline=now()-interval '1 second' WHERE id=%s", (sid,)
        )
    assert c.post(PUBLIC + "join", json={"client": p["client"]}).status_code == 409
    assert (
        c.post(
            PUBLIC + "events",
            json={"client": p["client"], "kind": "pulse", "id": str(uuid4())},
        ).json()["reason"]
        == "timeout"
    )


@pytest.mark.parametrize(
    ("speaker", "complete", "quote"),
    [
        ("interviewer", True, "test"),
        ("candidate", False, "test"),
        ("candidate", True, "fabricated"),
    ],
)
def test_evidence_rejection(speaker, complete, quote):
    row = {
        "id": "t1",
        "speaker": speaker,
        "complete": complete,
        "content": "test",
        "start": 0,
    }
    with pytest.raises(ValueError, match="Unsupported citation"):
        reports.validate(
            ["SQL"],
            [row],
            [
                {
                    "skill": "SQL",
                    "score": 4,
                    "strength": "ok",
                    "rationale": "ok",
                    "gap": "",
                    "citations": [{"turn": "t1", "quote": quote}],
                }
            ],
        )


def test_recording_lifecycle(flow, monkeypatch):
    c, p = flow
    monkeypatch.setattr(recordings, "reconcile", lambda *_: None)

    def fake_start(sid, segment):
        with transaction() as db:
            db.execute(
                "UPDATE recording_segments SET egress_id='fake' WHERE id=%s", (segment,)
            )

    monkeypatch.setattr(recordings, "start", fake_start)
    sid, worker, headers = begin(c, p | {"screen": True, "webcam": True, "audio": True})
    path = BASE + f"attempts/{sid}/"
    assert not c.post(worker + "heartbeat", headers=headers).json()["deadline"]
    info = api.EgressInfo(
        room_name=rooms.room_name(sid), egress_id="fake", status=api.EGRESS_ACTIVE
    )
    recordings.update(info)
    assert c.post(worker + "heartbeat", headers=headers).json()["deadline"]
    assert (
        c.post(
            PUBLIC + "events",
            json={"client": p["client"], "kind": "screen", "id": str(uuid4())},
        ).json()["state"]
        == "paused"
    )
    recordings.update(info)
    assert c.get(PUBLIC + "current").json()["capture"] == "stopping"
    info.status = api.EGRESS_COMPLETE
    recordings.update(info)
    assert c.post(PUBLIC + "end", json={"client": p["client"]}).is_success
    with transaction() as db:
        assert db.execute(
            "SELECT expires_at=ended_at+interval '30 days' AS correct FROM recordings r JOIN attempts a ON a.id=r.session_id WHERE a.id=%s",
            (sid,),
        ).fetchone()["correct"]
    deleted = []

    class Storage:
        def list_multipart_uploads(self, **kwargs):
            return {}

        def list_objects_v2(self, **kwargs):
            return {}

        def delete_object(self, Key, **kwargs):
            deleted.append(Key)

    monkeypatch.setattr(recordings, "bucket", Storage)
    monkeypatch.setenv("R2_BUCKET", "test")
    assert c.delete(path + "recording").is_success
    assert len(deleted) == 1
    assert c.get(path + "report").json()["recording"]["status"] == "deleted"
    assert c.post("/internal/livekit/webhook", content=b"{}").status_code == 401
