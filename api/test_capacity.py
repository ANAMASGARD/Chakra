"""Exercise real FastAPI pulse/lease endpoints on isolated pgvector, with no media."""

import os
import time
from concurrent.futures import ThreadPoolExecutor
from statistics import quantiles
from uuid import uuid4

from database import transaction
from invitations import digest
from test_interviews import workspace  # noqa: F401
from test_voice import PUBLIC, begin, flow  # noqa: F401


def test_concurrent_session_updates(flow):  # noqa: F811
    client, data = flow
    sid, worker, headers = begin(client, data)
    assert client.post(worker + "heartbeat", headers=headers).is_success
    total = int(os.getenv("CHAKRA_LOAD_SESSIONS", "10"))
    assert 2 <= total <= 10000
    # Generate distinct attempts under this fixture's owner. A long initial lease
    # prevents dispatch if setup takes longer than LiveKit's normal lease window.
    with transaction() as db:
        attempts = db.execute(
            """WITH people AS (
            INSERT INTO candidates(interview_id,name,email,verified_at)
            SELECT c.interview_id,'Synthetic',n::text||'@example.invalid',now()
            FROM attempts a JOIN candidates c ON a.candidate_id=c.id
            CROSS JOIN generate_series(1,%s) n WHERE a.id=%s RETURNING id)
            INSERT INTO attempts(candidate_id,invitation,snapshot,client_id,recording,
                state,ready,started_at,deadline,lease,lease_until,worker_identity)
            SELECT p.id,a.invitation,a.snapshot,gen_random_uuid(),'none','running',true,
            now(),now()+interval '3 minutes',gen_random_uuid(),now()+interval '3 minutes','test'
            FROM people p CROSS JOIN attempts a WHERE a.id=%s RETURNING id,client_id,lease""",
            (total, sid, sid),
        ).fetchall()
        with db.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO attempt_sessions VALUES (%s,%s,now()+interval '3 minutes')",
                [(digest(str(a["id"])), a["id"]) for a in attempts],
            )
        db.execute(
            """INSERT INTO turns(session_id,turn_id,speaker,content,start_ms,end_ms,complete)
            SELECT s,n::text,'candidate',s::text,0,10,true
            FROM unnest(%s::uuid[]) s CROSS JOIN generate_series(1,12) n""",
            ([a["id"] for a in attempts],),
        )

    def exercise(attempt):
        start = time.monotonic()
        key = str(attempt["id"])
        reply = client.post(
            PUBLIC + "events",
            headers={"Cookie": "chakra_attempt=" + key},
            json={
                "id": str(uuid4()),
                "client": str(attempt["client_id"]),
                "kind": "pulse",
                "after": "11",
            },
        )
        split = time.monotonic()
        assert reply.is_success
        assert [t["content"] for t in reply.json()["turns"]] == [key]
        heartbeat = client.post(
            f"/internal/attempts/{key}/heartbeat",
            headers=headers | {"x-attempt-lease": str(attempt["lease"])},
        )
        assert heartbeat.json()["state"] == "running"
        assert reply.json()["deadline"] == heartbeat.json()["deadline"]
        return (split - start) * 1000, (time.monotonic() - split) * 1000

    concurrency = min(24, total)
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        started = time.monotonic()
        durations = list(pool.map(exercise, attempts))
        print(
            f"{total} sessions, {concurrency} clients, {total * 2 / (time.monotonic() - started):.1f} HTTP requests/s"
        )
        for i, label in enumerate(("pulse", "heartbeat")):
            cuts = quantiles([d[i] for d in durations], n=100, method="inclusive")
            print(f"{label} p50 {cuts[49]:.1f} ms p95 {cuts[94]:.1f} ms")
