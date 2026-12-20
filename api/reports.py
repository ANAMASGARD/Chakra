"""Evaluate only final candidate speech. No memory or video enters scoring."""

from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel

import observability
from database import transaction
from evidence import ANCHORS, assess, validate, verify_evidence
from recordings import owned
from security import Owner

router = APIRouter()


def turns(db, session, *, after=None, recent=False):
    # Never expose the database-wide sequence or let a cursor cross attempts.
    ordering = "DESC LIMIT 16" if recent else "ASC"
    rows = db.execute(
        """SELECT turn_id AS id,speaker,content,start_ms AS start,end_ms AS "end",complete,
         EXISTS(SELECT 1 FROM attempt_events e WHERE e.session_id=t.session_id
                AND e.event_id=t.turn_id || ':control' AND e.kind='control') AS control
        FROM turns t WHERE session_id=%s
        AND t.seq>coalesce((SELECT seq FROM turns WHERE session_id=%s AND turn_id=%s),0)
        ORDER BY seq """
        + ordering,
        (session, session, after),
    ).fetchall()
    return rows[::-1] if recent else rows


def evaluate(session=None):
    with transaction() as db:
        job = db.execute(
            """UPDATE evaluation_jobs SET lease=gen_random_uuid(),state='running',
          available_at=now()+interval '2 minutes',attempts=attempts+1 WHERE session_id=(
          SELECT session_id FROM evaluation_jobs WHERE state IN ('pending','running') AND available_at<=now()
          AND EXISTS (SELECT 1 FROM attempts a WHERE a.id=evaluation_jobs.session_id
              AND a.ended_at IS NOT NULL AND a.lease_until IS NULL AND a.reason IN ('completed','timeout'))
          AND (%s::uuid IS NULL OR session_id=%s) ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1)
          RETURNING *""",
            (session, session),
        ).fetchone()
        if not job:
            return
        sid = job["session_id"]
        config = db.execute(
            "SELECT snapshot->>'rubric' AS rubric, snapshot->>'traceparent' AS parent FROM attempts WHERE id=%s",
            (sid,),
        ).fetchone()
        rubric = config["rubric"]
        skills = [s.strip() for s in rubric.splitlines() if s.strip()]
        transcript = turns(db, sid)
    try:
        if job["attempts"] > 1:
            raise ValueError("Review an interrupted paid request before retrying")
        with observability.span("evaluation.assess", config["parent"]):
            proposed = assess(skills, transcript)
        with observability.span("evaluation.verify", config["parent"]) as span:
            results = validate(skills, transcript, proposed, verifier=verify_evidence)
            span.set_attribute(
                "evidence.unscored", sum(r["score"] is None for r in results)
            )
    except (httpx.HTTPError, KeyError, ValueError, TypeError, StopIteration):
        with transaction() as db:
            failed = db.execute(
                "UPDATE evaluation_jobs SET state='failed' WHERE session_id=%s AND lease=%s",
                (sid, job["lease"]),
            ).rowcount
        if failed:
            observability.operation("evaluation_failed")
        return
    scores = [s["score"] for s in results if s["score"] is not None]
    average = (
        round(sum(scores) / len(scores), 1)
        if scores and len(scores) == len(results)
        else None
    )
    with transaction() as db:
        if db.execute(
            "UPDATE evaluation_jobs SET state='ready' WHERE session_id=%s AND lease=%s RETURNING session_id",
            (sid, job["lease"]),
        ).fetchone():
            db.execute(
                "INSERT INTO reports(session_id,skills,score) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                (sid, Jsonb(results), average),
            )


@router.post("/attempts/{session}/retry")
def retry(session: UUID, owner: Owner, tasks: BackgroundTasks):
    with transaction() as db:
        owned(db, session, owner)
        job = db.execute(
            """UPDATE evaluation_jobs SET state='pending',available_at=now(),attempts=0
            WHERE session_id=%s AND state='failed' RETURNING session_id""",
            (session,),
        ).fetchone()
    if job:
        tasks.add_task(evaluate, session)
    return {"queued": bool(job)}


