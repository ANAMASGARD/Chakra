"""Verified handoff, timekeeping and fencing for a single interview attempt."""

import hmac
import os
import secrets
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response
from opentelemetry import metrics
from psycopg.types.json import Jsonb
from pydantic import Field, StrictBool

import observability
import processing
import recordings
import reports
import rooms
from database import transaction
from interviews import Model
from invitations import COOKIE, digest
from security import Owner, worker_authorized

router = APIRouter()
public = APIRouter(prefix="/public/attempts")
internal = APIRouter(prefix="/internal/attempts/{session}")
ACCESS = "chakra_attempt"
POLICY = "voice-v2"
meter = metrics.get_meter("chakra.voice")
latency = meter.create_histogram("chakra.voice.latency", unit="ms")
events = meter.create_counter("chakra.voice.events")


def now():
    return datetime.now(UTC)


def require(ok, message="Interview access is unavailable.", status=403):
    if not ok:
        raise HTTPException(status, message)


def origin(request):
    require(request.headers.get("origin") in os.environ["WEB_ORIGIN"].split(","))


class Waivers(Model):
    camera: bool
    fullscreen: bool


@router.post("/candidates/{candidate}/accommodations")
def accommodate(candidate: UUID, body: Waivers, owner: Owner):
    with transaction() as db:
        require(
            db.execute(
                """SELECT 1 FROM candidates c JOIN interviews i ON i.id=c.interview_id
        WHERE c.id=%s AND i.owner_id=%s FOR UPDATE OF c""",
                (candidate, owner),
            ).fetchone(),
            status=404,
        )
        db.execute(
            """INSERT INTO accommodations(candidate_id,camera,fullscreen) VALUES (%s,%s,%s)
        ON CONFLICT (candidate_id) DO UPDATE SET camera=excluded.camera,fullscreen=excluded.fullscreen,granted_at=now()""",
            (candidate, body.camera, body.fullscreen),
        )
    return body


def registered(db, request):
    row = db.execute(
        """SELECT c.id AS candidate,c.name,c.verified_at,reg.token,i.status,i.role,i.duration,
        i.mode,i.rubric,i.template,i.context,i.revision,i.id AS interview,
        COALESCE(w.camera,false) AS camera,COALESCE(w.fullscreen,false) AS fullscreen
        FROM registrations reg JOIN candidates c ON reg.candidate_id=c.id
        JOIN interviews i ON c.interview_id=i.id LEFT JOIN accommodations w ON c.id=w.candidate_id
        WHERE reg.digest=%s AND reg.expires_at>now() AND c.verified_at IS NOT NULL
        AND ((i.mode='general' AND reg.token=i.token) OR (i.mode='personalized' AND reg.token=c.token
        AND c.authorized_at IS NOT NULL AND EXISTS(SELECT 1 FROM sources WHERE candidate_id=c.id AND kind='resume' AND state='ready')))
        FOR SHARE OF i,c""",
        (digest(request.cookies.get(COOKIE, "")),),
    ).fetchone()
    require(row, "Reopen your invitation and verify your email again.", 401)
    return row


def candidate(db, request, client=None):
    row = db.execute(
        """SELECT a.*,c.name,i.status,c.verified_at,c.authorized_at,
        CASE WHEN a.snapshot->>'mode'='general' THEN i.token ELSE c.token END AS current_token
        FROM attempt_sessions s JOIN attempts a ON s.session_id=a.id
        JOIN candidates c ON c.id=a.candidate_id JOIN interviews i ON c.interview_id=i.id
        WHERE s.digest=%s AND s.expires_at>now() FOR UPDATE OF a""",
        (digest(request.cookies.get(ACCESS, "")),),
    ).fetchone()
    require(row and valid(row), "Reopen your invitation to verify your access.", 401)
    if client:
        require(
            row["client_id"] == client, "The interview is open in another tab.", 409
        )
    return row


def valid(a):
    return (
        a["status"] in ("Active", "Paused")
        and a["invitation"] == a["current_token"]
        and a["verified_at"]
        and (a["snapshot"]["mode"] == "general" or a["authorized_at"])
    )


