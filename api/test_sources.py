import pytest

from interviews import Person


@pytest.mark.parametrize(
    "url",
    [
        "https://www.linkedin.com.evil.test/in/test",
        "https://linkedin.com/in/..",
        "https://linkedin.com/in/%2e%2e",
        "https://linkedin.com/in/slug/other",
        "https://user:pass@linkedin.com/in/slug",
    ],
)
def test_invalid_profile(url):
    with pytest.raises(ValueError, match="LinkedIn"):
        Person(
            name="Demo",
            email="demo@example.org",
            authorized=True,
            authorizationVersion=2,
            linkedin=url,
            resume={"url": "https://drive.google.com/file/d/a/view"},
        )


@pytest.mark.parametrize("is_merge", [False, True])
def test_project_history_and_restricted_content(is_merge, monkeypatch):
    monkeypatch.setenv("GITHUB_TOKEN", "synthetic")
    import httpx

    import github_projects

    sha = "b" * 40

    def repo(name, license_id="MIT"):
        return {
            "name": name,
            "full_name": f"dev/{name}",
            "fork": False,
            "private": False,
            "owner": {"login": "dev"},
            "license": {"spdx_id": license_id},
            "description": "retrieval quality",
            "language": "Python",
            "topics": ["rag"],
        }

    def respond(request):
        path = request.url.path
        if path == "/users/dev/repos":
            return httpx.Response(
                200,
                json=[
                    repo("search"),
                    repo("docs", None),
                    repo("fork") | {"fork": True},
                    repo("private") | {"private": True},
                ],
            )
        if path.endswith("/languages"):
            return httpx.Response(200, json={"C++": 123, "Python": 100})
        if path.endswith("/commits"):
            assert request.url.params["author"] == "dev"
            return httpx.Response(
                200,
                json=[
                    {
                        "author": {"login": "dev"},
                        "sha": sha,
                        "commit": {
                            "message": "add vector matching\n\nSigned-off-by: email@example.com"
                        },
                    },
                    {
                        "author": {"login": "guest"},
                        "sha": "a" * 40,
                        "commit": {"message": "unrelated"},
                    },
                ],
            )
        assert "/dev/search/" in path
        if path.endswith("/readme"):
            return httpx.Response(
                200,
                json={
                    "path": "README.md",
                    "sha": "a" * 40,
                    "encoding": "base64",
                    "content": "c2VhcmNoIHJhbmtpbmc=",
                },
            )
        assert path.endswith("/commits/" + sha)
        return httpx.Response(
            200,
            json={
                "sha": sha,
                "author": {"login": "dev"},
                "parents": [{}, {}] if is_merge else [{}],
                "files": [
                    {"filename": ".env", "patch": "+SECRET=unrelated"},
                    {
                        "filename": "api.py",
                        "patch": "@@ -1 +1 @@\n-old\n+def rerank(query):\n+    return score(query)\n+api_key='unrelated'",
                    },
                ],
            },
        )

    parts, warning = github_projects.project_text(
        "https://github.com/dev", transport=httpx.MockTransport(respond)
    )
    text = " ".join(t for _, t in parts)
    provenance = " ".join(loc for loc, _ in parts)
    assert "unrelated" not in text and "email@" not in text
    if is_merge:
        assert "api.py" not in provenance and "rerank" not in text
        return
    assert "api.py" in provenance and sha in provenance
    assert "search ranking" in text and "rerank" in text and "C++" in text
    assert "private" not in provenance and "fork" not in provenance and warning is None


def test_throttle_and_partial_details():
    import httpx

    import github_projects
    from source_text import RateLimited

    throttle = httpx.MockTransport(
        lambda _: httpx.Response(429, headers={"retry-after": "87"})
    )
    with pytest.raises(RateLimited) as exc:
        github_projects.project_text("https://github.com/dev", transport=throttle)
    assert exc.value.seconds == 87

    def respond(request):
        if request.url.path == "/users/dev/repos":
            return httpx.Response(
                200,
                json=[
                    {
                        "name": "search",
                        "owner": {"login": "dev"},
                        "private": False,
                        "fork": False,
                    }
                ],
            )
        return httpx.Response(503)

    parts, warning = github_projects.project_text(
        "https://github.com/dev", transport=httpx.MockTransport(respond)
    )
    assert parts and warning


def test_clean_text():
    from source_text import clean_text

    assert clean_text("test@example.com  AI\npassword: secret\n+1 123 555 1212") == "AI"


@pytest.mark.parametrize(
    ("token", "remaining", "detail_count"),
    [("", 55, 1), ("", 8, 0), ("free-test-token", 200, 3), ("free-test-token", 0, 0)],
)
def test_request_budget(token, remaining, detail_count, monkeypatch):
    import time

    import httpx

    import github_projects

    monkeypatch.setenv("GITHUB_TOKEN", token)
    calls = []
    pauses = []

    def api(request):
        assert request.url.host == "api.github.com"
        assert ("authorization" in request.headers) == bool(token)
        calls.append(request.url.path)
        if len(calls) == 1:
            return httpx.Response(
                200,
                headers={
                    "X-RateLimit-Remaining": str(remaining),
                    "X-RateLimit-Reset": str(int(time.time()) + 60),
                },
                json=[
                    {
                        "name": f"repo{i}",
                        "private": False,
                        "fork": False,
                        "owner": {"login": "dev"},
                        "description": "Sample",
                        "language": "Python",
                    }
                    for i in range(6)
                ],
            )
        return httpx.Response(
            200, json={} if request.url.path.endswith("/languages") else []
        )

    parts, warning = github_projects.project_text(
        "https://github.com/dev",
        transport=httpx.MockTransport(api),
        on_limit=pauses.append,
    )
    assert len(calls) == 1 + detail_count * 2
    assert len(parts) == 6
    assert bool(pauses) == (remaining == 0)
    if remaining < 10:
        assert warning
