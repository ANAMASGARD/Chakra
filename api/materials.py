"""Private storage, bounded imports and candidate text extraction."""

import os
import re
from functools import lru_cache
from io import BytesIO
from urllib.parse import parse_qs, urljoin, urlsplit
from uuid import uuid4

import boto3
import httpx
from botocore.config import Config
from fastapi import APIRouter, HTTPException, UploadFile
from pypdf import PdfReader

from database import transaction
from security import Owner

router = APIRouter()
LIMIT = 4 * 1024 * 1024
BUCKET = "uploads"


class MaterialError(Exception):
    """A safe, actionable message for the recruiter."""


@lru_cache
def storage():
    # On Vercel the ordinary AWS variables can identify the function runtime.
    options = {}
    if os.getenv("CHAKRA_AWS_ENDPOINT_URL_S3") or os.getenv("VERCEL"):
        options = {
            "endpoint_url": os.environ["CHAKRA_AWS_ENDPOINT_URL_S3"],
            "aws_access_key_id": os.environ["CHAKRA_AWS_ACCESS_KEY_ID"],
            "aws_secret_access_key": os.environ["CHAKRA_AWS_SECRET_ACCESS_KEY"],
            "region_name": os.environ["CHAKRA_AWS_REGION"],
        }
    return boto3.client(
        "s3",
        **options,
        config=Config(connect_timeout=5, read_timeout=15, retries={"max_attempts": 2}),
    )


def file_key(file_id):
    return f"interviews/{file_id}.pdf"


def validate_pdf(data):
    if len(data) > LIMIT or not data.startswith(b"%PDF-"):
        raise MaterialError(
            "Provide a PDF up to 4 MB. For private links, upload the file directly."
        )
    return data


@router.post("/uploads")
def upload(owner: Owner, file: UploadFile):
    try:
        data = validate_pdf(file.file.read(LIMIT + 1))
    except MaterialError as exc:
        raise HTTPException(422, str(exc)) from None
    key = uuid4()
    with transaction() as db:
        db.execute("INSERT INTO uploads(id,owner_id) VALUES (%s,%s)", (key, owner))
    storage().put_object(
        Bucket=BUCKET, Key=file_key(key), Body=data, ContentType="application/pdf"
    )
    return {"id": key}


def allowed_document(url: str):
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    return (
        parsed.scheme == "https"
        and parsed.username is None
        and parsed.port in (None, 443)
        and "\\" not in url
        and (
            host
            in (
                "drive.google.com",
                "drive.usercontent.google.com",
                "docs.google.com",
                "1drv.ms",
                "onedrive.live.com",
                "api.onedrive.com",
            )
            or host.endswith(
                (
                    ".sharepoint.com",
                    ".files.1drv.com",
                    ".files.1drvusercontent.com",
                    ".googleusercontent.com",
                )
            )
        )
    )


def document_url(url):
    parsed = urlsplit(url)
    if parsed.hostname == "drive.google.com":
        match = re.search(r"/d/([\w-]+)", parsed.path)
        fid = match[1] if match else parse_qs(parsed.query).get("id", [""])[0]
        if re.fullmatch(r"[\w-]+", fid):
            return f"https://drive.usercontent.google.com/download?id={fid}&export=download&confirm=t"
    if parsed.hostname == "onedrive.live.com" or (parsed.hostname or "").endswith(
        ".sharepoint.com"
    ):
        return url.split("#")[0] + ("&" if parsed.query else "?") + "download=1"
    return url


def download(url):
    # Never attach credentials to a form URL. Check each redirect independently.
    url = document_url(url)
    for _ in range(5):
        if not allowed_document(url):
            break
        with httpx.stream(
            "GET",
            url,
            follow_redirects=False,
            timeout=12,
            headers={"Accept-Encoding": "identity"},
        ) as response:
            if response.is_redirect:
                url = urljoin(url, response.headers.get("location", ""))
                continue
            if response.status_code != 200:
                break
            data = bytearray()
            for part in response.iter_bytes(65536):
                data.extend(part)
                if len(data) > LIMIT:
                    break
            return validate_pdf(bytes(data))
    raise MaterialError("Cannot read that link. Upload the PDF directly.")


def pdf_text(source):
    if source["upload_id"]:
        response = storage().get_object(
            Bucket=BUCKET, Key=file_key(source["upload_id"])
        )
        data = validate_pdf(response["Body"].read(LIMIT + 1))
    else:
        data = download(source["url"])
    try:
        reader = PdfReader(BytesIO(data))
        if reader.is_encrypted or len(reader.pages) > 30:
            raise MaterialError("Use an unlocked PDF with up to 30 pages.")
        pages = []
        for i, page in enumerate(reader.pages):
            text = page.extract_text()
            if text.strip():
                pages.append((f"Page {i + 1}", text[:12000]))
    except MaterialError:
        raise
    except Exception:  # noqa: BLE001 - convert parser exceptions into a safe error
        raise MaterialError("Cannot read this document. Replace the PDF.") from None
    if not pages:
        raise MaterialError("No readable text. Upload a text-based PDF.")
    return pages


def github_text(url):
    user = urlsplit(url).path.strip("/")
    response = httpx.get(
        f"https://api.github.com/users/{user}/repos",
        params={"type": "owner", "sort": "updated", "per_page": 30},
        timeout=12,
    )
    if response.status_code == 404:
        raise MaterialError("GitHub account unavailable.")
    response.raise_for_status()
    repos = [
        (
            repo["full_name"],
            " ".join(
                filter(None, [repo["name"], repo["language"], repo["description"]])
            ),
        )
        for repo in response.json()
        if not repo["fork"]
    ]
    if not repos:
        raise MaterialError("No public GitHub projects found.")
    return repos


def chunks(source):
    parts = (
        github_text(source["url"]) if source["kind"] == "github" else pdf_text(source)
    )
    seen = set()
    for location, text in parts:
        text = re.sub(r"\S+@\S+|\+?\d[\d ().-]{8,}\d", " ", text.replace("\x00", ""))
        clean = " ".join(text.split())
        for start in range(0, len(clean), 1450):
            segment = clean[start : start + 1600].strip()
            if segment and segment not in seen:
                seen.add(segment)
                yield location, segment
                if len(seen) >= 64:
                    return
            if start + 1600 >= len(clean):
                break
