"""One recorder per consented segment. R2 is private, with revocable playback."""

import asyncio
import logging
import os
import re
from datetime import UTC, datetime
from functools import lru_cache
from uuid import UUID

import boto3
import jwt
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from livekit import api
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

import rooms
from database import transaction
from security import Owner

router = APIRouter()
hooks = APIRouter()


@lru_cache
def bucket():
    return boto3.client(
        "s3",
        region_name="auto",
        endpoint_url=os.environ["R2_ENDPOINT_URL"],
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        config=Config(
            signature_version="s3v4",
            connect_timeout=4,
            read_timeout=12,
            retries={"max_attempts": 1},
        ),
    )


def path(session, segment):
    return f"interviews/{session}/{segment}.mp4"


def speaker(a):
    point = a.get("checkpoint", {})
    if point.get("output") == "avatar":
        return point["avatarIdentity"]
    return a["worker_identity"]


def capture(a, segment):
    sid = a["id"]
    audio = api.AudioConfig(
        routes=[
            api.AudioRoute(participant_identity=name)
            for name in [rooms.identity(sid), speaker(a)]
        ]
    )
    source = api.MediaSource(audio=audio)
    # The shared display already includes the candidate's local webcam tile.
    if a["recording"] == "screen":
        source.participant_video.CopyFrom(
            api.ParticipantVideo(identity=rooms.identity(sid), prefer_screen_share=True)
        )
    return api.StartEgressRequest(
        room_name=rooms.room_name(sid),
        media=source,
        outputs=[
            api.Output(
                file=api.FileOutput(
                    file_type=api.MP4,
                    filepath=path(sid, segment),
                    disable_manifest=True,
                )
            )
        ],
        storage=api.StorageConfig(
            s3=api.S3Upload(
                region="auto",
                force_path_style=True,
                endpoint=os.environ["R2_ENDPOINT_URL"],
                bucket=os.environ["R2_BUCKET"],
                access_key=os.environ["R2_ACCESS_KEY_ID"],
                secret=os.environ["R2_SECRET_ACCESS_KEY"],
            )
        ),
    )


def active(db, session, tasks):
    row = db.execute(
        """SELECT * FROM recording_segments WHERE session_id=%s
        ORDER BY created_at DESC LIMIT 1""",
        (session,),
    ).fetchone()
    if row and row["state"] == "active":
        return True
    if row and row["state"] in ("starting", "stopping"):
        if row["egress_id"]:
            tasks.add_task(reconcile, session)
        return False
    if row and row["state"] == "failed":
        return False
    segment = db.execute(
        "INSERT INTO recording_segments(session_id) VALUES (%s) RETURNING id",
        (session,),
    ).fetchone()
    tasks.add_task(start, session, segment["id"])
    return False


def start(session, segment):
    with transaction() as db:
        a = db.execute(
            """SELECT a.* FROM attempts a JOIN recording_segments s ON s.session_id=a.id
            WHERE a.id=%s AND s.id=%s AND s.state='starting' AND a.ready AND a.ended_at IS NULL""",
            (session, segment),
        ).fetchone()
    if not a:
        with transaction() as db:
            db.execute(
                "UPDATE recording_segments SET state='stopped' WHERE id=%s AND egress_id IS NULL",
                (segment,),
            )
        return
    try:
        req = capture(a, segment)
        result = asyncio.run(rooms.call(lambda lk: lk.egress.start_egress(req)))
    except rooms.PROVIDER_ERRORS:
        with transaction() as db:
            db.execute(
                "UPDATE recording_segments SET state='failed' WHERE id=%s AND egress_id IS NULL",
                (segment,),
            )
            db.execute(
                "UPDATE attempts SET ready=false,state='paused' WHERE id=%s AND ended_at IS NULL",
                (session,),
            )
        return
    with transaction() as db:
        db.execute(
            "UPDATE recording_segments SET egress_id=%s WHERE id=%s",
            (result.egress_id, segment),
        )
    update(result)
    # A pause can win while the recorder is starting.
    reconcile(session)


def stamp(ns):
    return datetime.fromtimestamp(ns / 1e9, UTC) if ns else None


