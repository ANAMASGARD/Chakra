import hashlib
import re
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
)

from database import transaction
from materials import allowed_document
from processing import drain
from security import Owner

router = APIRouter()


class Model(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Document(Model):
    upload: UUID | None = None
    url: str = Field(default="", max_length=2048)

    def model_post_init(self, context):
        if bool(self.upload) == bool(self.url) or (
            self.url and not allowed_document(self.url)
        ):
            raise ValueError("Choose a PDF or a Google Drive or OneDrive link.")


class Person(Model):
    name: str = Field(min_length=1, max_length=120, pattern=r"^[^\r\n]+$")
    email: EmailStr
    resume: Document
    profile: Document | None = None
    github: str = Field(default="", max_length=100)
    # V1 requests must retain their original serialized fingerprint on retry.
    authorizationVersion: Literal[1, 2] = Field(default=1, exclude_if=lambda v: v == 1)
    linkedin: str = Field(default="", max_length=500)
    authorized: Literal[True]

    @field_validator("github")
    @classmethod
    def github_valid(cls, url):
        if url and not re.fullmatch(r"https://github\.com/[a-zA-Z0-9-]{1,39}/?", url):
            raise ValueError("Invalid GitHub profile.")
        return url

    @field_validator("linkedin")
    @classmethod
    def linkedin_valid(cls, url):
        if url and not re.fullmatch(
            r"https://(?:[a-z]{2,3}\.)?linkedin\.com/in/[a-zA-Z0-9_-]{1,150}/?(?:\?[^#\s]*)?",
            url,
        ):
            raise ValueError("Invalid LinkedIn profile.")
        return url.split("?")[0]


People = Annotated[list[Person], Field(max_length=100)]


class Setup(Model):
    id: UUID
    role: str = Field(min_length=1, max_length=80, pattern=r"^[^\r\n]+$")
    mode: Literal["general", "personalized"]
    duration: int = Field(ge=3, le=60, strict=True)
    rubric: str = Field(max_length=15000)
    context: str = Field(default="", max_length=2000)
    template: str = Field(default="", max_length=30000)
    pinned: bool = False
    revision: int = 0
    status: Literal["Draft", "Active", "Paused", "Archived"]
    people: People = []


class Save(Model):
    requestId: UUID
    interview: Setup


def attach(db, owner, candidate, kind, doc, version):
    if doc.upload:
        taken = db.execute(
            """UPDATE uploads SET claimed=true WHERE id=%s AND owner_id=%s
            AND NOT claimed AND created_at>now()-interval '1 day'""",
            (doc.upload, owner),
        )
        if not taken.rowcount:
            raise HTTPException(422, "Select the file again.")
    db.execute(
        """INSERT INTO sources(candidate_id,kind,upload_id,url,authorization_version)
        VALUES (%s,%s,%s,%s,%s)""",
        (candidate, kind, doc.upload, doc.url or None, version),
    )


def add_people(db, owner, i):
    for index, person in enumerate(i.people, 1):
        row = db.execute(
            """INSERT INTO candidates (interview_id,name,email,linkedin,github,authorized_at)
            VALUES (%s,%s,%s,%s,%s,now()) ON CONFLICT (interview_id,email) DO UPDATE SET
            name=excluded.name,linkedin=excluded.linkedin,github=excluded.github,
            token=gen_random_uuid(),authorized_at=now(),created_at=now()
            WHERE candidates.authorized_at IS NULL RETURNING id""",
            (
                i.id,
                person.name,
                person.email.lower(),
                person.linkedin or None,
                person.github or None,
            ),
        ).fetchone()
        if not row:
            raise HTTPException(
                409, f"Candidate {index} already exists for this interview."
            )
        attach(
            db, owner, row["id"], "resume", person.resume, person.authorizationVersion
        )
        if person.profile:
            attach(
                db,
                owner,
                row["id"],
                "profile",
                person.profile,
                person.authorizationVersion,
            )
        if person.github:
            db.execute(
                """INSERT INTO sources(candidate_id,kind,url,authorization_version)
                VALUES (%s,'github',%s,%s)""",
                (row["id"], person.github, person.authorizationVersion),
            )


@router.post("/interviews")
def save(owner: Owner, payload: Save, tasks: BackgroundTasks):
    i = payload.interview
    digest = hashlib.sha256(i.model_dump_json().encode()).hexdigest()
    with transaction() as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (str(i.id),))
        previous = db.execute(
            "SELECT fingerprint FROM requests WHERE owner_id=%s AND request_id=%s",
            (owner, payload.requestId),
        ).fetchone()
        if previous:
            if previous["fingerprint"] != digest:
                raise HTTPException(409, "Refresh before retrying this change.")
            return {"id": i.id}
        old = db.execute(
            "SELECT *,purge_at<=now() AS due FROM interviews WHERE id=%s FOR UPDATE",
            (i.id,),
        ).fetchone()
        if old and old["owner_id"] != owner:
            raise HTTPException(404, "Interview unavailable.")
        if (old["revision"] if old else 0) != i.revision:
            raise HTTPException(409, "This interview changed. Refresh and try again.")
        if old and old["due"]:
            raise HTTPException(
                409, "Archived files are being removed. Try again shortly."
            )
        if (
            old
            and old["mode"] != i.mode
            and (
                old["status"] != "Draft"
                or db.execute(
                    "SELECT 1 FROM candidates WHERE interview_id=%s", (i.id,)
                ).fetchone()
            )
        ):
            raise HTTPException(409, "Duplicate the interview to change its type.")
        if old and old["status"] == "Archived" and i.status != "Draft":
            raise HTTPException(409, "Restore the interview first.")
        if i.status in ("Active", "Paused") and not i.rubric:
            raise HTTPException(422, "Add an evaluation rubric.")
        if i.people and (i.mode != "personalized" or i.status != "Active"):
            raise HTTPException(
                422, "Only active personalized interviews accept résumés."
            )
        if (
            i.status == "Active"
            and i.mode == "personalized"
            and not i.people
            and not db.execute(
                "SELECT 1 FROM candidates WHERE interview_id=%s AND authorized_at IS NOT NULL",
                (i.id,),
            ).fetchone()
        ):
            raise HTTPException(422, "Add a candidate with a résumé.")
        db.execute(
            """INSERT INTO interviews AS existing
            (id,owner_id,mode,role,context,duration,rubric,template,pinned,status)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT (id) DO UPDATE SET role=excluded.role,context=excluded.context,mode=excluded.mode,
            duration=excluded.duration,rubric=excluded.rubric,template=excluded.template,
            pinned=excluded.pinned,status=excluded.status,updated_at=now(),revision=existing.revision+1,
            purge_at=CASE WHEN excluded.status='Archived' THEN now()+interval '30 days' END,
            token=CASE WHEN excluded.status='Archived' THEN gen_random_uuid() ELSE existing.token END
            """,
            (
                i.id,
                owner,
                i.mode,
                i.role,
                i.context,
                i.duration,
                i.rubric,
                i.template,
                i.pinned,
                i.status,
            ),
        )
        if i.status != "Active":
            db.execute(
                """UPDATE sources s SET state='pending',lease=NULL,available_at=now(),
                attempts=greatest(0,attempts-1) FROM candidates c
                WHERE s.candidate_id=c.id AND c.interview_id=%s AND s.state='running'""",
                (i.id,),
            )
        if i.status == "Archived":
            from attempts import finalize, finish

            for active in db.execute(
                """SELECT a.id FROM attempts a JOIN candidates c
                ON a.candidate_id=c.id WHERE c.interview_id=%s AND (a.ended_at IS NULL OR a.lease_until IS NOT NULL) FOR UPDATE OF a""",
                (i.id,),
            ).fetchall():
                if finish(db, active["id"], "revoked"):
                    tasks.add_task(finalize, active["id"])
            db.execute(
                "UPDATE candidates SET token=gen_random_uuid() WHERE interview_id=%s",
                (i.id,),
            )
        if i.people:
            add_people(db, owner, i)
        db.execute(
            "INSERT INTO requests VALUES (%s,%s,%s,%s)",
            (owner, payload.requestId, digest, i.id),
        )
    if i.people or (i.mode == "personalized" and i.status == "Active"):
        tasks.add_task(drain)
    return {"id": i.id}


