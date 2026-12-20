"""Durable source jobs and interview-scoped retrieval."""

import logging
import os
import time

import httpx
import psycopg
from botocore.exceptions import BotoCoreError, ClientError
from psycopg_pool import PoolTimeout

from database import transaction
from materials import BUCKET, MaterialError, chunks, file_key, storage

MODEL = "text-embedding-3-small"
logger = logging.getLogger(__name__)


def embed(texts):
    result = []
    for start in range(0, len(texts), 16):
        batch = texts[start : start + 16]
        response = httpx.post(
            "https://api.openai.com/v1/embeddings",
            headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
            json={"model": MODEL, "input": batch},
            timeout=30,
        )
        response.raise_for_status()
        data = sorted(response.json()["data"], key=lambda item: item["index"])
        if len(data) != len(batch) or any(
            i != item["index"] or len(item["embedding"]) != 1536
            for i, item in enumerate(data)
        ):
            raise ValueError("Incomplete embeddings")
        result.extend(str(item["embedding"]) for item in data)
    return result


def claim():
    with transaction() as db:
        return db.execute("""
        UPDATE sources SET state='running', attempts=attempts+1, lease=gen_random_uuid(),
              available_at=now()+interval '5 minutes'
        WHERE id=(SELECT s.id FROM sources s JOIN candidates c ON c.id=s.candidate_id
          JOIN interviews i ON i.id=c.interview_id WHERE i.status='Active' AND c.authorized_at IS NOT NULL
          AND s.state IN ('pending','running') AND s.available_at<=now()
          ORDER BY (s.kind='resume') DESC,s.available_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED)
        RETURNING *""").fetchone()


def process_one():
    job = claim()
    if not job:
        return False
    identity = (job["id"], job["lease"])
    try:
        parts = list(chunks(job))
        if not parts:
            raise MaterialError("No usable content. Replace the document.")
        vectors = embed([text for _, text in parts])
        with transaction() as db:
            saved = db.execute(
                """UPDATE sources SET state='ready',error=NULL,lease=NULL
                WHERE id=%s AND lease=%s AND state='running'""",
                identity,
            )
            if saved.rowcount:
                with db.cursor() as cur:
                    cur.executemany(
                        """INSERT INTO passages(source_id,position,provenance,content,model,embedding)
                        VALUES (%s,%s,%s,%s,%s,%s::vector)""",
                        [
                            (job["id"], idx, loc, text, MODEL, vectors[idx])
                            for idx, (loc, text) in enumerate(parts)
                        ],
                    )
    except Exception as exc:  # noqa: BLE001 - isolate each job and keep provider bodies private
        logger.warning("Source job failed (%s)", type(exc).__name__)
        permanent = isinstance(exc, MaterialError)
        error = (
            str(exc) if permanent else "Processing failed. Check the source and retry."
        )
        status = "failed" if permanent or job["attempts"] >= 3 else "pending"
        with transaction() as db:
            db.execute(
                """UPDATE sources SET state=%s,error=%s,lease=NULL,
              available_at=now()+%s * interval '1 second' WHERE id=%s AND lease=%s""",
                (status, error, 5 * job["attempts"], *identity),
            )
    return True


def drain(limit=300):
    for _ in range(limit):
        if not process_one():
            break


def session_context(session: str, question: str):
    """Internal handoff only. Resolve the participant from the verified session each time."""
    from invitations import digest

    lookup = """
        SELECT i.id, i.role, i.context, i.template, i.rubric, i.duration, i.mode,
               c.id AS candidate_id
        FROM registrations reg
        JOIN candidates c ON c.id=reg.candidate_id
        JOIN interviews i ON i.id=c.interview_id
        WHERE reg.digest=%s AND reg.expires_at>now() AND i.status='Active'
          AND c.verified_at IS NOT NULL
          AND ((i.mode='general' AND reg.token=i.token)
            OR (i.mode='personalized' AND reg.token=c.token AND c.authorized_at IS NOT NULL
              AND EXISTS(SELECT 1 FROM sources WHERE candidate_id=c.id AND kind='resume' AND state='ready')))
    """
    key = digest(session)
    with transaction() as db:
        setup = db.execute(lookup, (key,)).fetchone()
    if not setup:
        return None
    if setup["mode"] == "general":
        return {**setup, "background": []}
    vector = embed([question[:1600]])[0]
    with transaction() as db:
        # Recheck the session after the embedding call, including any intervening revocation.
        passages = db.execute(
            """WITH participant AS ("""
            + lookup
            + """)
          SELECT s.kind,p.content,p.provenance FROM participant
          JOIN sources s ON s.candidate_id=participant.candidate_id
          JOIN passages p ON p.source_id=s.id
          WHERE s.state='ready' AND p.model=%s
          ORDER BY p.embedding <=> %s::vector LIMIT 5""",
            (key, MODEL, vector),
        ).fetchall()
    return {**setup, "background": passages} if passages else None


def cleanup():
    # Unclaimed uploads double as a deletion queue. Keep failed deletes for the next sweep.
    with transaction() as db:
        db.execute("DELETE FROM mail_events WHERE created_at<now()-interval '1 hour'")
        db.execute("DELETE FROM challenges WHERE created_at<now()-interval '1 hour'")
        db.execute("DELETE FROM registrations WHERE expires_at<now()")
        expired = db.execute("""UPDATE interviews SET purged_at=now(),purge_at=NULL
            WHERE status='Archived' AND purge_at<=now() RETURNING id""").fetchall()
        for interview in expired:
            db.execute(
                """UPDATE candidates SET linkedin=NULL,github=NULL,authorized_at=NULL,
                token=gen_random_uuid(),verified_at=NULL WHERE interview_id=%s""",
                (interview["id"],),
            )
            db.execute(
                """DELETE FROM sources USING candidates c WHERE c.id=sources.candidate_id
                AND c.interview_id=%s""",
                (interview["id"],),
            )
        files = db.execute("""SELECT id FROM uploads WHERE (claimed OR created_at<now()-interval '1 day')
          AND NOT EXISTS(SELECT 1 FROM sources WHERE upload_id=uploads.id) LIMIT 100""").fetchall()
    for file in files:
        try:
            storage().delete_object(Bucket=BUCKET, Key=file_key(file["id"]))
        except (BotoCoreError, ClientError):
            logger.warning("Object deletion will be retried")
            continue
        with transaction() as db:
            db.execute("DELETE FROM uploads WHERE id=%s", (file["id"],))


if __name__ == "__main__":
    last = 0
    while True:
        try:
            if time.monotonic() - last > 300 or not last:
                cleanup()
                last = time.monotonic()
            if not process_one():
                time.sleep(5)
        except (OSError, psycopg.Error, PoolTimeout):
            logger.warning("Database unavailable. Retrying in 15 seconds.")
            time.sleep(15)
