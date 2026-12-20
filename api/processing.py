"""Durable source jobs and interview-scoped retrieval."""

import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from threading import Event

import httpx
import psycopg
from botocore.exceptions import BotoCoreError, ClientError
from opentelemetry import metrics
from psycopg_pool import PoolTimeout

from database import transaction
from materials import BUCKET, chunks, extract, file_key, storage
from observability import metrics_changed
from source_text import MaterialError, RateLimited, clean_text

MODEL = "text-embedding-3-small"
logger = logging.getLogger(__name__)
meter = metrics.get_meter("chakra.memory")
source_time = meter.create_histogram("chakra.memory.source.duration", unit="s")
query_time = meter.create_histogram("chakra.memory.retrieval.duration", unit="s")
embedding_time = meter.create_histogram("chakra.memory.embedding.duration", unit="s")


@lru_cache
def embedding_client() -> httpx.Client:
    # HTTPX clients pool connections and can be shared across worker threads.
    return httpx.Client(timeout=30, limits=httpx.Limits(keepalive_expiry=30))


def embed(texts):
    """Embed one batch. The worker validates the lease between batches."""
    start_time = time.monotonic()
    response = embedding_client().post(
        "https://api.openai.com/v1/embeddings",
        headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
        json={"model": MODEL, "input": texts},
    )
    embedding_time.record(time.monotonic() - start_time)
    metrics_changed.set()
    if response.status_code == 429:
        delay = response.headers.get("retry-after", "")
        raise RateLimited(int(delay) if delay.isdecimal() else 60)
    response.raise_for_status()
    data = sorted(response.json()["data"], key=lambda item: item["index"])
    if len(data) != len(texts) or any(
        i != item["index"] or len(item["embedding"]) != 1536
        for i, item in enumerate(data)
    ):
        raise ValueError("Incomplete embeddings")
    return [str(item["embedding"]) for item in data]


def pause_github(seconds: int):
    with transaction() as db:
        db.execute(
            """UPDATE github_quota
                SET retry_at=greatest(retry_at, now()+%s * interval '1 second')""",
            (seconds,),
        )


def claim():
    with transaction() as db:
        # Serialize GitHub claims across API instances and workers. This lock is
        # released at commit, before fetching anything. PDFs always remain eligible.
        gate = db.execute(
            "SELECT 1 FROM github_quota WHERE retry_at<=now() FOR UPDATE SKIP LOCKED"
        ).fetchone()
        return db.execute(
            """
        UPDATE sources SET state='running', attempts=attempts+1, lease=gen_random_uuid(),
              available_at=now()+interval '5 minutes'
        WHERE id=(SELECT s.id FROM sources s JOIN candidates c ON c.id=s.candidate_id
          JOIN interviews i ON i.id=c.interview_id WHERE i.status='Active' AND c.authorized_at IS NOT NULL
          AND (s.kind <> 'github' OR (%s AND NOT EXISTS (
            SELECT 1 FROM sources busy WHERE busy.kind='github'
            AND busy.state='running' AND busy.available_at>now())))
          AND s.state IN ('pending','running') AND s.available_at<=now()
          ORDER BY (s.kind='resume') DESC, (s.kind='profile') DESC, s.available_at
          LIMIT 1 FOR UPDATE OF i,s SKIP LOCKED)
        RETURNING *""",
            (bool(gate),),
        ).fetchone()


ACTIVE_LEASE = """
    s.id=%s AND s.lease=%s AND s.state='running' AND s.available_at>now()
    AND EXISTS (SELECT 1 FROM candidates c JOIN interviews i ON i.id=c.interview_id
        WHERE c.id=s.candidate_id AND c.authorized_at IS NOT NULL AND i.status='Active')
"""


