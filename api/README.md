# Chakra interviews

The recruiter signs in with Clerk. Candidates use Resend email codes and never need a Clerk account. Voice, scoring and recording are outside this service.

## Run locally

1. Configure the variables in `.env.example` in `api/.env.local`. Reuse the web project's Clerk publishable key, Neon connection strings and private S3 settings. Use a dedicated server-side OpenAI key and two separate random secrets. For real email, set `RESEND_API_KEY` and `RESEND_FROM` to a key and an address on a verified domain.
2. In `api/`, run `uv sync --locked` and `uv run --locked python database.py`. The script creates the separate `chakra` schema and enables pgvector. The web Drizzle health probe stays in its existing schema.
3. Run `uv run --locked fastapi dev main.py`. In a second terminal in `api/`, run `uv run --locked python processing.py` for retries and cleanup. API submissions also start a processor immediately. Workers claim pending jobs from Postgres using row locks and expiring leases.
4. From `web/`, run `npm ci` and `npm run dev`. Open [Interviews](http://localhost:3000/dashboard/interviews). Set `CHAKRA_API_URL` in the web app if the API is elsewhere. It defaults to http://127.0.0.1:8000.

For deployment, set `WEB_ORIGIN` to the public HTTPS frontend URL with no trailing slash. For multiple approved origins, separate them with commas and put the public URL first. Resend uses the first origin. Localhost links only work on the same device. Set `CHAKRA_API_URL` before building Next.js. On Vercel, prefix all four API storage variables with `CHAKRA_` (for example, `CHAKRA_AWS_REGION`) so the function uses the Neon storage account. Keep the API and worker on the same private bucket and database. The authenticated maintenance endpoint also supports a daily Vercel cron via `CRON_SECRET`. Keep a worker running for prompt retries and deletion. Set `TRUST_PROXY=1` only behind a trusted proxy that supplies the client address.

## Recruiter demo

Choose **General** to paste the shared test and rubric. Anyone with the active link can submit their name and verify their email. For **Personalized**, add the candidate name, email and résumé PDF. Optionally include GitHub, a LinkedIn profile URL and a profile PDF. Confirm authorization before processing. Sharing unlocks independently for each résumé. Copy the link, open WhatsApp, or send a real invitation through Resend.

For **Bulk import**, export form responses as UTF-8 CSV. Map the columns and review the preview. [Example CSV](../web/public/interview-candidates.csv) uses filenames. Select the matching PDFs after importing. File columns also accept shared Google Drive and OneDrive or SharePoint links that allow direct PDF downloads. Restricted or image-only documents need a local text PDF. No cloud account credentials are requested. The importer accepts up to 100 people, 1 MB per CSV and 4 MB and 30 pages per PDF.

## Candidate memory

For an existing installation, stop older processors and run `uv run --locked python database.py` before rolling out the API, worker and then web app. The repeatable schema upgrade adds the shared GitHub cooldown and an authorization version to source jobs. Historical URLs remain references. Existing GitHub jobs keep the original metadata-only behavior, including retries. The updated form sends version 2 after permission is confirmed.

The worker runs three processing threads. It prioritizes résumés, then LinkedIn PDFs, ahead of GitHub. A failed optional source leaves the invitation usable. **Invite candidates** shows progress, partial results, quota delays and retry controls.

### GitHub

Chakra calls `api.github.com` directly. No token is required. For frequent imports, set the same optional server-side `GITHUB_TOKEN` on the API and worker. Use a dedicated fine-grained token with read-only access to public repositories. Keep it out of the browser. [GitHub’s primary limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) are typically 60 requests per anonymous IP per hour or 5,000 requests per authenticated user per hour. Other traffic and secondary limits can reduce available capacity.

The first request gets up to 30 recently updated repositories. The reader excludes forks and private projects. It inspects one project anonymously or up to three with a token, making at most five or thirteen requests respectively. It reserves the final ten requests in the reported quota window for basic project summaries. Workers serialize GitHub jobs and share a cooldown in Postgres. When GitHub signals exhaustion, the next import waits for the reset. Already collected summaries can be marked **Partial**. Keep the persistent worker running for prompt retries.

Languages describe the repository. Commit subjects require a matching author. Small additions from a matching non-merge commit and README excerpts require a recognized permissive license. Repository ownership alone does not prove authorship. Never use these materials as scoring evidence.

### LinkedIn

The LinkedIn URL is a reference only. Upload a text-based LinkedIn PDF in the form or supply its file through CSV. **Add LinkedIn PDF** in the invitation dialog lets a recruiter supply it later without changing the invite. No LinkedIn page is fetched.

## Data and recovery

The role, test and rubric belong to the interview. Each candidate owns separate source revisions and 1,536-dimensional OpenAI text-embedding-3-small passages. For future agent work, call `processing.session_context(session, question)` privately using the verified candidate session. It returns the shared setup and candidate-scoped background. Do not expose the result via a public endpoint. Background passages are untrusted context and cannot support scores.

The function returns `None` for an invalid or revoked session. General sessions have empty background and skip embedding. Personalized sessions return `retrieval` set to `ready` with up to five distinct passages ordered by cosine similarity, or `unavailable` with empty background during an embedding outage. Each result includes `kind`, `content`, `provenance` and `similarity`. Similarity is relative to the query. It does not establish truth or relevance. Treat missing context as unknown. The registration cookie expires after an hour, so a future room handoff must account for session expiry.

With an OpenTelemetry metrics provider configured, the `chakra.memory` meter emits `source.duration`, `embedding.duration` and `retrieval.duration` under the `chakra.memory.` prefix in seconds. Retrieval includes query embedding. Source duration covers a single attempt after claiming the job. These instruments do not configure an exporter.

Archive invalidates links immediately. The worker purges personalization data 30 days after archive. A restore before expiry cancels the deadline. Original contact records remain. Deleting files in the app does not alter old backups, provider retention or separate database branches.

## Verify

Run `uv run --locked ruff check` and `TEST_DATABASE_URL=... uv run --locked python -m pytest -q` with a dedicated disposable PostgreSQL database with pgvector. Tests replace email, storage and model calls. Never point tests at real data. Check `GET /api/health` and run `npm run lint && npm test && npm run build` in `web/`.

With that disposable `TEST_DATABASE_URL` exported, set `TEST_OPENAI_EMBEDDINGS=1` to include the paid synthetic retrieval test with the configured OpenAI key. This test uses a simulated GitHub transport, real PDF parsing and an in-memory outbox. No live profile or candidate email is required.

## Sending email

Configure a sending-only Resend key scoped to `chakra.superacharya.com`. Set `RESEND_FROM` to `Chakra <interviews@chakra.superacharya.com>`. Keep the key only in the API environment. Restart the local API and redeploy the API after changing environment variables.

For hosted templates, set `RESEND_INVITE_TEMPLATE` to a published template ID or alias with string variables `ROLE_TITLE`, `MINUTES` and `INVITE_URL`. Set `RESEND_OTP_TEMPLATE` to one with `LOGIN_CODE`. The SDK uses the text version when a template variable in the environment is unset. Both send paths reuse the same idempotency key across retries. Disable link tracking for verification and invitation mail.
