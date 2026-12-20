import base64
import hashlib
import hmac
import logging
import os
import secrets
import time
from html import escape
from pathlib import Path
from uuid import UUID, uuid4

import resend
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import EmailStr, Field
from resend.exceptions import ResendError

from database import transaction
from interviews import Model
from security import Owner

router = APIRouter()
COOKIE = "chakra_candidate"


def digest(value):
    return hmac.new(
        os.environ["OTP_SECRET"].encode(), value.encode(), hashlib.sha256
    ).hexdigest()


def branded_email(subject, body, variables):
    # Embed the mark so the recipient never needs access to a local web server.
    logo = Path(__file__).with_name("chakra.png").read_bytes()
    message = escape(body).replace("\n", "<br>")
    if "INVITE_URL" in variables:
        url = escape(variables["INVITE_URL"])
        message = message.replace(
            url,
            f'<a style="color:#3331a5;font-weight:bold" href="{url}">Open interview</a>',
        )
    elif "LOGIN_CODE" in variables:
        code = escape(variables["LOGIN_CODE"])
        message = message.replace(
            code,
            f'<strong style="font-size:22px;letter-spacing:3px">{code}</strong>',
            1,
        )
    return {
        "html": f"""
        <div style="max-width:520px;margin:auto;font:16px/1.6 Arial,sans-serif;color:#171939">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td bgcolor="#171939" style="border-radius:10px;padding:5px">
                <img src="cid:chakra-logo" width="32" height="32" alt="" style="display:block">
              </td>
              <td style="padding-left:9px;font-size:28px;font-weight:bold;letter-spacing:-1px">chakra</td>
            </tr>
          </table>
          <h1 style="font-size:22px;margin:24px 0 12px">{escape(subject)}</h1>
          <p>{message}</p>
        </div>""",
        "text": body,
        "attachments": [
            {
                "filename": "chakra.png",
                "content_id": "chakra-logo",
                "content": base64.b64encode(logo).decode("ascii"),
            }
        ],
    }


def send_email(to, subject, body, key, template=None, variables=None):
    sender = os.getenv("RESEND_FROM")
    secret = os.getenv("RESEND_API_KEY")
    if not sender or not secret:
        raise HTTPException(
            503, "Email delivery is not configured. Contact the recruiter."
        )
    resend.api_key = secret
    params = {"from": sender, "to": [to], "subject": subject}
    if template:
        params["template"] = {"id": template, "variables": variables or {}}
    else:
        params.update(branded_email(subject, body, variables or {}))
    for attempt in range(3):
        try:
            result = resend.Emails.send(params, {"idempotency_key": str(key)})
            logging.getLogger(__name__).info("Resend accepted message %s", result["id"])
            return
        except ResendError as exc:
            if attempt == 2 or (
                str(exc.code) != "429" and not str(exc.code).startswith("5")
            ):
                break
            delay = 2**attempt
            wait = {k.lower(): v for k, v in exc.headers.items()}.get("retry-after", "")
            if wait.isdigit():
                delay = max(delay, int(wait))
            if delay > 10:
                break
            time.sleep(delay)
    raise HTTPException(
        503, "Email delivery failed. Check the sender configuration and try again."
    )


def resolve(db, token):
    row = db.execute(
        """SELECT i.id,i.role,i.duration,i.mode,i.owner_id,c.id AS candidate,c.name,c.email
      FROM interviews i LEFT JOIN candidates c ON i.id=c.interview_id AND c.token=%s
      WHERE i.status='Active' AND ((i.mode='general' AND i.token=%s)
        OR (i.mode='personalized' AND c.id IS NOT NULL AND EXISTS
          (SELECT 1 FROM sources s WHERE s.candidate_id=c.id AND s.kind='resume' AND s.state='ready')))
      FOR SHARE OF i""",
        (token, token),
    ).fetchone()
    if not row:
        raise HTTPException(
            404, "This link is unavailable. Ask the recruiter for a current invitation."
        )
    return row


class Invite(Model):
    token: UUID


class Send(Invite):
    email: EmailStr | None = None
    requestId: UUID


@router.post("/send")
def send(payload: Send, owner: Owner):
    with transaction() as db:
        role = resolve(db, payload.token)
        if role["owner_id"] != owner:
            raise HTTPException(404, "Interview unavailable.")
        recipient = role["email"] or payload.email
        if not recipient:
            raise HTTPException(422, "Enter an email address.")
        # Use a trusted deployment origin, never an origin provided by a form.
        origin = os.environ["WEB_ORIGIN"].split(",")[0].rstrip("/")
        link = f"{origin}/invite#{payload.token}"
        throttle(db, "send:" + owner, digest(recipient.lower()), 30, 5)
        send_email(
            recipient,
            "Your Chakra interview invitation",
            f"You’re invited to a {role['duration']}-minute AI interview for {role['role']}.\n\n"
            f"Verify your email to begin your interview:\n{link}\n\n"
            "Review consent and test your devices before starting. You can choose transcription without recording.",
            payload.requestId,
            os.getenv("RESEND_INVITE_TEMPLATE"),
            {
                "ROLE_TITLE": role["role"],
                "MINUTES": str(role["duration"]),
                "INVITE_URL": link,
            },
        )
    return {"sent": True}