def process_one():
    job = claim()
    if not job:
        return False
    identity = (job["id"], job["lease"])
    start = time.monotonic()
    outcome = "superseded"
    try:
        raw, warning = extract(job, on_github_limit=pause_github)
        parts = list(chunks(raw))
        if not parts:
            raise MaterialError("No usable content. Replace the document.")
        vectors = []
        for offset in range(0, len(parts), 16):
            with transaction() as db:
                if not db.execute(
                    "SELECT 1 FROM sources s WHERE " + ACTIVE_LEASE, identity
                ).fetchone():
                    return True
            vectors.extend(embed([text for _, text in parts[offset : offset + 16]]))
        with transaction() as db:
            saved = db.execute(
                "UPDATE sources s SET state='ready',error=%s,lease=NULL WHERE "
                + ACTIVE_LEASE,
                (warning, *identity),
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
                outcome = "partial" if warning else "ready"
    except Exception as exc:  # noqa: BLE001 - isolate each job and keep provider bodies private
        logger.warning("Source job failed (%s)", type(exc).__name__)
        permanent = isinstance(exc, MaterialError)
        error = (
            str(exc) if permanent else "Processing failed. Check the source and retry."
        )
        outcome = "failed" if permanent or job["attempts"] >= 3 else "pending"
        delay = 5 * job["attempts"] if outcome == "pending" else 0
        if isinstance(exc, RateLimited):
            delay = exc.seconds
            error = "Provider request limit reached. Please retry later."
        with transaction() as db:
            db.execute(
                """UPDATE sources SET state=%s,error=%s,lease=NULL,
              available_at=now()+%s * interval '1 second' WHERE id=%s AND lease=%s""",
                (outcome, error, delay, *identity),
            )
    finally:
        source_time.record(
            time.monotonic() - start, {"source": job["kind"], "outcome": outcome}
        )
        metrics_changed.set()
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
    return _retrieve(lookup, digest(session), question)


def attempt_context(session, lease, question):
    # Live attempts remain valid through recruiter Pause but never through archive.
    lookup = """
        SELECT a.candidate_id, a.snapshot->>'mode' AS mode,a.snapshot->>'role' AS role
        FROM attempts a JOIN candidates c ON c.id=a.candidate_id
        JOIN interviews i ON i.id=c.interview_id WHERE a.id=%s AND a.lease=%s
          AND a.lease_until>now() AND a.ended_at IS NULL AND (a.deadline IS NULL OR a.deadline>now())
          AND i.status IN ('Active','Paused') AND c.verified_at IS NOT NULL
          AND ((a.snapshot->>'mode'='general' AND a.invitation=i.token) OR
            (a.snapshot->>'mode'='personalized' AND a.invitation=c.token AND c.authorized_at IS NOT NULL
              AND EXISTS(SELECT 1 FROM sources WHERE candidate_id=c.id AND kind='resume' AND state='ready')))
    """
    return _retrieve(lookup, (session, lease), question)


def _retrieve(lookup, key, question):
    params = key if isinstance(key, tuple) else (key,)
    with transaction() as db:
        setup = db.execute(lookup, params).fetchone()
    if not setup:
        return None
    if setup["mode"] == "general":
        return {**setup, "background": []}

    query = clean_text(question[:1600]) or setup["role"]
    start = time.monotonic()
    try:
        vector = embed([query])[0]
    except (
        httpx.HTTPError,
        TimeoutError,
        RateLimited,
        ValueError,
        KeyError,
        IndexError,
    ):
        # The caller can continue with the rubric when the provider is down.
        vector = None

    # Revalidate the session in the same snapshot as the search. A valid session
    # with no passages is distinct from one revoked during the provider call.
    with transaction() as db:
        current = db.execute(
            """WITH participant AS ("""
            + lookup
            + """)
            SELECT participant.*, COALESCE((
              SELECT jsonb_agg(ranked ORDER BY similarity DESC, kind, provenance)
              FROM (SELECT * FROM (
                SELECT DISTINCT ON (p.content) s.kind, p.content, p.provenance,
                       1 - (p.embedding <=> %s::vector) AS similarity
                FROM sources s JOIN passages p ON p.source_id=s.id
                WHERE s.candidate_id=participant.candidate_id AND s.state='ready'
                  AND p.model=%s AND %s
                ORDER BY p.content, s.kind, p.position
              ) unique_text ORDER BY similarity DESC, kind, provenance LIMIT 5) ranked
            ),'[]') AS background FROM participant""",
            (*params, vector, MODEL, vector is not None),
        ).fetchone()
    query_time.record(time.monotonic() - start)
    metrics_changed.set()
    if not current:
        return None
    current["retrieval"] = "ready" if vector else "unavailable"
    return current


def cleanup():
    # Unclaimed uploads double as a deletion queue. Keep failed deletes for the next sweep.
    with transaction() as db:
        db.execute("DELETE FROM mail_events WHERE created_at<now()-interval '1 hour'")
        db.execute("DELETE FROM challenges WHERE created_at<now()-interval '1 hour'")
        db.execute("DELETE FROM registrations WHERE expires_at<now()")
        expired = db.execute("""UPDATE interviews SET purged_at=now(),purge_at=NULL
            WHERE status='Archived' AND purge_at<=now() RETURNING id""").fetchall()
        for interview in expired:
            # Preserve the object deletion queue until R2 confirms removal.
            db.execute(
                """UPDATE recordings SET delete_requested=coalesce(delete_requested,now())
                FROM attempts a JOIN candidates c ON c.id=a.candidate_id
                WHERE session_id=a.id AND c.interview_id=%s""",
                (interview["id"],),
            )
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
        db.execute("""DELETE FROM attempts a USING candidates c, interviews i WHERE
            a.candidate_id=c.id AND c.interview_id=i.id AND i.purged_at IS NOT NULL
            AND a.created_at<i.purged_at AND NOT EXISTS(SELECT 1 FROM recordings r
              WHERE r.session_id=a.id AND r.removed_at IS NULL)""")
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


def worker(stop: Event):
    while not stop.is_set():
        try:
            if not process_one():
                stop.wait(1)
        except (OSError, psycopg.Error, PoolTimeout):
            logger.warning("Database unavailable. Retrying in 15 seconds.")
            stop.wait(15)


def run_worker():
    import attempts

    stop = Event()
    with ThreadPoolExecutor(max_workers=3) as executor:
        tasks = [executor.submit(worker, stop) for _ in range(3)]
        try:
            while True:
                for task in tasks:
                    if task.done():
                        task.result()
                try:
                    attempts.maintain()
                    cleanup()
                except (OSError, psycopg.Error, PoolTimeout):
                    logger.warning("Cleanup unavailable. Retrying on the next sweep.")
                stop.wait(10)
        finally:
            stop.set()


if __name__ == "__main__":
    run_worker()
