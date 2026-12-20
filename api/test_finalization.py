"""End/commit ordering against disposable PostgreSQL. No hosted providers."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import Mock
from uuid import uuid4

import pytest

import attempts
import reports
from database import transaction
from test_interviews import BASE, workspace  # noqa: F401
from test_voice import PUBLIC, begin, flow  # noqa: F401

ANSWER = {
    "id": "t1",
    "speaker": "candidate",
    "content": "I used a compound index to avoid a table scan on shard seven",
    "start": 17300,
    "end": 19600,
    "complete": True,
    "topic": 0,
    "probes": 1,
}


@pytest.fixture
def live(flow, monkeypatch):  # noqa: F811
    client, data = flow
    sid, path, headers = begin(client, data)
    client.post(path + "heartbeat", headers=headers).raise_for_status()
    with transaction() as db:
        db.execute(
            """UPDATE attempts SET started_at=now()-interval '20 seconds',
                    deadline=now()+interval '160 seconds' WHERE id=%s""",
            (sid,),
        )
    assess = Mock(wraps=reports.assess)
    monkeypatch.setattr(reports, "assess", assess)
    return client, {"client": data["client"]}, sid, path, headers, assess


def counts(sid):
    with transaction() as db:
        return tuple(
            db.execute(
                f"SELECT count(*) AS n FROM {table} WHERE session_id=%s", (sid,)
            ).fetchone()["n"]
            for table in ("turns", "evaluation_jobs", "reports")
        )


def test_manual_end_overtakes_last_save(live, monkeypatch):
    c, body, sid, path, h, assess = live
    for i, speaker in enumerate(
        ["interviewer", "candidate", "interviewer", "candidate"]
    ):
        turn = ANSWER | {
            "id": str(i),
            "speaker": speaker,
            "content": f"Earlier turn {i}",
            "start": 100 * i,
            "end": 100 * i + 90,
        }
        c.post(path + "turns", headers=h, json=turn).raise_for_status()
    arrived, release = Event(), Event()
    worker = attempts.worker

    def delayed(db, session, request, **kwargs):
        if request.url.path.endswith("/turns"):
            arrived.set()
            assert release.wait(10)
        return worker(db, session, request, **kwargs)

    monkeypatch.setattr(attempts, "worker", delayed)
    with ThreadPoolExecutor(1) as pool:
        last = pool.submit(c.post, path + "turns", headers=h, json=ANSWER)
        try:
            assert arrived.wait(10)
            ended = c.post(PUBLIC + "end", json=body)
            ended.raise_for_status()
            reports.evaluate(sid)
            early = (assess.call_count, counts(sid))
        finally:
            release.set()
        result = last.result(timeout=10)
    assert (early, result.status_code) == ((0, (4, 0, 0)), 200)
    assert ended.json()["state"] == "finalizing"
    assert counts(sid) == (5, 0, 0)
    c.post(path + "ack", headers=h, json={"count": 5}).raise_for_status()
    assert counts(sid) == (5, 1, 1)
    assess.assert_called_once()
    assert [t["id"] for t in assess.call_args.args[1]] == ["0", "1", "2", "3", "t1"]
    report = c.get(BASE + f"attempts/{sid}/report").json()
    assert report["state"] == "ready"
    assert report["turns"][-1]["content"] == ANSWER["content"]
    assert report["skills"][0]["citations"] == [
        {"turn": "t1", "start": 17300, "quote": "compound index to avoid a table scan"}
    ]
    assert report["skills"][1]["score"] is None


def test_session_reloads_while_saving_no_redispatch(live, monkeypatch):
    c, body, sid, path, h, assess = live
    dispatch = Mock()
    monkeypatch.setattr(attempts.rooms, "dispatch", dispatch)
    before = c.get(PUBLIC + "current").json()
    cutoff = c.post(PUBLIC + "end", json=body).json()["cutoff"]
    for result in [
        c.get(PUBLIC + "current").json(),
        c.post(PUBLIC + "recover", json=body).json()["attempt"],
        c.post(PUBLIC + "end", json=body).json(),
        c.post(path + "heartbeat", headers=h).json(),
    ]:
        assert result["state"] == "finalizing" and result["cutoff"] == cutoff
        assert result["deadline"] == before["deadline"] and result["id"] == sid
    assert c.post(PUBLIC + "join", json=body).status_code == 409
    assert (
        c.post(
            path + "claim",
            headers=h,
            json={"room": "chakra-" + sid, "identity": "other"},
        ).status_code
        == 403
    )
    assert (
        c.get(BASE + "workspace").json()["candidates"][0]["reportState"] == "finalizing"
    )
    assert c.get(BASE + f"attempts/{sid}/report").json()["state"] == "finalizing"
    dispatch.assert_not_called()
    assess.assert_not_called()


@pytest.mark.parametrize(
    "route", ["pulse", "heartbeat", "finish", "maintenance", "turn"]
)
def test_deadline_with_delayed_delivery(live, route, monkeypatch):
    from datetime import timedelta

    c, body, sid, path, h, assess = live
    with transaction() as db:
        row = db.execute(
            """UPDATE attempts SET started_at=now()-interval '179 seconds',
            deadline=now()+interval '1 second' WHERE id=%s RETURNING deadline,started_at""",
            (sid,),
        ).fetchone()
    deadline = row["deadline"]
    assert deadline - row["started_at"] == timedelta(minutes=3)
    # Control both the application clock and the SQL maintenance predicate.
    if route == "maintenance":
        with transaction() as db:
            deadline = db.execute(
                """UPDATE attempts SET started_at=started_at-interval '2 seconds',
            deadline=deadline-interval '2 seconds' WHERE id=%s RETURNING deadline""",
                (sid,),
            ).fetchone()["deadline"]
    monkeypatch.setattr(attempts, "now", lambda: deadline + timedelta(seconds=1))
    if route == "pulse":
        c.post(
            PUBLIC + "events", json=body | {"kind": "pulse", "id": str(uuid4())}
        ).raise_for_status()
    elif route == "maintenance":
        attempts.maintain()
    elif route != "turn":
        c.post(path + route, headers=h).raise_for_status()
    final = ANSWER | {"start": 175000, "end": 179999}
    c.post(path + "turns", headers=h, json=final).raise_for_status()
    assert (
        c.post(
            path + "turns", headers=h, json=final | {"id": "after", "end": 180001}
        ).status_code
        == 422
    )
    result = c.get(PUBLIC + "current").json()
    assert result["cutoff"] == result["deadline"] and result["state"] == "finalizing"
    assert result["reason"] == "timeout"
    assert counts(sid) == (1, 0, 0)
    c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    assert counts(sid) == (1, 1, 1)
    assert assess.call_args.args[1][0]["end"] == 179999


def test_finish_race_and_duplicate_ack(live):
    from threading import Barrier

    c, body, sid, path, h, assess = live
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    with transaction() as db:
        db.execute(
            """UPDATE attempts SET started_at=now()-interval '181 seconds',
                     deadline=now()-interval '1 second' WHERE id=%s""",
            (sid,),
        )
    ops = [
        lambda: c.post(PUBLIC + "end", json=body),
        lambda: c.post(path + "finish", headers=h),
        lambda: c.post(path + "heartbeat", headers=h),
        lambda: c.post(
            PUBLIC + "events", json=body | {"kind": "pulse", "id": str(uuid4())}
        ),
        attempts.maintain,
    ]

    def race(fn):
        gate.wait(timeout=5)
        result = fn()
        if result is not None:
            result.raise_for_status()
            return result.json()

    with ThreadPoolExecutor(len(ops)) as pool:
        gate = Barrier(len(ops))
        results = list(pool.map(race, ops))
        assert len({r["cutoff"] for r in results if r}) == 1
        assert counts(sid) == (1, 0, 0)
        gate = Barrier(len(ops))
        list(
            pool.map(
                race,
                [lambda: c.post(path + "ack", headers=h, json={"count": 1})] * len(ops),
            )
        )
    assert counts(sid) == (1, 1, 1)
    assess.assert_called_once()


def test_lost_commit_response_duplicate_conflict_and_lease_guard(live):
    c, body, sid, path, h, assess = live
    assert c.post(path + "ack", headers=h, json={"count": 0}).status_code == 409
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    c.post(PUBLIC + "end", json=body).raise_for_status()
    assert c.post(path + "turns", headers=h, json=ANSWER).json() == {"saved": False}
    assert (
        c.post(path + "turns", headers=h, json=ANSWER | {"complete": False}).status_code
        == 409
    )
    assert c.post(path + "ack", headers=h, json={"count": 2}).status_code == 409
    for bad in [
        h | {"Authorization": "wrong"},
        h | {"x-attempt-lease": str(uuid4())},
        {},
    ]:
        assert c.post(path + "ack", headers=bad, json={"count": 1}).status_code == 403
        assert c.post(path + "turns", headers=bad, json=ANSWER).status_code == 403
    assert (
        c.post(
            path.replace(sid, str(uuid4())) + "turns", headers=h, json=ANSWER
        ).status_code
        == 403
    )
    for _ in range(2):
        c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    assert (
        c.post(path + "turns", headers=h, json=ANSWER | {"id": "late"}).status_code
        == 403
    )
    assert counts(sid) == (1, 1, 1)
    assess.assert_called_once()


@pytest.mark.parametrize(
    "recovery", ["current", "maintenance", "report", "missing", "failed"]
)
def test_crash_or_failure_never_grades_partial_history(live, recovery, monkeypatch):
    c, body, sid, path, h, assess = live
    counter = Mock()
    monkeypatch.setattr(attempts.observability, "operations", counter)
    if recovery != "current":
        c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    if recovery == "missing":
        with transaction() as db:
            db.execute("UPDATE attempts SET lease_until=NULL WHERE id=%s", (sid,))
    c.post(PUBLIC + "end", json=body).raise_for_status()
    if recovery == "failed":
        for _ in range(2):
            c.post(
                path + "ack", headers=h, json={"count": 2, "failed": True}
            ).raise_for_status()
    elif recovery != "missing":
        with transaction() as db:
            db.execute(
                "UPDATE attempts SET lease_until=now()-interval '1 second' WHERE id=%s",
                (sid,),
            )
        if recovery == "maintenance":
            attempts.maintain()
        elif recovery == "current":
            assert c.get(PUBLIC + "current").json()["state"] == "finished"
    report = c.get(BASE + f"attempts/{sid}/report").json()
    assert report["state"] == "incomplete"
    reason = "persistence_failed" if recovery == "failed" else "persistence_timeout"
    assert report["reason"] == reason
    counter.add.assert_called_once_with(1, {"outcome": reason})
    assert c.post(path + "ack", headers=h, json={"count": 1}).status_code in (403, 409)
    assert c.post(path + "turns", headers=h, json=ANSWER).status_code == 403
    assert counts(sid) == (int(recovery != "current"), 0, 0)
    assert not c.post(BASE + f"attempts/{sid}/retry").json()["queued"]
    assess.assert_not_called()


@pytest.mark.parametrize("withdraw", [True, False])
def test_consent_beats_end_during_drain(live, withdraw):
    from test_interviews import setup

    c, body, sid, path, h, assess = live
    c.post(PUBLIC + "end", json=body).raise_for_status()
    if withdraw:
        c.post(PUBLIC + "end", json=body | {"withdraw": True}).raise_for_status()
        c.post(PUBLIC + "end", json=body).raise_for_status()
    else:
        role = c.get(BASE + "workspace").json()["interviews"][0]
        c.post(
            BASE + "interviews",
            json=setup(id=role["id"], revision=role["revision"], status="Archived"),
        ).raise_for_status()
    assert c.post(path + "turns", headers=h, json=ANSWER).status_code == 403
    assert c.post(path + "ack", headers=h, json={"count": 0}).status_code == 403
    report = c.get(BASE + f"attempts/{sid}/report").json()
    assert report["reason"] == ("withdrawn" if withdraw else "revoked")
    assert counts(sid) == (0, 0, 0)
    assess.assert_not_called()


def test_pause_cannot_lose_a_queued_answer_or_admit_new_input(live):
    c, body, sid, path, h, _assess = live
    c.post(
        PUBLIC + "events", json=body | {"kind": "pause", "id": str(uuid4())}
    ).raise_for_status()
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    assert (
        c.post(
            path + "turns", headers=h, json=ANSWER | {"id": "paused", "end": 22500}
        ).status_code
        == 409
    )
    c.post(PUBLIC + "end", json=body).raise_for_status()
    assert c.post(
        path + "turns",
        headers=h,
        json=ANSWER | {"id": "fake", "control": True, "end": 22500},
    ).status_code in (409, 422)
    c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    assert counts(sid) == (1, 1, 1)


def test_database_rollback_then_retry_preserves_checkpoint(live, monkeypatch):
    from psycopg.errors import DivisionByZero

    c, body, sid, path, h, assess = live
    c.post(PUBLIC + "end", json=body).raise_for_status()
    turn = ANSWER | {"metrics": {"stt": 77}}

    def abort(db, *args):
        db.execute("SELECT 1 / 0")

    with monkeypatch.context() as ctx:
        ctx.setattr(attempts, "event", abort)
        with pytest.raises(DivisionByZero):
            c.post(path + "turns", headers=h, json=turn)
    assert counts(sid) == (0, 0, 0)
    with transaction() as db:
        assert (
            "answered"
            not in db.execute(
                "SELECT checkpoint FROM attempts WHERE id=%s", (sid,)
            ).fetchone()["checkpoint"]
        )
    c.post(path + "turns", headers=h, json=turn).raise_for_status()
    c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    assert counts(sid) == (1, 1, 1)
    assess.assert_called_once()


@pytest.mark.parametrize("mode", ["audio", "screen"])
def test_recording_stops_before_ack_and_cannot_restart(flow, mode, monkeypatch):  # noqa: F811
    from livekit import api

    import recordings

    c, data = flow
    starts = []

    def start(sid, segment):
        with transaction() as db:
            db.execute(
                "UPDATE recording_segments SET state='active',egress_id='local' WHERE id=%s",
                (segment,),
            )
        starts.append(segment)

    stop = Mock()
    monkeypatch.setattr(recordings, "start", start)
    monkeypatch.setattr(recordings, "reconcile", stop)
    sid, path, h = begin(
        c,
        data | {"audio": True, "screen": mode == "screen", "webcam": mode == "screen"},
    )
    c.post(path + "heartbeat", headers=h).raise_for_status()
    live_state = c.post(path + "heartbeat", headers=h).json()
    assert live_state["state"] == "running"
    ended = c.post(PUBLIC + "end", json={"client": data["client"]}).json()
    heartbeat = c.post(path + "heartbeat", headers=h).json()
    for result in [ended, heartbeat]:
        assert result["capture"] == "stopping" and result["state"] == "finalizing"
    stop.assert_called_once()
    assert len(starts) == 1
    for status in (api.EGRESS_ACTIVE, api.EGRESS_COMPLETE):
        recordings.update(
            api.EgressInfo(room_name="chakra-" + sid, egress_id="local", status=status)
        )
    assert c.get(PUBLIC + "current").json()["capture"] == "complete"
    c.post(path + "ack", headers=h, json={"count": 0}).raise_for_status()
    report = c.get(BASE + f"attempts/{sid}/report").json()
    assert len(report["segments"]) == 1 and report["recording"]["mode"] == mode


def test_stale_lease_cannot_confirm_a_replacement(live):
    c, body, sid, path, h, _assess = live
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    with transaction() as db:
        db.execute(
            "UPDATE attempts SET lease_until=now()-interval '1 second' WHERE id=%s",
            (sid,),
        )
    new = c.post(
        path + "claim",
        headers=h,
        json={"room": "chakra-" + sid, "identity": "replacement"},
    ).json()
    assert new["turnCount"] == 1 and new["turns"][0]["id"] == "t1"
    active = h | {"x-attempt-lease": new["lease"]}
    c.post(path + "heartbeat", headers=active).raise_for_status()
    c.post(PUBLIC + "end", json=body).raise_for_status()
    assert c.post(path + "ack", headers=h, json={"count": 1}).status_code == 403
    assert (
        c.post(path + "turns", headers=h, json=ANSWER | {"id": "stale"}).status_code
        == 403
    )
    c.post(path + "ack", headers=active, json={"count": 1}).raise_for_status()
    assert counts(sid) == (1, 1, 1)


def test_ack_telemetry_is_private_and_once(live, monkeypatch):
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import SimpleSpanProcessor
    from opentelemetry.sdk.trace.export.in_memory_span_exporter import (
        InMemorySpanExporter,
    )

    import observability

    c, body, sid, path, h, _assess = live
    provider = TracerProvider()
    sink = InMemorySpanExporter()
    provider.add_span_processor(SimpleSpanProcessor(sink))
    monkeypatch.setattr(observability, "tracer", provider.get_tracer("check"))
    counter = Mock()
    monkeypatch.setattr(observability, "operations", counter)
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    c.post(PUBLIC + "end", json=body).raise_for_status()
    for _ in range(2):
        c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    counter.add.assert_called_once_with(1, {"outcome": "finalized"})
    spans = sink.get_finished_spans()
    final = [span for span in spans if span.name == "voice.finalize"]
    assert len(final) == 1 and final[0].attributes["finalization.duration_ms"] >= 0
    assert not final[0].attributes["finalization.failed"]
    exported = str([(s.name, dict(s.attributes), s.events) for s in spans])
    assert not any(
        v in exported
        for v in [sid, ANSWER["content"], "Tester", "demo@example.com", *h.values()]
    )
    provider.shutdown()


def test_cancel_and_finish_concurrently_never_queue_evaluation(live):
    from threading import Barrier

    c, body, sid, path, h, assess = live
    gate = Barrier(3)

    def post(url, headers, payload):
        gate.wait(timeout=5)
        return c.post(url, headers=headers, json=payload).status_code

    with ThreadPoolExecutor(3) as pool:
        withdraw = pool.submit(post, PUBLIC + "end", {}, body | {"withdraw": True})
        end = pool.submit(post, PUBLIC + "end", {}, body)
        finish = pool.submit(post, path + "finish", h, {})
        assert withdraw.result(10) == end.result(10) == 200
        assert finish.result(10) in (200, 403)
    assert c.get(PUBLIC + "current").json()["reason"] == "withdrawn"
    assert c.post(path + "ack", headers=h, json={"count": 0}).status_code == 403
    assert counts(sid) == (0, 0, 0)
    assess.assert_not_called()


def test_serverless_exit_after_ack_recovered_from_durable_job(live, monkeypatch):
    c, body, sid, path, h, assess = live
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    c.post(PUBLIC + "end", json=body).raise_for_status()
    with monkeypatch.context() as ctx:
        ctx.setattr(attempts, "finalize", Mock())
        c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    assert counts(sid) == (1, 1, 0)
    assert c.get(BASE + f"attempts/{sid}/report").json()["state"] == "pending"
    attempts.maintain()
    assert counts(sid) == (1, 1, 1)
    assess.assert_called_once()


def test_manual_cutoff_does_not_move_on_retry(live, monkeypatch):
    from datetime import datetime, timedelta

    c, body, sid, path, h, assess = live
    stop = c.post(PUBLIC + "end", json=body).json()
    cutoff = datetime.fromisoformat(stop["cutoff"])
    monkeypatch.setattr(attempts, "now", lambda: cutoff + timedelta(seconds=3))
    assert c.post(PUBLIC + "end", json=body).json()["cutoff"] == stop["cutoff"]
    assert (
        c.post(
            path + "turns", headers=h, json=ANSWER | {"id": "late", "end": 22500}
        ).status_code
        == 422
    )
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    assert (
        c.post(path + "turns", headers=h, json=ANSWER | {"control": True}).status_code
        == 409
    )
    c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    assert c.post(path + "finish", headers=h).is_success
    assert counts(sid) == (1, 1, 1)
    assess.assert_called_once()


def test_evaluator_only_sees_eligible_turns_after_final_ack(live, monkeypatch):
    import evidence

    c, _body, sid, path, h, _assess = live
    inputs = []

    def scores(schema, instructions, data):
        inputs.append(data)
        if schema is evidence.Assessment:
            return [
                {
                    "skill": "SQL",
                    "score": 4,
                    "rationale": "Plan analysis",
                    "strength": "Index",
                    "gap": "",
                    "citations": [{"turn": "t1", "quote": ANSWER["content"]}],
                },
                evidence.insufficient("Testing"),
            ]
        assert schema is evidence.Verification
        return [
            evidence.Check(
                skill="SQL",
                relevant=True,
                level=4,
                explanation="Checked",
                basis="compound index",
                tradeoff="avoid a table scan",
                failure=None,
                test=None,
            )
        ]

    monkeypatch.setattr(evidence, "request_scores", scores)
    monkeypatch.setattr(reports, "assess", evidence.assess)
    monkeypatch.setattr(reports, "verify_evidence", evidence.verify_evidence)
    for i, change in enumerate(
        [
            {"speaker": "interviewer", "complete": False},
            {"complete": False},
            {"content": "Switch to Hindi", "control": True},
            {"content": "Repeat the question", "control": True},
        ]
    ):
        c.post(
            path + "turns", headers=h, json=ANSWER | {"id": str(i)} | change
        ).raise_for_status()
    c.post(path + "finish", headers=h).raise_for_status()
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    assert not inputs
    c.post(path + "ack", headers=h, json={"count": 5}).raise_for_status()
    assert inputs[0]["turns"] == [
        {"id": "t1", "speaker": "candidate", "content": ANSWER["content"]}
    ]
    assert inputs[1]["criteria"][0]["evidence"] == [
        {"quote": ANSWER["content"], "answer": ANSWER["content"]}
    ]
    report = c.get(BASE + f"attempts/{sid}/report").json()
    assert [s["score"] for s in report["skills"]] == [4, None]
    assert report["skills"][0]["citations"][0]["start"] == 17300


def test_stalled_evaluation_requires_manual_retry(live, monkeypatch):
    c, body, sid, path, h, assess = live
    with monkeypatch.context() as ctx:
        ctx.setattr(attempts, "finalize", Mock())
        c.post(PUBLIC + "end", json=body).raise_for_status()
        c.post(path + "ack", headers=h, json={"count": 0}).raise_for_status()
    with transaction() as db:
        db.execute(
            """UPDATE evaluation_jobs SET state='running',lease=gen_random_uuid(),
                   attempts=1,available_at=now()-interval '1 second' WHERE session_id=%s""",
            (sid,),
        )
    c.get(BASE + f"attempts/{sid}/report").raise_for_status()
    assert c.get(BASE + f"attempts/{sid}/report").json()["state"] == "failed"
    assess.assert_not_called()


def test_recorder_failure_also_preserves_pre_pause_answer(live):
    from livekit import api

    import recordings

    c, body, sid, path, h, assess = live
    with transaction() as db:
        db.execute("UPDATE attempts SET recording='audio' WHERE id=%s", (sid,))
        db.execute("INSERT INTO recordings(session_id) VALUES (%s)", (sid,))
        db.execute(
            """INSERT INTO recording_segments(session_id,egress_id,state)
        VALUES (%s,'offline','active')""",
            (sid,),
        )
    recordings.update(
        api.EgressInfo(
            room_name="chakra-" + sid, egress_id="offline", status=api.EGRESS_FAILED
        )
    )
    assert c.get(PUBLIC + "current").json()["state"] == "paused"
    c.post(path + "turns", headers=h, json=ANSWER).raise_for_status()
    c.post(PUBLIC + "end", json=body).raise_for_status()
    c.post(path + "ack", headers=h, json={"count": 1}).raise_for_status()
    assess.assert_called_once()
