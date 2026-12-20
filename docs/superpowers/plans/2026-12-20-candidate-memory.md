# Candidate Memory Implementation Plan

> **For agentic workers** — Use superpowers:executing-plans to implement this plan task by task. Checkboxes track progress.

**Goal** — Retrieve a candidate’s most relevant technical background for an authorized interview session.

**Architecture** — Use the Python processor and existing leased Postgres source jobs. Read GitHub via its REST API and LinkedIn via PDFs. Pass normalized passages to the shared OpenAI and pgvector pipeline.

**Tech stack** — Python 3.12, FastAPI, psycopg, HTTPX, Neon, Next.js and TypeScript.

**Spec** — [Candidate memory design](../specs/2026-12-20-candidate-memory-design.md)

## Global constraints

- Preserve general interviews and existing candidate permissions. No LiveKit, new public retrieval route, scoring or deployment.
- Use 1,536-dimensional `text-embedding-3-small` vectors, up to five distinct results per verified candidate and a 30-day post-archive purge.
- Keep provider secrets and candidate data out of logs. Test against isolated pgvector with synthetic documents. Leave changes unstaged.

## Review focus

- Old clients and retries retain the original authorization scope.
- A LinkedIn URL alone never causes a network request.
- Shared repositories never imply authorship of unrelated commits.
- Pausing an interview invalidates a worker already embedding text.
- A session revoked while its query is in flight returns no background or setup.

---

### 1. Collect authorized sources

**Files** — `api/github_projects.py`, `api/materials.py`, `api/source_text.py`, `api/test_sources.py`.

**Interfaces** — `materials.pdf_text(source)` returns location and text pairs. `github_projects.project_text(url: str)` also returns an optional warning. `materials.extract(source)` normalizes both results before `materials.chunks(parts)`. Use typed safe errors for permanent failures and rate-limit delays.

- [x] Write tests for URL validation, public repository filtering, anonymous budgets, shared quota delays, author checks and licensed snippets. Assert `"unrelated" not in text` and `"api.py" in provenance` for a synthetic commit.
- [x] Run `uv run --locked python -m pytest -q test_sources.py` in `api` to see the missing module failures.
- [x] Keep URLs as references and prioritize profile PDFs. Serialize API work and respect quota resets.
- [x] Extend the REST reader with metadata, a maximum of one detailed public project anonymously or three with a token, authored commits, selected additions and README context. Cap traffic, skip sensitive text and handle missing details.
- [x] Rerun the source tests and expect all checks to pass.

### 2. Process jobs and retrieve private context

**Files** — `api/schema.sql`, `api/interviews.py`, `api/processing.py`, `api/test_interviews.py`.

**Interfaces** — `authorizationVersion` version 2 enables expanded sources. `process_one()` claims one eligible job. `session_context(session: str, question: str)` returns private setup with passages or `None`.

- [x] Add tests with distinct vectors, two candidates, an old client, retries, pause, stale leases and revocation. Assert `rows[0]["kind"] == "github"` for a GitHub-specific query and `session_context(revoked, query) is None`.
- [x] Run the new tests with disposable `TEST_DATABASE_URL` and confirm the new contract fails.
- [x] Add the shared quota table and authorization version idempotently. Enqueue eligible jobs and distinguish document replacements from URL retries.
- [x] Add bounded worker concurrency, lease checks, atomic publication, retry delays and non-sensitive timing. Keep résumé readiness independent.
- [x] Rank distinct passages by cosine distance, add provenance and similarity, and revalidate authorization after provider calls.
- [x] Run `uv run --locked python -m pytest -q` against the disposable database and check every test runs.

### 3. Integrate recruiter controls and verify

**Files** — `web/app/dashboard/{api.ts,workspace.ts,candidate-form.tsx,share.tsx,imports.ts}`, `web/tests/candidate-import.test.ts`, `api/.env.example`, `api/README.md`.

**Interfaces** — Single and CSV submissions use the same versioned authorization. Source badges distinguish LinkedIn URL, LinkedIn PDF, GitHub and résumé.

- [x] Exercise profile URL validation in the import tests, including malicious path segments. Verify the invalid input fails before the fix.
- [x] Update form copy, validation, version submission, source labels and retry controls. Document migration, worker startup, provider prerequisites and private retrieval.
- [x] Run `npm ci && npm run lint && npm test && npm run build` in a clean web copy. Verify no errors.
- [x] Verify Ruff lint and format, the API health response, real provider checks where possible, latency samples and a clean diff check. Separate tested outcomes from unverified live integrations.

## Verification record

The updated suite passed 30 API and worker tests, four web tests, Ruff, Biome and the production web build in Vercel mode. Tests cover anonymous and authenticated GitHub budgets, reset handling, source isolation, versioned authorization and recovery after pausing an interview.

One local run with two synthetic candidates, real OpenAI embeddings, a simulated GitHub transport and disposable pgvector took 3.00 seconds for ingestion and 0.53 seconds for one query. A separate temporary-table test on Neon returned the two permitted passages and excluded a more similar passage from another candidate. Production capacity remains unmeasured.

With GitHub paused, a separate local batch processed 200 synthetic PDFs for 100 candidates. All 100 links became shareable. This check used real PostgreSQL and simulated storage and embeddings. No GitHub calls started during the cooldown. Twelve concurrent claim attempts took exactly one GitHub lease after it expired.
