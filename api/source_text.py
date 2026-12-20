"""Shared boundaries for untrusted candidate material."""

import re


class MaterialError(Exception):
    """A safe, actionable message for the recruiter."""


class RateLimited(Exception):
    def __init__(self, seconds: int):
        self.seconds = max(seconds, 1)


_CONTACT = re.compile(r"\S+@\S+|\+?\d[\d ().-]{8,}\d")
_SECRET = re.compile(
    r"(?i)(?:-----BEGIN [^\n]*PRIVATE KEY|(?:password|secret|access[_-]?token|api[_-]?key)\s*[:=]"
    r"|\b(?:sk-|gh[pousr]_|github_pat_|AKIA|Bearer\s+)\S{8,}|\w+://[^/\s]+:[^/\s]+@)"
)


def clean_text(text: str) -> str:
    # Omit possible key blocks and secret-bearing lines before storing or embedding.
    text = re.sub(
        r"-----BEGIN [^-]*PRIVATE KEY-----.*?(?:-----END [^-]*PRIVATE KEY-----|\Z)",
        " ",
        text,
        flags=re.DOTALL,
    )
    lines = (line for line in text.splitlines() if not _SECRET.search(line))
    return " ".join(_CONTACT.sub(" ", " ".join(lines).replace("\x00", " ")).split())