def avatar_allowed(a):
    return a["snapshot"].get("avatar", False) and not a["checkpoint"].get("voiceOnly")


def finalizing(a):
    # ended_at closes media, start, join and dispatch. Only the current writer
    # can retain a short, non-renewable lease after that point.
    return a["ended_at"] is not None and a["lease_until"] is not None


def state(db, a):
    rec = (
        None
        if a["recording"] == "none"
        else db.execute(
            """SELECT state FROM recording_segments WHERE session_id=%s ORDER BY created_at DESC LIMIT 1""",
            (a["id"],),
        ).fetchone()
    )
    return {
        "id": a["id"],
        "interviewer": a["snapshot"]["interviewer"]
        if a["snapshot"].get("policy") == POLICY
        else "zahra",
        "avatarAllowed": avatar_allowed(a),
        "speakerIdentity": recordings.speaker(a),
        "workerIdentity": a["worker_identity"],
        "output": a["checkpoint"].get("output", "voice"),
        "waitingForAudio": bool(a["ready"] and a["checkpoint"].get("waitingForAudio")),
        "role": a["snapshot"]["role"],
        "mode": a["snapshot"]["mode"],
        "duration": a["snapshot"]["duration"],
        "waivers": a["snapshot"]["waivers"],
        "recording": a["recording"],
        "capture": rec and rec["state"],
        "state": "finalizing" if finalizing(a) else a["state"],
        "cutoff": a["ended_at"],
        "serverTime": now(),
        "deadline": a["deadline"],
        "startedAt": a["started_at"],
        "agentReady": bool(
            not a["ended_at"] and a["lease_until"] and a["lease_until"] > now()
        ),
        "reason": a["reason"],
    }


@public.get("/setup")
def setup(request: Request):
    with transaction() as db:
        r = registered(db, request)
        return {"camera": r["camera"], "fullscreen": r["fullscreen"], "policy": POLICY}


class Client(Model):
    client: UUID


class Start(Client):
    policy: Literal["voice-v1", "voice-v2"]
    interviewer: Literal["mateo", "zahra"] = "mateo"
    avatar: StrictBool = False
    transcript: Literal[True]
    rules: Literal[True]
    audio: bool
    screen: bool
    webcam: bool
    cameraReady: bool
    fullscreenReady: bool


@public.post("/start")
def start(body: Start, request: Request, response: Response):
    origin(request)
    require(
        body.policy == POLICY or not body.avatar, "Review the video consent first.", 422
    )
    with transaction() as db:
        reg = registered(db, request)
        require(
            reg["status"] == "Active", "The recruiter has paused new interviews.", 409
        )
        require(
            (reg["camera"] or body.cameraReady)
            and (reg["fullscreen"] or body.fullscreenReady),
            "Complete the required device checks.",
            422,
        )
        require(
            (not body.screen or body.audio)
            and (not body.webcam or body.screen)
            and (not body.screen or body.webcam != reg["camera"]),
            "Check your recording choices.",
            422,
        )
        mode = "screen" if body.screen else "audio" if body.audio else "none"
        snapshot = {
            k: reg[k]
            for k in (
                "role",
                "mode",
                "duration",
                "template",
                "context",
                "rubric",
                "revision",
            )
        }
        snapshot["waivers"] = {k: reg[k] for k in ("camera", "fullscreen")}
        snapshot.update(
            traceparent=observability.traceparent(),
            policy=body.policy,
            interviewer=body.interviewer,
            avatar=body.avatar,
        )
        a = db.execute(
            """INSERT INTO attempts(candidate_id,invitation,snapshot,client_id,recording)
        VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING *""",
            (reg["candidate"], reg["token"], Jsonb(snapshot), body.client, mode),
        ).fetchone()
        if a:
            db.execute(
                "INSERT INTO consent_events(session_id,policy,scopes) VALUES (%s,%s,%s)",
                (a["id"], body.policy, Jsonb(body.model_dump(exclude={"client"}))),
            )
            if mode != "none":
                db.execute("INSERT INTO recordings(session_id) VALUES (%s)", (a["id"],))
        else:
            a = db.execute(
                "SELECT * FROM attempts WHERE candidate_id=%s AND invitation=%s FOR UPDATE",
                (reg["candidate"], reg["token"]),
            ).fetchone()
            require(
                not a["ended_at"], "You have already completed this interview.", 409
            )
            require(
                a["recording"] == mode
                and a["snapshot"].get("policy", "voice-v1") == body.policy
                and a["snapshot"].get("interviewer", "mateo") == body.interviewer
                and a["snapshot"].get("avatar", False) == body.avatar,
                "Resume with your original consent settings.",
                409,
            )
            require(
                a["client_id"] == body.client
                or (now() - a["seen_at"]).total_seconds() > 16,
                "Interview active in another tab.",
                409,
            )
        issue_access(db, a, response)
        return state(db, a) | {"candidateName": reg["name"]}


