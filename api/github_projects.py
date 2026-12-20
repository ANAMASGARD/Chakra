"""Bounded, read-only GitHub context. Never fetch URLs from repository content."""

import base64
import json
import os
import re
import time
from email.utils import parsedate_to_datetime
from pathlib import PurePosixPath

import httpx

from source_text import MaterialError, RateLimited, clean_text

LICENSES = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD"}
EXTENSIONS = {
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".go",
    ".java",
    ".rs",
    ".cpp",
    ".c",
    ".cs",
    ".rb",
    ".swift",
    ".kt",
    ".scala",
    ".sql",
}
EXCLUDE = re.compile(
    r"(?i)(?:^|/)(?:vendor|dist|build|node_modules|generated|third_party)/|(?:\.min\.|generated|secret|credential|password|config|\.env)"
)
PARTIAL = "Some GitHub details were unavailable. Available project context is ready."


class DetailBudgetSpent(Exception):
    """Reserve the last requests in the window for other candidate summaries."""


def _delay(headers) -> int:
    delay = 0
    retry = headers.get("retry-after", "")
    if retry.isdecimal():
        delay = int(retry)
    elif retry:
        try:
            delay = int(parsedate_to_datetime(retry).timestamp() - time.time()) + 1
        except (ValueError, TypeError, OverflowError):
            pass
    reset = headers.get("x-ratelimit-reset", "")
    if reset.isdecimal() and headers.get("x-ratelimit-remaining") == "0":
        delay = max(delay, int(reset) - int(time.time()) + 1)
    return delay if delay > 0 else 60


def _get(client, path, **params):
    with client.stream("GET", path, params=params) as response:
        response.raise_for_status()
        data = bytearray()
        for chunk in response.iter_bytes(65536):
            data.extend(chunk)
            if len(data) > 1024 * 1024:
                raise ValueError("GitHub response too large")
        return json.loads(data)


def _excerpt(files):
    for file in files:
        name = file["filename"]
        path = PurePosixPath(name)
        if path.suffix not in EXTENSIONS or EXCLUDE.search(name) or len(name) > 180:
            continue
        patch = file.get("patch", "")
        if "PRIVATE KEY" in patch:
            continue
        lines = [
            line[1:]
            for line in patch.splitlines()
            if line.startswith("+") and len(line) < 300
        ]
        code = clean_text("\n".join(lines[:30]))[:1000]
        if code:
            return name, code
    return None


def _details(client, user, repo, parts):
    name = repo["name"]
    full = f"{user}/{name}"
    root = f"/repos/{full}"
    license_id = (repo.get("license") or {}).get("spdx_id")
    languages = _get(client, root + "/languages")
    if languages:
        parts.append(
            (
                f"{full} · languages",
                f"{name} languages include {', '.join(list(languages)[:8])}.",
            )
        )

    commits = _get(client, root + "/commits", author=user, per_page=4)
    revisions = []
    for commit in commits:
        if (commit.get("author") or {}).get("login", "").lower() != user.lower():
            continue
        sha = commit["sha"]
        if re.fullmatch("[a-f0-9]{40}", sha):
            revisions.append(sha)
            title = commit["commit"]["message"].partition("\n")[0][:220]
            parts.append(
                (
                    f"{full}@{sha} · commit",
                    f"{name} commit attributed to {user}: {title}",
                )
            )

    if license_id not in LICENSES:
        return
    try:
        readme = _get(client, root + "/readme")
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code != 404:
            raise
    else:
        if readme.get("encoding") == "base64":
            content = base64.b64decode(readme["content"]).decode()
            parts.append(
                (
                    f"{full} · {readme['path']} · blob {readme['sha']} · {license_id}",
                    f"{name} README\n{content[:3200]}",
                )
            )

    if revisions:
        sha = revisions[0]
        change = _get(client, root + "/commits/" + sha)
        if (
            change["sha"] != sha
            or len(change.get("parents", [])) > 1
            or (change.get("author") or {}).get("login", "").lower() != user.lower()
        ):
            return
        snippet = _excerpt(change.get("files", []))
        if snippet:
            path, code = snippet
            parts.append(
                (
                    f"{full}@{sha} · {path} · {license_id}",
                    f"{name} additions in {path}: {code}",
                )
            )


def project_text(
    url: str, *, detailed=True, transport=None, on_limit=None
) -> tuple[list[tuple[str, str]], str | None]:
    match = re.fullmatch(r"https://github\.com/([a-zA-Z0-9-]{1,39})/?", url)
    if not match:
        raise MaterialError("Invalid GitHub profile.")
    user = match[1]
    headers = {"Accept": "application/vnd.github+json", "Accept-Encoding": "identity"}
    if token := os.getenv("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    remaining = None

    def check_budget(request):
        if remaining is not None and remaining <= 10:
            raise DetailBudgetSpent()

    def observe(response):
        nonlocal remaining
        value = response.headers.get("x-ratelimit-remaining", "")
        if value.isdecimal():
            remaining = int(value)
        if remaining == 0 or response.status_code in (403, 429):
            delay = _delay(response.headers)
            if on_limit:
                on_limit(delay)
            if response.status_code in (403, 429):
                raise RateLimited(delay)

    with httpx.Client(
        event_hooks={"request": [check_budget], "response": [observe]},
        base_url="https://api.github.com",
        headers=headers,
        timeout=6,
        follow_redirects=False,
        transport=transport,
    ) as client:
        try:
            projects = _get(
                client,
                f"/users/{user}/repos",
                type="owner",
                sort="updated",
                per_page=30,
            )
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 401:
                raise MaterialError(
                    "GitHub authentication unavailable. Check the server token."
                ) from None
            if exc.response.status_code == 404:
                raise MaterialError("GitHub account unavailable.") from None
            raise
        repos = [
            r
            for r in projects
            if r.get("private") is False
            and r.get("fork") is False
            and r["owner"]["login"].lower() == user.lower()
            and re.fullmatch(r"[a-zA-Z0-9_.-]+", r["name"])
            and r["name"] not in (".", "..")
        ]
        if not repos:
            raise MaterialError("No public GitHub projects found.")
        parts = []
        for repo in repos:
            name = repo["name"]
            summary = " ".join(
                filter(
                    None,
                    [
                        name,
                        repo.get("language"),
                        repo.get("description"),
                        " ".join(repo.get("topics", [])) if detailed else "",
                    ],
                )
            )
            parts.append((f"{user}/{name}", summary[:900]))

        if not detailed:
            return parts, None
        warning = None
        # Anonymous clients share a small hourly allowance per outbound IP.
        for repo in repos[: 3 if token else 1]:
            try:
                _details(client, user, repo, parts)
            except (RateLimited, DetailBudgetSpent):
                # Stop all further requests. Keep useful metadata already collected.
                warning = PARTIAL
                break
            except (httpx.HTTPError, ValueError, KeyError):
                warning = PARTIAL
        return parts, warning