@router.get("/attempts/{session}/report")
def report(session: UUID, owner: Owner, tasks: BackgroundTasks):
    from attempts import finalizing, refresh_end

    with transaction() as db:
        a = refresh_end(db, owned(db, session, owner), tasks)
        if not a["ended_at"]:
            raise HTTPException(409, "Interview still in progress.")
        data = db.execute(
            """SELECT j.state,j.available_at <= now() AS due,r.skills,d.choice,coalesce(d.revision,0) AS revision
            FROM evaluation_jobs j LEFT JOIN reports r USING(session_id)
            LEFT JOIN decisions d USING(session_id) WHERE session_id=%s""",
            (session,),
        ).fetchone()
        rec = db.execute(
            """SELECT CASE WHEN removed_at IS NOT NULL THEN 'deleted'
            WHEN delete_requested IS NOT NULL OR expires_at<=now() THEN 'deleting'
            ELSE 'available' END AS status,expires_at FROM recordings WHERE session_id=%s""",
            (session,),
        ).fetchone()
        segments = []
        if rec and rec["status"] == "available":
            segments = db.execute(
                """SELECT id,state,
                round(extract(epoch FROM (started_at-%s::timestamptz))*1000)::int AS start,
                round(extract(epoch FROM (ended_at-%s::timestamptz))*1000)::int AS "end"
                FROM recording_segments WHERE session_id=%s ORDER BY created_at""",
                (a["started_at"], a["started_at"], session),
            ).fetchall()
        flags = db.execute(
            """SELECT kind,created_at FROM attempt_events WHERE session_id=%s
            AND kind IN ('screen','camera','fullscreen','hidden','face','disconnect','reconnect','devices') ORDER BY created_at""",
            (session,),
        ).fetchall()
        if data and data.pop("due") and data["state"] in ("pending", "running"):
            # Reclaim a committed job if the serverless request was interrupted.
            # The existing attempt counter fences a second paid invocation.
            tasks.add_task(evaluate, session)
        return (data or {"state": "finalizing" if finalizing(a) else "incomplete"}) | {
            "reason": a["reason"],
            "anchors": ANCHORS
            if data and any("verification" in s for s in data["skills"] or [])
            else None,
            "turns": turns(db, session),
            "segments": segments,
            "recording": rec | {"mode": a["recording"]} if rec else None,
            "flags": flags,
        }


class Decision(BaseModel):
    choice: Literal["Reviewed", "Advanced", "Rejected"]
    revision: int
    requestId: UUID


@router.post("/attempts/{session}/decision")
def decide(session: UUID, body: Decision, owner: Owner):
    with transaction() as db:
        owned(db, session, owner)
        if not db.execute(
            "SELECT 1 FROM reports WHERE session_id=%s FOR UPDATE", (session,)
        ).fetchone():
            raise HTTPException(409, "Wait for the report.")
        old = db.execute(
            "SELECT * FROM decisions WHERE session_id=%s", (session,)
        ).fetchone()
        if old and old["request_id"] == body.requestId and old["choice"] == body.choice:
            return {"revision": old["revision"]}
        if body.revision != (old["revision"] if old else 0):
            raise HTTPException(409, "The decision changed. Reload the report.")
        return db.execute(
            """INSERT INTO decisions(session_id,choice,request_id) VALUES (%s,%s,%s)
            ON CONFLICT(session_id) DO UPDATE SET choice=excluded.choice,revision=decisions.revision+1,
            request_id=excluded.request_id,decided_at=now() RETURNING revision""",
            (session, body.choice, body.requestId),
        ).fetchone()


@router.get("/voice-metrics")
def metrics(owner: Owner):
    with transaction() as db:
        return db.execute(
            """SELECT kind,count(*) AS samples,percentile_cont(0.5) WITHIN GROUP (ORDER BY value) AS p50,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY value) AS p95 FROM attempt_events e
            JOIN attempts a ON a.id=e.session_id JOIN candidates c ON c.id=a.candidate_id
            JOIN interviews i ON i.id=c.interview_id WHERE i.owner_id=%s GROUP BY kind""",
            (owner,),
        ).fetchall()