@router.post("/public/resolve")
def preview(payload: Invite):
    with transaction() as db:
        role = resolve(db, payload.token)
        return {k: role[k] for k in ("role", "duration", "mode")}


def throttle(db, bucket, target, limit, per_target):
    for scope, maximum in ((bucket, limit), (target, per_target)):
        key = digest(scope)
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (key,))
        count = db.execute(
            """SELECT count(*) AS n FROM mail_events WHERE bucket=%s
             AND created_at>now()-interval '1 hour'""",
            (key,),
        ).fetchone()["n"]
        if count >= maximum:
            raise HTTPException(429, "Too many emails. Please try again later.")
        db.execute("INSERT INTO mail_events(bucket) VALUES (%s)", (key,))


class RequestCode(Invite):
    email: EmailStr | None = None
    name: str = Field(default="", max_length=120)


@router.post("/public/request")
def request_code(payload: RequestCode, request: Request):
    with transaction() as db:
        role = resolve(db, payload.token)
        name = role["name"] or payload.name
        recipient = (role["email"] or payload.email or "").lower()
        if not name or not recipient:
            raise HTTPException(422, "Enter your name and email.")
        ip = request.client.host if request.client else "unknown"
        if os.getenv("TRUST_PROXY") == "1":
            ip = request.headers.get("x-forwarded-for", ip).split(",")[-1].strip()
        throttle(db, "otp:" + ip, "recipient:" + recipient, 120, 10)
        if db.execute(
            """SELECT 1 FROM challenges WHERE recipient=%s AND token=%s
            AND created_at>now()-interval '60 seconds'""",
            (recipient, payload.token),
        ).fetchone():
            raise HTTPException(429, "Wait a minute before requesting a new code.")
        db.execute(
            "UPDATE challenges SET consumed=true WHERE token=%s AND recipient=%s",
            (payload.token, recipient),
        )
        challenge = uuid4()
        code = f"{secrets.randbelow(1000000):06d}"
        db.execute(
            """INSERT INTO challenges(id,token,recipient,name,digest,ip_digest)
            VALUES (%s,%s,%s,%s,%s,%s)""",
            (
                challenge,
                payload.token,
                recipient,
                name,
                digest(f"{challenge}:{code}"),
                digest(ip),
            ),
        )
        send_email(
            recipient,
            "Verify your email for Chakra",
            f"Your Chakra code is {code}. It expires in 10 minutes. Do not share it. "
            "If you did not request a code, ignore this email.",
            challenge,
            os.getenv("RESEND_OTP_TEMPLATE"),
            {"LOGIN_CODE": code},
        )
    return {"challenge": challenge}


class Verify(Invite):
    challenge: UUID
    code: str = Field(pattern=r"^[0-9]{6}$")


@router.post("/public/verify")
def verify(payload: Verify, response: Response):
    session = secrets.token_urlsafe(32)
    with transaction() as db:
        role = resolve(db, payload.token)
        challenge = db.execute(
            """UPDATE challenges SET tries=tries+1
            WHERE id=%s AND token=%s AND NOT consumed AND created_at>now()-interval '10 minutes'
            AND tries<5 RETURNING *""",
            (payload.challenge, payload.token),
        ).fetchone()
        valid = challenge and hmac.compare_digest(
            challenge["digest"], digest(f"{payload.challenge}:{payload.code}")
        )
        if valid:
            db.execute(
                "UPDATE challenges SET consumed=true WHERE id=%s", (payload.challenge,)
            )
            if role["candidate"]:
                candidate = role["candidate"]
                db.execute(
                    "UPDATE candidates SET verified_at=now() WHERE id=%s", (candidate,)
                )
            else:
                candidate = db.execute(
                    """INSERT INTO candidates(interview_id,name,email,verified_at)
                    VALUES (%s,%s,%s,now()) ON CONFLICT (interview_id,email)
                    DO UPDATE SET verified_at=now() RETURNING id""",
                    (role["id"], challenge["name"], challenge["recipient"]),
                ).fetchone()["id"]
            db.execute(
                """INSERT INTO registrations(digest,candidate_id,token,expires_at)
                VALUES (%s,%s,%s,now()+interval '1 hour')""",
                (digest(session), candidate, payload.token),
            )
    # Commit unsuccessful attempt counters before raising.
    if not valid:
        raise HTTPException(
            400, "Incorrect or expired code. Try again or request a new code."
        )
    response.set_cookie(
        COOKIE,
        session,
        httponly=True,
        samesite="lax",
        path="/api/v1/public",
        secure=os.environ["WEB_ORIGIN"].startswith("https://"),
        max_age=3600,
    )
    return {"registered": True}


@router.post("/public/registration")
def registration(payload: Invite, request: Request):
    with transaction() as db:
        resolve(db, payload.token)
        active = db.execute(
            """SELECT 1 FROM registrations WHERE digest=%s AND token=%s AND expires_at>now()""",
            (digest(request.cookies.get(COOKIE, "")), payload.token),
        ).fetchone()
    return {"registered": bool(active)}