def issue_access(db, a, response):
    token = secrets.token_urlsafe(32)
    db.execute(
        """INSERT INTO attempt_sessions VALUES (%s,%s,now()+interval '90 minutes')""",
        (digest(token), a["id"]),
    )
    response.set_cookie(
        ACCESS,
        token,
        httponly=True,
        secure=os.environ["WEB_ORIGIN"].startswith("https"),
        samesite="strict",
        path="/api/v1/public",
        max_age=5400,
    )


@public.post("/recover")
def recover(body: Client, request: Request, response: Response, tasks: BackgroundTasks):
    """Reopen only the attempt matching the verified candidate and invitation."""
    origin(request)
    with transaction() as db:
        reg = registered(db, request)
        a = db.execute(
            "SELECT * FROM attempts WHERE candidate_id=%s AND invitation=%s FOR UPDATE",
            (reg["candidate"], reg["token"]),
        ).fetchone()
        if not a:
            return {"attempt": None}
        a = refresh_end(db, a, tasks)
        require(
            a["client_id"] == body.client
            or (now() - a["seen_at"]).total_seconds() > 16,
            "Interview active in another tab.",
            409,
        )
        issue_access(db, a, response)
        return {
            "attempt": state(db, a)
            | {"turns": reports.turns(db, a["id"]), "candidateName": reg["name"]}
        }


@public.get("/current")
def current(request: Request, tasks: BackgroundTasks, statusOnly: bool = False):
    with transaction() as db:
        a = refresh_end(db, candidate(db, request), tasks)
        if statusOnly:
            return state(db, a)
        return state(db, a) | {
            "turns": reports.turns(db, a["id"]),
            "candidateName": a["name"],
        }


def live(a):
    return not a["ended_at"] and (not a["deadline"] or a["deadline"] > now())


def dispatch(session, replace, parent):
    try:
        with observability.span("voice.dispatch", parent):
            rooms.dispatch(session, replace)
    except rooms.PROVIDER_ERRORS:
        with transaction() as db:
            db.execute(
                "UPDATE attempts SET dispatch_until=NULL WHERE id=%s", (session,)
            )
        observability.operation("dispatch_failed")
        raise HTTPException(
            503, "The interviewer is unavailable. Retry joining."
        ) from None


@public.post("/join")
def join(body: Client, request: Request, tasks: BackgroundTasks):
    origin(request)
    with transaction() as db:
        a = candidate(db, request)
        require(live(a), "Interview has ended.", 409)
        require(
            a["client_id"] == body.client
            or (now() - a["seen_at"]).total_seconds() > 16,
            "Another tab is active. Close it and wait 16 seconds.",
            409,
        )
        # A quick refresh can beat the heartbeat timeout. Never let a replacement
        # connection inherit the old device checks or its recorder.
        if a["ready"]:
            pause(db, a["id"])
            tasks.add_task(recordings.reconcile, a["id"])
        launch = reserve_dispatch(db, a)
        db.execute(
            "UPDATE attempts SET client_id=%s,seen_at=now() WHERE id=%s",
            (body.client, a["id"]),
        )
    if launch:
        dispatch(a["id"], bool(a["lease"]), a["snapshot"].get("traceparent"))
    return rooms.grant(a["id"], a["recording"])