@router.get("/workspace")
def workspace(owner: Owner):
    with transaction() as db:
        roles = db.execute(
            """SELECT id,role,mode,context,duration,rubric,template,pinned,status,revision,
            CASE WHEN mode='general' AND status='Active' THEN token END AS token
            FROM interviews WHERE owner_id=%s ORDER BY updated_at DESC""",
            (owner,),
        ).fetchall()
        people = db.execute(
            """SELECT c.id,c.name,c.email,c.linkedin,c.github,c.interview_id AS "interviewId",
            c.created_at AS "invitedAt", CASE WHEN i.mode='general' THEN 'Careers' ELSE 'Referral' END AS source,
            CASE WHEN i.mode='personalized' AND r.state='ready' AND i.status='Active' THEN c.token END AS token,
            a.id AS "attemptId", a.ended_at AS "completedAt", CASE WHEN a.ended_at IS NOT NULL AND a.lease_until>now() THEN 'finalizing'
                 ELSE j.state END AS "reportState",
            coalesce(w.camera,false) AS "waiveCamera",coalesce(w.fullscreen,false) AS "waiveFullscreen",
            ceil(extract(epoch FROM (a.ended_at-a.started_at))/60)::int AS minutes,
            CASE WHEN rep.score IS NOT NULL THEN jsonb_build_object('score',rep.score,'insight','Open the report to inspect the evidence.') END AS evaluation,
            CASE WHEN d.choice IS NOT NULL THEN d.choice
            WHEN a.ended_at IS NOT NULL AND a.lease_until>now() THEN 'In progress'
            WHEN a.ended_at IS NOT NULL AND j.state IS NULL THEN 'Incomplete'
            WHEN a.ended_at IS NOT NULL THEN 'Review needed'
            WHEN a.id IS NOT NULL THEN 'In progress'
            WHEN i.mode='personalized' AND c.authorized_at IS NULL THEN 'Expired'
            WHEN r.state='failed' THEN 'Needs attention'
            WHEN r.state IN ('pending','running') THEN 'Processing'
            WHEN c.verified_at IS NOT NULL THEN 'Registered' ELSE 'Ready' END AS status,
            (SELECT jsonb_agg(jsonb_build_object('kind',s.kind,'state',
                CASE WHEN s.kind='github' AND s.state='pending' AND
                  (SELECT retry_at>now() FROM github_quota) THEN 'waiting'
                ELSE s.state END,'error',s.error) ORDER BY s.kind)
            FROM sources s WHERE s.candidate_id=c.id) AS materials
            FROM candidates c JOIN interviews i ON c.interview_id=i.id
            LEFT JOIN sources r ON r.candidate_id=c.id AND r.kind='resume'
            LEFT JOIN accommodations w ON w.candidate_id=c.id
            LEFT JOIN LATERAL (SELECT * FROM attempts WHERE candidate_id=c.id ORDER BY created_at DESC LIMIT 1) a ON true
            LEFT JOIN evaluation_jobs j ON j.session_id=a.id
            LEFT JOIN reports rep ON rep.session_id=a.id
            LEFT JOIN decisions d ON d.session_id=a.id
            WHERE i.owner_id=%s ORDER BY c.created_at DESC, c.id""",
            (owner,),
        ).fetchall()
    return {"interviews": roles, "candidates": people}


