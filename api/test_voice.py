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


@pytest.mark.parametrize("choice", ["mateo", "zahra"])
def test_avatar_session(flow, choice):
    c, p = flow
    assert c.post(PUBLIC + "start", json=p | {"avatar": True}).status_code == 422
    p |= {"policy": "voice-v2", "interviewer": choice, "avatar": True}
    assert (
        c.post(PUBLIC + "start", json=p | {"interviewer": "custom"}).status_code == 422
    )
    _, worker, headers = begin(c, p)
    assert c.post(PUBLIC + "start", json=p | {"avatar": False}).status_code == 409
    current = c.get(PUBLIC + "current").json()
    assert current["candidateName"] == "Tester"
    assert current["interviewer"] == choice

    def pulse(output):
        res = c.post(worker + "heartbeat", headers=headers, json={"output": output})
        assert res.is_success, res.text
        return res.json()

    def signal(kind):
        res = c.post(
            PUBLIC + "events",
            json={"kind": kind, "client": p["client"], "id": str(uuid4())},
        )
        assert res.is_success, res.text
        return res.json()

    assert pulse("pending")["deadline"] is None
    live = pulse("avatar")
    assert live["state"] == "running" and live["speakerIdentity"].startswith("avatar-")
    assert signal("pause")["state"] == "paused"
    assert pulse("avatar")["state"] == "paused"
    signal("ready")
    assert pulse("avatar")["deadline"] == live["deadline"]
    signal("voice_only")
    assert pulse("avatar")["state"] != "running"
    voice = pulse("voice")
    assert voice["state"] == "running" and voice["speakerIdentity"] == "agent1"
    assert voice["deadline"] == live["deadline"]
    assert not voice["avatarAllowed"]


def test_wait_for_audio_subscription_before_speaking(flow):
    c, payload = flow
    _, path, headers = begin(c, payload | {"policy": "voice-v2", "avatar": True})

    def signal(kind, **extra):
        return c.post(
            PUBLIC + "events",
            json={
                "id": str(uuid4()),
                "client": payload["client"],
                "kind": kind,
                **extra,
            },
        )

    def pulse(output):
        return c.post(
            path + "heartbeat", headers=headers, json={"output": output}
        ).json()

    assert signal("ready", waitForAudio=True).is_success
    avatar = pulse("avatar")
    assert avatar["deadline"] is None
    assert avatar["waitingForAudio"]
    assert signal("listening", speaker="agent1").status_code == 409
    assert signal("listening", speaker=avatar["speakerIdentity"]).is_success
    live = pulse("avatar")
    assert live["state"] == "running"
    voice = pulse("voice")
    assert voice["state"] == "paused" and voice["waitingForAudio"]
    assert signal("listening", speaker="agent1").is_success
    resumed = pulse("voice")
    assert resumed["state"] == "running" and resumed["deadline"] == live["deadline"]
    signal("pause")
    assert signal("listening", speaker="agent1").status_code == 409
    assert pulse("voice")["state"] == "paused"


def test_verified_return_preserves_original_attempt_and_consent(flow):
    c, p = flow
    body = {"client": p["client"]}
    setup = c.post(PUBLIC + "recover", json=body)
    assert setup.status_code == 200 and setup.json()["attempt"] is None
    sid, worker, h = begin(c, p)
    deadline = c.post(worker + "heartbeat", headers=h, json={}).json()["deadline"]
    assert c.post(PUBLIC + "recover", json={"client": str(uuid4())}).status_code == 409
    recovered = c.post(PUBLIC + "recover", json=body).json()["attempt"]
    assert recovered["id"] == sid and recovered["deadline"] == deadline
    assert not recovered["avatarAllowed"] and recovered["interviewer"] == "zahra"


def test_voice_by_default_and_no_consent_upgrade(flow):
    c, p = flow
    _sid, worker, headers = begin(c, p | {"policy": "voice-v2"})
    assert c.get(PUBLIC + "current").json()["interviewer"] == "mateo"
    assert not c.post(
        worker + "heartbeat", headers=headers, json={"output": "avatar"}
    ).json()["avatarAllowed"]
    assert (
        c.post(worker + "heartbeat", headers=headers, json={"output": "voice"}).json()[
            "state"
        ]
        == "running"
    )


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


def test_control_is_not_an_answer_or_evidence(flow):
    c, p = flow
    _, worker, h = begin(c, p)
    c.post(worker + "heartbeat", headers=h).raise_for_status()
    turn = {
        "id": "language",
        "speaker": "candidate",
        "complete": True,
        "content": "Switch to Hindi",
        "start": 0,
        "end": 1,
        "topic": 0,
        "probes": 0,
        "control": True,
        "language": "hi-IN",
        "preference": "hi-IN",
    }
    c.post(worker + "turns", json=turn, headers=h).raise_for_status()
    saved = c.get(PUBLIC + "current").json()["turns"]
    assert saved[0]["control"]
    with pytest.raises(ValueError, match="Unsupported citation"):
        reports.validate(
            ["SQL"],
            saved,
            [
                {
                    "skill": "SQL",
                    "score": 5,
                    "rationale": "r",
                    "strength": "",
                    "gap": "",
                    "citations": [{"turn": "language", "quote": "Switch to Hindi"}],
                }
            ],
        )


def test_recorder_follows_current_output(monkeypatch):
    for name in ("ENDPOINT_URL", "BUCKET", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"):
        monkeypatch.setenv("R2_" + name, "test")
    a = {
        "id": uuid4(),
        "worker_identity": "worker",
        "recording": "screen",
        "checkpoint": {"output": "avatar", "avatarIdentity": "avatar-1"},
    }
    for mode, identity in [("avatar", "avatar-1"), ("voice", "worker")]:
        a["checkpoint"]["output"] = mode
        req = recordings.capture(a, uuid4())
        assert [r.participant_identity for r in req.media.audio.routes] == [
            rooms.identity(a["id"]),
            identity,
        ]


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