def reserve_dispatch(db, a):
    return db.execute(
        """UPDATE attempts SET dispatch_until=now()+interval '25 seconds'
      WHERE id=%s AND (lease_until IS NULL OR lease_until<now())
      AND (dispatch_until IS NULL OR dispatch_until<now()) RETURNING id""",
        (a["id"],),
    ).fetchone()


def event(db, session, eid, kind, value=None):
    count = 1
    if kind in ("interrupted", "false_interruption"):
        count = value or 1
        value = None
    saved = db.execute(
        """INSERT INTO attempt_events(session_id,event_id,kind,value)
       VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING kind""",
        (session, eid, kind, value),
    ).fetchone()
    if saved:
        if (
            kind in {"endpoint", "stt", "llm", "tts", "playback", "first_token"}
            and value is not None
        ):
            latency.record(value, {"stage": kind})
        else:
            events.add(count, {"event": kind})
        observability.metrics_changed.set()
    return bool(saved)


def pause(db, session, *, keep_ready=False):
    # A disconnect can overtake an already completed answer just like End.
    # Repeated pause signals must not move the last allowed speech boundary.
    db.execute(
        """UPDATE attempts SET state='paused',ready=ready AND %s,
            checkpoint=CASE WHEN state='running' THEN checkpoint || jsonb_build_object(
                'pauseMs', floor(extract(epoch FROM (clock_timestamp()-started_at))*1000)::int)
                ELSE checkpoint END WHERE id=%s AND ended_at IS NULL""",
        (keep_ready, session),
    )
    recordings.stop(db, session)


DRAIN = timedelta(seconds=15)


def finish(db, session, reason):
    """Freeze media immediately. A normal stop never releases an evaluation."""
    a = db.execute(
        "SELECT * FROM attempts WHERE id=%s FOR UPDATE", (session,)
    ).fetchone()
    stop = now()
    revoked = reason in ("withdrawn", "revoked")
    if a["ended_at"]:
        if not finalizing(a):
            return False
        if not revoked and a["lease_until"] > stop:
            return False
    cutoff = a["ended_at"] or min(stop, a["deadline"] or stop)
    until = None
    if not revoked and a["started_at"]:
        if (
            not a["ended_at"]
            and a["lease_until"]
            and a["lease_until"] > stop
            and cutoff + DRAIN > stop
        ):
            until = cutoff + DRAIN
            if cutoff == a["deadline"]:
                reason = "timeout"
        else:
            reason = "persistence_timeout"
            observability.operation(reason)
    db.execute(
        """UPDATE attempts SET state='finished',ready=false,ended_at=%s,reason=%s,
        lease_until=%s WHERE id=%s""",
        (cutoff, reason, until, session),
    )
    recordings.stop(db, session)
    db.execute(
        "UPDATE recordings SET expires_at=%s WHERE session_id=%s",
        (cutoff + timedelta(days=30), session),
    )
    if reason == "withdrawn":
        db.execute(
            "INSERT INTO consent_events(session_id,policy,scopes) VALUES (%s,%s,%s)",
            (
                session,
                a["snapshot"].get("policy") or "voice-v1",
                Jsonb({"withdrawn": True}),
            ),
        )
    if reason == "timeout" and not a["started_at"]:
        observability.operation("start_expired")
    event(db, session, "end", reason)
    return True


def refresh_end(db, a, tasks, reason=None):
    """Also settle timeouts on reads if the original request or worker died."""
    if reason or (not live(a) and (not a["ended_at"] or finalizing(a))):
        changed = finish(db, a["id"], reason or "timeout")
        a.update(
            db.execute("SELECT * FROM attempts WHERE id=%s", (a["id"],)).fetchone()
        )
        if changed:
            tasks.add_task(recordings.reconcile if finalizing(a) else finalize, a["id"])
    return a


