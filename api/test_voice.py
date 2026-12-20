"""Exercise the same HTTP contract as the browser and worker, without paid calls."""

from uuid import uuid4

import pytest
from livekit import api

import evidence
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
                "citations": [
                    {"turn": "t1", "quote": "compound index to avoid a table scan"}
                ],
            }
            for s in skills
        ],
    )
    monkeypatch.setattr(
        reports,
        "verify_evidence",
        lambda items: [
            evidence.Check(
                skill=row["skill"],
                relevant=row["skill"] == "SQL",
                level=4 if row["skill"] == "SQL" else None,
                explanation="Index selection",
                basis="compound index",
                tradeoff="avoid a table scan",
                failure=None,
                test=None,
            )
            for row in items
        ],
    )
    assert client.post(BASE + "interviews", json=setup(duration=3)).is_success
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
    assert state["duration"] == 3
    with transaction() as db:
        assert db.execute(
            "SELECT deadline-started_at=interval '180 seconds' AS exact FROM attempts WHERE id=%s",
            (sid,),
        ).fetchone()["exact"]
    assert c.post(
        worker + "context", headers=headers, json={"question": "SQL"}
    ).json() == {"background": []}
    turn = {
        "id": "t1",
        "speaker": "candidate",
        "content": "I used a compound index to avoid a table scan",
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
    assert c.get(path + "report").json()["state"] == "finalizing"
    c.post(worker + "ack", headers=headers, json={"count": 1}).raise_for_status()
    result = c.get(path + "report").json()
    assert (
        result["state"] == "ready"
        and result["skills"][0]["citations"][0]["start"] == 10
    )
    assert result["skills"][1]["score"] is None
    assert result["skills"][0]["verification"] == "Index selection"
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


def test_private_media_replay_and_full_download(flow, monkeypatch):
    from io import BytesIO

    from botocore.response import StreamingBody

    client, p = flow
    sid, _, _ = begin(client, p | {"screen": True, "webcam": True, "audio": True})
    segment = uuid4()
    content = b"mp4" * 2_000_000

    class Store:
        def get_object(self, *, Bucket, Key, Range=None):
            assert Key == recordings.path(sid, segment)
            assert Bucket == "private"
            if Range:
                assert Range == "bytes=100-199"
                data = content[100:200]
            else:
                data = content
            obj = {
                "Body": StreamingBody(BytesIO(data), len(data)),
                "ContentLength": len(data),
            }
            if Range:
                obj["ContentRange"] = f"bytes 100-199/{len(content)}"
            return obj

    monkeypatch.setattr(recordings, "bucket", Store)
    monkeypatch.setenv("R2_BUCKET", "private")
    path = BASE + f"attempts/{sid}/"
    uri = path + "media/" + str(segment)
    assert client.post(path + "playback").status_code == 404
    with transaction() as db:
        db.execute(
            "UPDATE attempts SET started_at=now()-interval '3 minutes', ended_at=now(), state='finished' WHERE id=%s",
            (sid,),
        )
        db.execute(
            "UPDATE recordings SET expires_at=now()+interval '30 days' WHERE session_id=%s",
            (sid,),
        )
        db.execute(
            """INSERT INTO recording_segments(session_id,id,state,started_at,ended_at)
         VALUES (%s,%s,'complete',now()-interval '3 minutes',now())""",
            (sid, segment),
        )
    result = client.get(path + "report").json()
    assert result["recording"]["mode"] == "screen"
    assert result["segments"][0]["id"] == str(segment)
    assert isinstance(result["segments"][0]["start"], int)
    assert client.get(uri + "?download=true").status_code == 401
    assert client.post(path + "playback").is_success
    assert client.get(path + "media/" + str(uuid4())).status_code == 404
    ranged = client.get(uri, headers={"Range": "bytes=100-199"})
    assert ranged.status_code == 206 and ranged.content == content[100:200]
    assert ranged.headers["content-range"] == f"bytes 100-199/{len(content)}"
    for bad in ["bytes=2-1", "bytes=-", "bytes=1-4,6-9"]:
        assert client.get(uri, headers={"Range": bad}).status_code == 416
    file = client.get(uri + "?download=true")
    assert file.content == content and file.status_code == 200
    assert "attachment" in file.headers["content-disposition"]
    assert "no-store" in file.headers["cache-control"]
    with transaction() as db:
        db.execute("UPDATE recordings SET expires_at=now() WHERE session_id=%s", (sid,))
    assert client.get(uri).status_code == 404
    assert client.post(path + "playback").status_code == 404
    with transaction() as db:
        db.execute(
            "UPDATE recordings SET expires_at=now()+interval '30 days',delete_requested=now() WHERE session_id=%s",
            (sid,),
        )
    assert client.get(uri + "?download=true").status_code == 404


def test_incremental_transcript_and_worker_restore(flow):
    c, p = flow
    sid, worker, headers = begin(c, p)
    deadline = c.post(worker + "heartbeat", headers=headers).json()["deadline"]

    def poll(cursor):
        return c.post(
            PUBLIC + "events",
            json={
                "client": p["client"],
                "kind": "pulse",
                "id": str(uuid4()),
                "after": cursor,
            },
        ).json()

    assert poll("")["turns"] == []
    for i in range(20):
        turn = {
            "id": str(i),
            "speaker": "interviewer",
            "complete": True,
            "content": f"Question {i}?",
            "start": i,
            "end": i + 1,
            "topic": 1,
            "probes": 1,
        }
        assert c.post(worker + "turns", headers=headers, json=turn).json()["saved"]
    assert [t["id"] for t in poll("17")["turns"]] == ["18", "19"]
    assert poll("19")["turns"] == []
    assert len(poll("unknown")["turns"]) == 20
    assert len(c.get(PUBLIC + "current").json()["turns"]) == 20
    with transaction() as db:
        db.execute(
            "UPDATE attempts SET lease_until=now()-interval '1 second' WHERE id=%s",
            (sid,),
        )
    assert not poll("19")["agentReady"]
    new = c.post(
        worker + "claim",
        headers=headers,
        json={"room": rooms.room_name(sid), "identity": "replacement"},
    ).json()
    assert new["deadline"] == deadline
    assert (
        new["checkpoint"]["topic"] == 1
        and new["checkpoint"]["question"] == "Question 19?"
    )
    assert [t["id"] for t in new["turns"]] == [str(i) for i in range(4, 20)]
    assert c.post(worker + "turns", headers=headers, json=turn).status_code == 403
    headers["x-attempt-lease"] = new["lease"]
    assert c.post(worker + "heartbeat", headers=headers).json()["deadline"] == deadline
    assert not c.post(worker + "turns", headers=headers, json=turn).json()["saved"]
    assert poll("19")["turns"] == []


def test_telemetry_is_correlated_and_contains_no_candidate_text(flow, monkeypatch):
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import SimpleSpanProcessor
    from opentelemetry.sdk.trace.export.in_memory_span_exporter import (
        InMemorySpanExporter,
    )

    import observability

    provider = TracerProvider()
    exporter = InMemorySpanExporter()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    monkeypatch.setattr(observability, "tracer", provider.get_tracer("test"))
    client, payload = flow
    sid, worker, headers = begin(client, payload)
    with transaction() as db:
        parent = db.execute(
            "select snapshot->>'traceparent' AS parent from attempts where id=%s",
            (sid,),
        ).fetchone()["parent"]
    assert parent
    headers["traceparent"] = parent
    client.post(worker + "heartbeat", headers=headers).raise_for_status()
    client.post(
        PUBLIC + "events",
        json={
            "id": str(uuid4()),
            "kind": "playback",
            "client": payload["client"],
            "value": 1720,
        },
    ).raise_for_status()
    spans = exporter.get_finished_spans()
    start = next(span for span in spans if span.name.endswith("/start"))
    for name in [
        "browser.playback",
        "POST /internal/attempts/{session}/heartbeat",
        "voice.dispatch",
    ]:
        span = next(span for span in spans if span.name == name)
        assert span.context.trace_id == start.context.trace_id
    for span in spans:
        emitted = span.name + str(span.attributes) + str(span.events)
        assert all(
            s not in emitted
            for s in [
                sid,
                "Tester",
                "demo@example.com",
                "isolated-test",
                headers["x-attempt-lease"],
            ]
        )
    provider.shutdown()


def test_counter_events_not_in_latency(flow, monkeypatch):
    from unittest.mock import Mock

    import attempts

    client, p = flow
    sid, _, _ = begin(client, p)
    hist = Mock()
    counter = Mock()
    monkeypatch.setattr(attempts, "latency", hist)
    monkeypatch.setattr(attempts, "events", counter)
    with transaction() as db:
        for _ in range(2):
            attempts.event(db, sid, "evt1", "interrupted", 1)
            attempts.event(db, sid, "evt2", "playback", 1550)
    hist.record.assert_called_once_with(1550, {"stage": "playback"})
    counter.add.assert_called_once_with(1, {"event": "interrupted"})
    data = {m["kind"]: m for m in client.get(BASE + "voice-metrics").json()}
    assert data["interrupted"]["p50"] is None
    assert data["playback"]["p95"] == 1550


def test_failed_evaluation_emits_one_failure_without_transcript(flow, monkeypatch):
    from unittest.mock import Mock, call

    import observability

    client, payload = flow
    sid, worker, headers = begin(client, payload)
    client.post(worker + "heartbeat", headers=headers).raise_for_status()
    counter = Mock()
    monkeypatch.setattr(observability, "operations", counter)
    monkeypatch.setattr(reports, "assess", Mock(side_effect=ValueError("private")))
    client.post(PUBLIC + "end", json={"client": payload["client"]}).raise_for_status()
    client.post(worker + "ack", headers=headers, json={"count": 0}).raise_for_status()
    reports.evaluate(sid)
    assert counter.add.call_args_list == [
        call(1, {"outcome": "finalized"}),
        call(1, {"outcome": "evaluation_failed"}),
    ]
    with transaction() as db:
        assert (
            db.execute(
                "SELECT state FROM evaluation_jobs WHERE session_id=%s", (sid,)
            ).fetchone()["state"]
            == "failed"
        )


def test_dispatch_failure_and_expired_setup_are_distinct(flow, monkeypatch):
    from unittest.mock import Mock

    import attempts
    import observability

    client, payload = flow
    sid = client.post(PUBLIC + "start", json=payload).json()["id"]
    counter = Mock()
    monkeypatch.setattr(observability, "operations", counter)
    monkeypatch.setattr(rooms, "dispatch", Mock(side_effect=TimeoutError))
    with pytest.raises(attempts.HTTPException) as failure:
        attempts.dispatch(sid, False, None)
    assert failure.value.status_code == 503
    counter.add.assert_called_once_with(1, {"outcome": "dispatch_failed"})
    with transaction() as db:
        assert attempts.finish(db, sid, "timeout")
        assert not attempts.finish(db, sid, "timeout")
    counter.add.assert_called_with(1, {"outcome": "start_expired"})
    assert counter.add.call_count == 2