def update(info):
    target = {
        api.EGRESS_ACTIVE: "active",
        api.EGRESS_STARTING: "starting",
        api.EGRESS_ENDING: "stopping",
        api.EGRESS_COMPLETE: "complete",
    }.get(info.status, "failed")
    with transaction() as db:
        row = db.execute(
            """SELECT s.*,a.ended_at AS finished FROM recording_segments s
          JOIN attempts a ON a.id=s.session_id WHERE egress_id=%s FOR UPDATE OF a,s""",
            (info.egress_id,),
        ).fetchone()
        if not row or rooms.room_name(row["session_id"]) != info.room_name:
            return
        if (
            row["state"] in ("complete", "failed")
            or (row["state"] == "stopping" and target in ("starting", "active"))
            or (target == "starting" and row["state"] != "starting")
        ):
            return
        file = info.file_results[0] if info.file_results else None
        db.execute(
            """UPDATE recording_segments SET state=%s,started_at=coalesce(%s,started_at),
          ended_at=coalesce(%s,ended_at) WHERE id=%s""",
            (
                target,
                stamp((file and file.started_at) or info.started_at),
                stamp((file and file.ended_at) or info.ended_at),
                row["id"],
            ),
        )
        if (
            target in ("complete", "failed")
            and not row["finished"]
            and row["state"] != "stopping"
        ):
            db.execute(
                "UPDATE attempts SET ready=false,state='paused' WHERE id=%s",
                (row["session_id"],),
            )
        if target in ("complete", "failed"):
            db.execute(
                "UPDATE recordings SET removed_at=NULL WHERE session_id=%s AND delete_requested IS NOT NULL",
                (row["session_id"],),
            )


@hooks.post("/internal/livekit/webhook")
async def webhook(request: Request):
    try:
        ev = api.WebhookReceiver(api.TokenVerifier()).receive(
            (await request.body()).decode(), request.headers["authorization"]
        )
    except Exception:  # noqa: BLE001 - SDK raises plain Exception for a missing body digest
        raise HTTPException(401, "Invalid signature.") from None
    if ev.event in ("egress_started", "egress_updated", "egress_ended"):
        await run_in_threadpool(update, ev.egress_info)
    return {"received": True}


def stop(db, session):
    db.execute(
        "UPDATE recording_segments SET state='stopping' WHERE session_id=%s AND state IN ('active','starting')",
        (session,),
    )


def reconcile(session):
    with transaction() as db:
        rows = db.execute(
            """SELECT * FROM recording_segments WHERE session_id=%s
            AND state IN ('starting','stopping') AND egress_id IS NOT NULL""",
            (session,),
        ).fetchall()
    for row in rows:
        eid = row["egress_id"]
        try:
            # Stop immediately on a pause/finish instead of waiting on a list
            # round trip. A subsequent webhook or reconciliation finalizes it.
            if row["state"] == "stopping":
                try:
                    info = asyncio.run(
                        rooms.call(
                            lambda lk, eid=eid: lk.egress.stop_egress(
                                api.StopEgressRequest(egress_id=eid)
                            )
                        )
                    )
                except rooms.PROVIDER_ERRORS:
                    pass  # Already ended, or the previous stop was acknowledged.
                else:
                    update(info)
                    if info.status in (api.EGRESS_COMPLETE, api.EGRESS_ENDING):
                        continue
            result = asyncio.run(
                rooms.call(
                    lambda lk, eid=eid: lk.egress.list_egress(
                        api.ListEgressRequest(egress_id=eid)
                    )
                )
            )
            for info in result.items:
                update(info)
        except rooms.PROVIDER_ERRORS:
            logging.getLogger(__name__).warning("Recording reconciliation deferred")


def cleanup():
    with transaction() as db:
        db.execute("""UPDATE recordings SET delete_requested=now() WHERE delete_requested IS NULL
          AND expires_at<=now()""")
        todo = db.execute("""SELECT session_id FROM recordings WHERE delete_requested IS NOT NULL
          AND removed_at IS NULL LIMIT 25""").fetchall()
        pending = db.execute(
            """SELECT DISTINCT session_id FROM recording_segments WHERE state IN ('stopping','starting') LIMIT 25"""
        ).fetchall()
    for row in pending:
        reconcile(row["session_id"])
    for row in todo:
        remove(row["session_id"])


def remove(session):
    with transaction() as db:
        if not db.execute(
            "SELECT 1 FROM recordings WHERE session_id=%s AND delete_requested IS NOT NULL",
            (session,),
        ).fetchone():
            return
        rows = db.execute(
            "SELECT id,state FROM recording_segments WHERE session_id=%s", (session,)
        ).fetchall()
    if any(s["state"] in ("active", "starting", "stopping") for s in rows):
        return
    try:
        store = bucket()
        name = os.environ["R2_BUCKET"]
        prefix = f"interviews/{session}/"
        for upload in store.list_multipart_uploads(Bucket=name, Prefix=prefix).get(
            "Uploads", []
        ):
            store.abort_multipart_upload(
                Bucket=name, Key=upload["Key"], UploadId=upload["UploadId"]
            )
        for row in rows:
            store.delete_object(Bucket=name, Key=path(session, row["id"]))
        if store.list_objects_v2(Bucket=name, Prefix=prefix).get("Contents"):
            return
    except (BotoCoreError, ClientError, KeyError):
        return
    with transaction() as db:
        db.execute(
            "UPDATE recordings SET removed_at=now() WHERE session_id=%s", (session,)
        )