class Signal(Client):
    id: UUID
    kind: Literal[
        "ready",
        "listening",
        "pulse",
        "screen",
        "camera",
        "hidden",
        "fullscreen",
        "disconnect",
        "reconnect",
        "repeat",
        "playback",
        "face",
        "devices",
        "pause",
        "voice_only",
    ]
    value: int | None = Field(default=None, ge=0, le=60000)
    after: str | None = Field(default=None, max_length=150)
    waitForAudio: StrictBool = False
    speaker: str | None = Field(default=None, max_length=180)


@public.post("/events")
def signal(body: Signal, request: Request, tasks: BackgroundTasks):
    origin(request)
    with transaction() as db:
        a = candidate(db, request, body.client)
        sid = a["id"]
        if live(a):
            db.execute("UPDATE attempts SET seen_at=now() WHERE id=%s", (sid,))
            if body.kind != "pulse" and event(
                db,
                sid,
                str(body.id),
                body.kind,
                body.value if body.kind == "playback" else None,
            ):
                if body.kind in (
                    "playback",
                    "reconnect",
                    "disconnect",
                    "pause",
                    "screen",
                ):
                    with observability.span(
                        "browser." + body.kind, a["snapshot"].get("traceparent")
                    ) as span:
                        if body.kind == "playback" and body.value is not None:
                            span.set_attribute("playback.estimated_ms", body.value)
                if body.kind == "ready":
                    db.execute(
                        "UPDATE attempts SET ready=true,checkpoint=checkpoint || %s WHERE id=%s",
                        (
                            Jsonb(
                                {
                                    "waitForAudio": body.waitForAudio,
                                    "waitingForAudio": body.waitForAudio,
                                }
                            ),
                            sid,
                        ),
                    )
                elif body.kind == "listening":
                    require(
                        a["ready"]
                        and body.speaker
                        and body.speaker == recordings.speaker(a)
                        and a["checkpoint"].get("output") != "pending",
                        "The audio route has changed.",
                        409,
                    )
                    db.execute(
                        """UPDATE attempts SET checkpoint=checkpoint || '{"waitingForAudio":false}'::jsonb WHERE id=%s""",
                        (sid,),
                    )
                elif body.kind in (
                    "screen",
                    "camera",
                    "hidden",
                    "fullscreen",
                    "disconnect",
                    "face",
                    "devices",
                    "pause",
                ):
                    pause(db, sid)
                    tasks.add_task(recordings.reconcile, sid)
                elif body.kind == "voice_only" and avatar_allowed(a):
                    db.execute(
                        "INSERT INTO consent_events(session_id,policy,scopes) VALUES (%s,%s,%s)",
                        (sid, POLICY, Jsonb({"avatar": False})),
                    )
                    db.execute(
                        """UPDATE attempts SET checkpoint=checkpoint || '{"voiceOnly":true}'::jsonb WHERE id=%s""",
                        (sid,),
                    )
                    pause(db, sid, keep_ready=True)
                    tasks.add_task(recordings.reconcile, sid)
                elif body.kind == "repeat":
                    db.execute(
                        """UPDATE attempts SET checkpoint=checkpoint || %s WHERE id=%s""",
                        (Jsonb({"repeat": str(body.id)}), sid),
                    )
            if (
                body.kind == "pulse"
                and a["ready"]
                and (not a["lease_until"] or a["lease_until"] < now())
                and reserve_dispatch(db, a)
            ):
                tasks.add_task(dispatch, sid, True, a["snapshot"].get("traceparent"))
            if body.kind != "pulse":
                a.update(
                    db.execute("SELECT * FROM attempts WHERE id=%s", (sid,)).fetchone()
                )
        result = state(db, refresh_end(db, a, tasks))
        if body.kind == "pulse" and body.after is not None:
            result["turns"] = reports.turns(db, sid, after=body.after)
            result["candidateName"] = a["name"]
        return result


class End(Client):
    withdraw: bool = False


@public.post("/end")
def end(body: End, request: Request, tasks: BackgroundTasks):
    origin(request)
    with transaction() as db:
        a = candidate(db, request, body.client)
        return state(
            db, refresh_end(db, a, tasks, "withdrawn" if body.withdraw else "completed")
        )