class Repair(Model):
    kind: Literal["resume", "profile", "github"]
    replacement: Document | None = None
    authorized: bool = False


@router.post("/candidates/{candidate}/retry")
def retry(candidate: UUID, body: Repair, owner: Owner, tasks: BackgroundTasks):
    with transaction() as db:
        person = db.execute(
            """SELECT c.linkedin, r.authorization_version FROM candidates c
            JOIN interviews i ON i.id=c.interview_id
            JOIN sources r ON r.candidate_id=c.id AND r.kind='resume'
            WHERE c.id=%s AND i.owner_id=%s AND i.status='Active'
              AND c.authorized_at IS NOT NULL FOR UPDATE OF i,c""",
            (candidate, owner),
        ).fetchone()
        if not person:
            raise HTTPException(409, "Source unavailable.")
        row = db.execute(
            """SELECT id, state='failed' AND available_at<=now() AS retryable
            FROM sources WHERE candidate_id=%s AND kind=%s FOR UPDATE""",
            (candidate, body.kind),
        ).fetchone()
        add_pdf = body.kind == "profile" and person["linkedin"] and body.replacement
        if (row and not row["retryable"]) or (not row and not add_pdf):
            raise HTTPException(409, "Source unavailable or still waiting to retry.")
        if body.replacement:
            if not body.authorized or body.kind not in ("resume", "profile"):
                raise HTTPException(422, "Confirm your authorization.")
            if row:
                db.execute("DELETE FROM sources WHERE id=%s", (row["id"],))
            attach(
                db,
                owner,
                candidate,
                body.kind,
                body.replacement,
                person["authorization_version"],
            )
            db.execute(
                "UPDATE candidates SET authorized_at=now() WHERE id=%s", (candidate,)
            )
        else:
            db.execute(
                "UPDATE sources SET attempts=0,available_at=now(),state='pending',error=NULL WHERE id=%s",
                (row["id"],),
            )
    tasks.add_task(drain)
    return {"queued": True}