def owned(db, session, owner):
    a = db.execute(
        """SELECT a.* FROM attempts a JOIN candidates c ON c.id=a.candidate_id
        JOIN interviews i ON i.id=c.interview_id WHERE a.id=%s AND i.owner_id=%s""",
        (session, owner),
    ).fetchone()
    if not a:
        raise HTTPException(404, "Interview unavailable.")
    return a


@router.delete("/attempts/{session}/recording")
def delete(session: UUID, owner: Owner, tasks: BackgroundTasks):
    with transaction() as db:
        if not owned(db, session, owner)["ended_at"]:
            raise HTTPException(409, "The interview is still running.")
        db.execute(
            "UPDATE recordings SET delete_requested=coalesce(delete_requested,now()) WHERE session_id=%s",
            (session,),
        )
    tasks.add_task(remove, session)
    return {"deleting": True}


@router.post("/attempts/{session}/playback")
def authorize(session: UUID, owner: Owner, response: Response):
    with transaction() as db:
        if (
            not owned(db, session, owner)["ended_at"]
            or not db.execute(
                """SELECT 1 FROM recordings WHERE session_id=%s AND expires_at>now()
            AND delete_requested IS NULL AND removed_at IS NULL""",
                (session,),
            ).fetchone()
        ):
            raise HTTPException(404, "Recording unavailable.")
    ticket = jwt.encode(
        {
            "owner": owner,
            "aud": str(session),
            "exp": int(datetime.now(UTC).timestamp()) + 300,
        },
        os.environ["OTP_SECRET"],
        algorithm="HS256",
    )
    response.set_cookie(
        "chakra_play",
        ticket,
        path=f"/api/v1/attempts/{session}/media",
        httponly=True,
        secure=os.environ["WEB_ORIGIN"].startswith("https"),
        samesite="strict",
        max_age=300,
    )
    return {"authorized": True}


@router.get("/attempts/{session}/media/{segment}")
def media(session: UUID, segment: UUID, request: Request, download: bool = False):
    try:
        owner = jwt.decode(
            request.cookies.get("chakra_play", ""),
            os.environ["OTP_SECRET"],
            algorithms=["HS256"],
            audience=str(session),
        )["owner"]
    except (jwt.InvalidTokenError, KeyError):
        raise HTTPException(401, "Playback expired.") from None
    with transaction() as db:
        owned(db, session, owner)
        if not db.execute(
            """SELECT 1 FROM recordings r JOIN recording_segments s USING(session_id)
          WHERE session_id=%s AND s.id=%s AND s.state='complete' AND r.expires_at>now() AND r.delete_requested IS NULL AND r.removed_at IS NULL""",
            (session, segment),
        ).fetchone():
            raise HTTPException(404, "Recording unavailable.")
    ref = {"Bucket": os.environ["R2_BUCKET"], "Key": path(session, segment)}
    # Stream from private storage. Downloads must not be truncated to a playback
    # chunk. Forward a single validated byte range so seeking costs one R2 read.
    requested = request.headers.get("range")
    if requested is not None:
        match = re.fullmatch(r"bytes=([0-9]{0,19})-([0-9]{0,19})", requested)
        if (
            not match
            or not any(match.groups())
            or (all(match.groups()) and int(match[2]) < int(match[1]))
        ):
            return Response(status_code=416)
        ref["Range"] = requested
    try:
        obj = bucket().get_object(**ref)
    except ClientError as exc:
        code = exc.response["ResponseMetadata"]["HTTPStatusCode"]
        if code in (404, 416):
            raise HTTPException(code, "Recording or range unavailable.") from None
        raise HTTPException(503, "Cannot read recording. Retry shortly.") from None
    except BotoCoreError:
        raise HTTPException(503, "Cannot read recording. Retry shortly.") from None
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(obj["ContentLength"]),
        "Content-Disposition": f'attachment; filename="chakra-{segment}.mp4"'
        if download
        else "inline",
        "X-Content-Type-Options": "nosniff",
    }
    if "ContentRange" in obj:
        headers["Content-Range"] = obj["ContentRange"]
    stream = obj["Body"]
    return StreamingResponse(
        stream.iter_chunks(chunk_size=256 * 1024),
        status_code=206 if "ContentRange" in obj else 200,
        media_type="video/mp4",
        headers=headers,
        background=BackgroundTask(stream.close),
    )