def finalize(session):
    recordings.reconcile(session)
    try:
        rooms.close(session)
    except rooms.PROVIDER_ERRORS:
        events.add(1, {"event": "room_close_retry"})
        observability.metrics_changed.set()
    else:
        with transaction() as db:
            db.execute("UPDATE attempts SET closed=true WHERE id=%s", (session,))
    reports.evaluate(session)


def worker(db, session, request, *, claim=False, finishing=False, receipt=False):
    require(worker_authorized(request))
    a = db.execute(
        """SELECT a.*,i.status,c.verified_at,c.authorized_at,c.name,
        CASE WHEN a.snapshot->>'mode'='general' THEN i.token ELSE c.token END AS current_token
        FROM attempts a JOIN candidates c ON c.id=a.candidate_id
        JOIN interviews i ON c.interview_id=i.id WHERE a.id=%s FOR UPDATE OF a""",
        (session,),
    ).fetchone()
    require(a and valid(a))
    if not claim:
        require(
            a["lease"]
            and hmac.compare_digest(
                str(a["lease"]), request.headers.get("x-attempt-lease", "")
            )
        )
        if receipt and a["ended_at"] and not finalizing(a):
            require(
                a["reason"] in ("completed", "timeout", "persistence_failed")
                and a["started_at"]
            )
            return a
        require(a["lease_until"] and a["lease_until"] > now())
    require(live(a) or (finishing and (not a["ended_at"] or finalizing(a))))
    return a


class Claim(Model):
    room: str
    identity: str = Field(min_length=1, max_length=180)


@internal.post("/claim")
def claim(session: UUID, body: Claim, request: Request):
    require(body.room == rooms.room_name(session))
    with transaction() as db:
        a = worker(db, session, request, claim=True)
        name = a["name"]
        require(
            not a["lease_until"] or a["lease_until"] < now(),
            "Worker already active.",
            409,
        )
        lease = uuid4()
        if a["worker_identity"]:
            observability.operation("worker_replaced")
            # A recording mixes two specific LiveKit identities. Rotate the
            # segment before allowing the new interviewer to speak.
            if a["recording"] != "none":
                recordings.stop(db, session)
            db.execute("UPDATE attempts SET state='paused' WHERE id=%s", (session,))
        route = {
            "waitingForAudio": a["checkpoint"].get("waitForAudio", False),
            "output": "pending" if a["snapshot"].get("policy") == POLICY else "voice",
            "avatarIdentity": "avatar-" + str(uuid4()),
        }
        a = db.execute(
            """UPDATE attempts SET lease=%s,lease_until=now()+interval '15 seconds',
          worker_identity=%s,dispatch_until=NULL, checkpoint=checkpoint || %s WHERE id=%s RETURNING *""",
            (lease, body.identity, Jsonb(route), session),
        ).fetchone()
        return state(db, a) | {
            "lease": lease,
            "turnCount": turn_count(db, session),
            "setup": a["snapshot"],
            "checkpoint": a["checkpoint"],
            "participant": rooms.identity(session),
            "candidateName": name,
            "turns": reports.turns(db, session, recent=True),
        }


class Output(Model):
    output: Literal["pending", "voice", "avatar"] | None = None


@internal.post("/heartbeat")
def heartbeat(
    session: UUID, request: Request, tasks: BackgroundTasks, body: Output | None = None
):
    with transaction() as db:
        a = worker(db, session, request, finishing=True)
        if not live(a) or (
            not a["deadline"] and (now() - a["seen_at"]).total_seconds() > 90
        ):
            return state(db, refresh_end(db, a, tasks, "timeout"))
        db.execute(
            "UPDATE attempts SET lease_until=now()+interval '15 seconds' WHERE id=%s",
            (session,),
        )
        # Lease renewal is independent of avatar startup and recorder readiness.
        previous = a["checkpoint"].get("output", "voice")
        selected = body.output if body and body.output else previous
        if selected == "avatar" and not avatar_allowed(a):
            selected = "pending"
        if previous != selected:
            if previous != "pending":
                pause(db, session, keep_ready=True)
                tasks.add_task(recordings.reconcile, session)
            route = {
                "output": selected,
                "waitingForAudio": a["checkpoint"].get("waitForAudio", False),
            }
            if selected == "voice":
                route["voiceOnly"] = True
            a = db.execute(
                """UPDATE attempts SET checkpoint=checkpoint || %s WHERE id=%s RETURNING *""",
                (Jsonb(route), session),
            ).fetchone()
        if a["ready"] and (now() - a["seen_at"]).total_seconds() > 16:
            pause(db, session)
            tasks.add_task(recordings.reconcile, session)
        elif (
            a["ready"]
            and selected != "pending"
            and not a["checkpoint"].get("waitingForAudio")
            and a["state"] != "running"
            and (a["recording"] == "none" or recordings.active(db, session, tasks))
        ):
            db.execute(
                """UPDATE attempts SET state='running',checkpoint=checkpoint-'pauseMs',started_at=coalesce(started_at,now()),
                    deadline=coalesce(deadline,now()+%s*interval '1 minute') WHERE id=%s""",
                (a["snapshot"]["duration"], session),
            )
        return state(
            db, db.execute("SELECT * FROM attempts WHERE id=%s", (session,)).fetchone()
        ) | {"repeat": a["checkpoint"].get("repeat")}


class Query(Model):
    question: str = Field(min_length=1, max_length=1600)


@internal.post("/context")
def context(session: UUID, body: Query, request: Request):
    with transaction() as db:
        a = worker(db, session, request)
    result = processing.attempt_context(session, a["lease"], body.question)
    require(result is not None)
    return {"background": result["background"]}


class Turn(Model):
    id: str = Field(min_length=1, max_length=150)
    speaker: Literal["candidate", "interviewer"]
    content: str = Field(min_length=1, max_length=16000)
    start: int = Field(ge=0, le=3600000)
    end: int = Field(ge=0, le=3600000)
    complete: bool
    topic: int = Field(ge=0, le=15000)
    probes: int = Field(ge=0, le=10)
    language: Literal["en-IN", "hi-IN"] = "en-IN"
    preference: Literal["auto", "en-IN", "hi-IN"] = "auto"
    control: bool = False
    metrics: dict[
        Literal[
            "endpoint",
            "stt",
            "llm",
            "tts",
            "first_token",
            "interrupted",
            "false_interruption",
        ],
        int,
    ] = Field(default_factory=dict)


@internal.post("/turns")
def turn(session: UUID, body: Turn, request: Request):
    with transaction() as db:
        a = worker(db, session, request, finishing=True)
        require(
            a["started_at"]
            and body.start
            <= body.end
            <= (now() - a["started_at"]).total_seconds() * 1000 + 3000,
            "Invalid time.",
            422,
        )
        row = db.execute(
            """INSERT INTO turns(session_id,turn_id,speaker,content,start_ms,end_ms,complete)
            VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING seq""",
            (
                session,
                body.id,
                body.speaker,
                body.content,
                body.start,
                body.end,
                body.complete,
            ),
        ).fetchone()
        if not row:
            prior = db.execute(
                """SELECT t.*, EXISTS(SELECT 1 FROM attempt_events e
                 WHERE e.session_id=t.session_id AND e.event_id=t.turn_id||':control'
                 AND e.kind='control') AS control FROM turns t WHERE session_id=%s AND turn_id=%s""",
                (session, body.id),
            ).fetchone()
            require(
                (
                    prior["speaker"],
                    prior["content"],
                    prior["complete"],
                    prior["start_ms"],
                    prior["end_ms"],
                    prior["control"],
                )
                == (
                    body.speaker,
                    body.content,
                    body.complete,
                    body.start,
                    body.end,
                    body.control,
                ),
                "Conflicting turn.",
                409,
            )
            return {"saved": False}
        paused_at = a["checkpoint"].get("pauseMs")
        if paused_at is not None or a["state"] == "paused":
            require(
                paused_at is not None and body.end <= paused_at,
                "Interview paused.",
                409,
            )
        cutoff = a["ended_at"] or a["deadline"]
        require(
            cutoff
            and a["started_at"] + timedelta(milliseconds=body.end) <= cutoff
            and now() < cutoff + DRAIN,
            "Turn past cutoff.",
            422,
        )
        checkpoint = {
            "topic": body.topic,
            "probes": body.probes,
            "language": body.language,
            "preference": body.preference,
        }
        if body.speaker == "interviewer" and body.complete:
            checkpoint.update(question=body.content, answered=False)
        if body.speaker == "candidate" and body.complete and not body.control:
            checkpoint["answered"] = True
        if body.speaker == "candidate" and body.control:
            event(db, session, body.id + ":control", "control")
        db.execute(
            "UPDATE attempts SET checkpoint=checkpoint || %s WHERE id=%s",
            (Jsonb(checkpoint), session),
        )
        for k, v in body.metrics.items():
            if 0 <= v <= 60000:
                event(db, session, body.id + ":" + k, k, v)
    return {"saved": True}


@internal.post("/finish")
def worker_end(session: UUID, request: Request, tasks: BackgroundTasks):
    with transaction() as db:
        a = worker(db, session, request, finishing=True, receipt=True)
        return state(
            db, refresh_end(db, a, tasks, "completed" if live(a) else "timeout")
        )


def turn_count(db, session):
    return db.execute(
        "SELECT count(*) AS n FROM turns WHERE session_id=%s", (session,)
    ).fetchone()["n"]


class Ack(Model):
    count: int = Field(ge=0, strict=True)
    failed: StrictBool = False


@internal.post("/ack")
def acknowledge(session: UUID, body: Ack, request: Request, tasks: BackgroundTasks):
    with transaction() as db:
        a = worker(db, session, request, finishing=True, receipt=True)
        require(a["ended_at"], "Interview still active.", 409)
        if not body.failed:
            require(turn_count(db, session) == body.count, "Unconfirmed turns.", 409)
        if not finalizing(a):
            require(body.failed == (a["reason"] == "persistence_failed"), status=409)
            return {"state": "finished"}
        reason = "persistence_failed" if body.failed else a["reason"]
        db.execute(
            "UPDATE attempts SET lease_until=NULL,reason=%s WHERE id=%s",
            (reason, session),
        )
        if not body.failed:
            db.execute(
                "INSERT INTO evaluation_jobs(session_id) VALUES (%s) ON CONFLICT DO NOTHING",
                (session,),
            )
        with observability.span(
            "voice.finalize", a["snapshot"].get("traceparent")
        ) as span:
            span.set_attribute(
                "finalization.duration_ms",
                int((now() - a["ended_at"]).total_seconds() * 1000),
            )
            span.set_attribute("finalization.failed", body.failed)
    observability.operation("persistence_failed" if body.failed else "finalized")
    tasks.add_task(finalize, session)
    return {"state": "finished"}


def maintain():
    with transaction() as db:
        due = db.execute("""SELECT a.id,i.status,a.ended_at,a.lease_until,a.deadline FROM attempts a
            JOIN candidates c ON a.candidate_id=c.id JOIN interviews i ON c.interview_id=i.id
            WHERE (a.ended_at IS NULL AND (a.deadline<=now() OR i.status='Archived'
             OR (a.deadline IS NULL AND a.seen_at<now()-interval '5 minutes')))
             OR (a.ended_at IS NOT NULL AND (a.lease_until<=now() OR
                (a.lease_until IS NULL AND NOT a.closed))) LIMIT 25 FOR UPDATE OF a SKIP LOCKED""").fetchall()
        for a in due:
            finish(db, a["id"], "revoked" if a["status"] == "Archived" else "timeout")
        db.execute("DELETE FROM attempt_sessions WHERE expires_at<=now()")
        ready = [
            row["id"]
            for row in db.execute(
                "SELECT id FROM attempts WHERE id=ANY(%s) AND ended_at IS NOT NULL AND lease_until IS NULL",
                ([a["id"] for a in due],),
            )
        ]
    for session in ready:
        finalize(session)
    recordings.cleanup()
    reports.evaluate()
