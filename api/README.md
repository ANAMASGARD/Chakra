# Chakra interviews

The recruiter signs in with Clerk. Candidates use Resend email codes and never need a Clerk account. FastAPI authorizes live sessions, checks transcript evidence and controls private replay. The browser streams media to LiveKit.

## Run locally

1. Configure the variables in `.env.example` in `api/.env.local`. Reuse the web project's Clerk publishable key, Neon connection strings and private S3 settings. Use a dedicated server-side OpenAI key and two separate random secrets. For real email, set `RESEND_API_KEY` and `RESEND_FROM` to a key and an address on a verified domain.
2. In `api/`, run `uv sync --locked` and `uv run --locked python database.py`. The script creates the separate `chakra` schema and enables pgvector. The web Drizzle health probe stays in its existing schema.
3. Run `uv run --locked fastapi dev main.py`. In a second terminal in `api/`, run `uv run --locked python processing.py` for retries and cleanup. API submissions also start a processor immediately. Workers claim pending jobs from Postgres using row locks and expiring leases.
4. From `web/`, run `npm ci` and `npm run dev`. Open [Interviews](http://localhost:3000/dashboard/interviews). Set `CHAKRA_API_URL` in the web app if the API is elsewhere. It defaults to http://127.0.0.1:8000.

For deployment, set `WEB_ORIGIN` to the public HTTPS frontend URL with no trailing slash. For multiple approved origins, separate them with commas and put the public URL first. Resend uses the first origin. Localhost links only work on the same device. Set `CHAKRA_API_URL` before building Next.js. On Vercel, prefix all four API storage variables with `CHAKRA_` (for example, `CHAKRA_AWS_REGION`) so the function uses the Neon storage account. Keep the API and worker on the same private bucket and database. The authenticated maintenance endpoint also supports a daily Vercel cron via `CRON_SECRET`. Keep a worker running for prompt retries and deletion. Set `TRUST_PROXY=1` only behind a trusted proxy that supplies the client address.

## Recruiter demo

Set a duration of 3–60 whole minutes, then enter one observable criterion per line. For a short screen, use a focused criterion such as “SQL indexing — justify index order and verify the plan.” Choose **General** to paste the shared test and rubric. Anyone with the active link can submit their name and verify their email. For **Personalized**, add the candidate name, email and résumé PDF. Optionally include GitHub, a LinkedIn profile URL and a profile PDF. Confirm authorization before processing. Sharing unlocks independently for each résumé. Copy the link, open WhatsApp, or send a real invitation through Resend.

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

The role, test and rubric belong to the interview. Each candidate owns separate source revisions and 1,536-dimensional OpenAI text-embedding-3-small passages. Before handoff, `processing.session_context(session, question)` scopes retrieval to the registration. During an interview, the worker calls the internal context endpoint. It uses `processing.attempt_context` to verify both the worker lease and the candidate before and after query embedding. Do not expose the result via a public endpoint. Background passages are untrusted context and cannot support scores.

The function returns `None` for an invalid or revoked session. General sessions have empty background and skip embedding. Personalized sessions return `retrieval` set to `ready` with up to five distinct passages ordered by cosine similarity, or `unavailable` with empty background during an embedding outage. Each result includes `kind`, `content`, `provenance` and `similarity`. Similarity is relative to the query. It does not establish truth or relevance. Treat missing context as unknown. The one-hour registration cookie authorizes handoff. A separate 90-minute HTTP-only cookie authorizes the attempt.

With an OpenTelemetry metrics provider configured, the `chakra.memory` meter emits `source.duration`, `embedding.duration` and `retrieval.duration` under the `chakra.memory.` prefix in seconds. Retrieval includes query embedding. Source duration covers a single attempt after claiming the job. The API exports them with the optional OTLP configuration below.

Archive invalidates links immediately. The worker purges personalization data 30 days after archive. A restore before expiry cancels the deadline. Original contact records remain. Deleting files in the app does not alter old backups, provider retention or separate database branches.

## Voice worker and recording

1. Configure LiveKit URL, API key and secret in `api/.env.local`. Give the API a separate, random `CHAKRA_WORKER_SECRET` and the four `R2_*` variables in [.env.example](.env.example). Use a dedicated private bucket with bucket-scoped object access. The Neon uploads credentials have a separate purpose.
2. Configure [agent/.env.local](../agent/.env.example) with the same worker secret, the API origin, a Gnani key and an OpenAI key. For local development supply the same LiveKit project credentials. In `agent/` run `uv sync --locked`, `uv run --locked python -m livekit.agents download-files` and `uv run --locked python agent.py dev`. Use a separate development project to avoid competing with the production dispatcher.
3. For a hosted agent, use the API's public HTTPS origin as `CHAKRA_INTERNAL_API_URL`. Give the worker the worker secret, Gnani and OpenAI keys and optional `SIMLI_API_KEY` alongside LiveKit-managed credentials. The local worker also checks the repository root `.env.local` for the Simli key. Keep this key on the worker. Deploy updates from `agent/` with `lk agent deploy --project p_efwdzb0wghv` after testing. Check `lk agent status --project p_efwdzb0wghv`. The worker registers under the explicit dispatch name `chakra`.
4. Configure signed `egress_started`, `egress_updated` and `egress_ended` events to `/internal/livekit/webhook` on FastAPI using the API's LiveKit key. Local development can reconcile the final segment by polling LiveKit through maintenance when callbacks are unavailable.

### Consent and recovery

For a local rehearsal on a shared LiveKit project, set the same unique `CHAKRA_AGENT_NAME` on the local API and voice worker. The default is `chakra`. Use a separate local database, put the local web origin first in `WEB_ORIGIN` and keep `processing.py` running to reconcile recordings when webhooks go to a hosted API.

Camera and fullscreen checks can be waived by the recruiter before the attempt. Face detection runs locally. The browser loads the [MediaPipe short-range face detector, float16 v1](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite) from `web/public/`. Its SHA-256 is `b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f`. Web builds copy the matching runtime from the locked npm package.

The server starts the original timer only when the client and worker are ready and any requested recorder is active. Losing a required device, screen or tab pauses the conversation. The clock continues. Once the candidate rejoins, a new media segment can start. Each worker holds a renewable 15-second lease. Recruiter pause blocks new starts. Archive revokes existing attempts.

### Ending an interview safely

Previously, End could revoke the writer's lease and start scoring while a completed answer was still queued. The delayed save then received HTTP 403. Queue completion also counted failed requests and could miss a final transcription emitted during LiveKit shutdown.

1. The browser releases its devices immediately. End, worker finish, deadline checks and maintenance lock the same attempt. The first stop fixes `ended_at` at the earlier of server time and the original deadline. FastAPI clears readiness, marks active recorder segments as stopping and requests Egress reconciliation outside the transaction. The room remains available for the worker to finish shutdown. No new join, dispatch, recording or context lookup is authorized.
2. A started attempt with a valid worker enters **finalizing**. The stored media state is `finished`. A non-null `lease_until` alongside `ended_at` gives only the existing lease holder until **cutoff + 15 seconds** to finish writing. No heartbeat or retry extends that interval. This reuses existing columns. A pause also records the last eligible offset in the checkpoint until resume.
3. The worker stops input and replies. It keeps the turn listener and ordered writer active through LiveKit close, allowing up to four seconds for final transcription. It uses observed speech times, never caption text. A forced end while speaking is insufficient proof of a completed answer. See the [SDK findings](../docs/research/final-turn.md). Each save retries the same ID on transient failure, up to three attempts within the shutdown budget. The API accepts an identical duplicate and rejects conflicting evidence or a turn beyond the cutoff.
4. After close, the worker seals the producer, waits for the writer and posts the expected unique turn count or an explicit failure to `POST /internal/attempts/{session}/ack`. Under the attempt lock, FastAPI checks authorization, the lease and the committed count. Only a successful acknowledgement clears the lease and inserts the unique evaluation job together. Model calls and room shutdown run outside the transaction. A repeated acknowledgement cannot enqueue a second job.

**Failure and recovery.** A failed drain, missing worker or expired acknowledgement leaves the durable transcript available for manual review without a score or an evaluation retry. Withdrawal or archive during finalization revokes the write window immediately and suppresses evaluation. A refresh resumes status checks without requesting devices. If confirmation is unreachable the browser offers a retry. Candidate status, report reads and the processor settle expired windows. With no traffic and no running processor, cleanup waits for the next sweep, but the lease still expires on time. A report read can resume a pending job after a serverless exit. An expired running job requires manual retry to avoid repeating a possibly paid request.

Monitor `chakra.voice.operations` outcomes `finalized`, `persistence_failed` and `persistence_timeout`. The `voice.finalize` span records elapsed milliseconds and the failure flag. The count checks a trusted worker's declared commits. Speech lost before a crash, a missing provider final or an ambiguous boundary cannot be recovered from the database.

**Rollout.** No schema migration or new service is needed. Drain active interviews and pause new starts for the rollout. Update FastAPI and any standalone processor first, then the LiveKit worker, then Next.js. Retire older instances before reopening. An old worker cannot acknowledge the new protocol, and an old API may close a room early. Check a three-minute session with immediate End and a refresh, then inspect the last quote, recording and single evaluation before wider use.

Run [the API regression tests](test_finalization.py) against disposable pgvector with `uv run --locked python -m pytest -q test_finalization.py`. In `agent/`, run `uv run --locked python -m unittest -v test_finalization`. These tests use controlled events, database transactions and simulated providers.

### Scoring and private replay

Only completed candidate turns can support a grade. The first model pass proposes levels against [five scoring anchors](evidence.py). FastAPI checks the speaker, completion, exact quote and turn timestamp. A second request to the same model independently grades all cited criteria in one batch. It receives the quotes, the surrounding answers for context and the criteria. The first score and rationale are withheld. A score of four needs separate verbatim support for the approach and its justification. A five also needs an edge case and a way to validate the outcome. Disagreement or weak support leaves a criterion unscored and suppresses the overall average. No second request is made when nothing is scored. Each scored report can therefore incur two model requests. A provider failure requires manual retry.

No candidate profile, device events or recording enters the grading request. Spoken answers can still contain personal information. Offline tests verify input selection and decision rules using model doubles. Compare outputs against human-reviewed answers and matched English and Hindi examples before drawing conclusions about fairness or accuracy. Previous reports retain their original scores and are marked in the UI. A recruiter makes the final decision.

In **Reviews** or **Candidates**, open a completed interview to play or download its recording. Click a quote or transcript timestamp to seek. After a pause the player chains the saved MP4 parts and offers each part as a separate download. Capture setup and shutdown may add a few seconds to the raw file. Timestamps account for when each segment actually started. Transcript-only interviews have no media.

The API checks ownership and issues an HTTP-only cookie scoped to a single attempt for five minutes. Each new stream or range request checks access and expiry again. Deletion blocks new requests immediately. A download already in progress can finish and downloaded copies are outside server retention. Maintenance retries R2 deletion after 30 days or an earlier deletion request. The daily cron is a safety net. Run the processing worker for prompt reconciliation.

### Monitoring and load checks

FastAPI exports metrics and traces as `chakra-api`. The worker exports explicit spans as `chakra-agent`, including the model stream, first audio frame and final transcription when a speech boundary is available. The API uses route templates and propagates the attempt trace through dispatch and authenticated worker HTTP requests. The browser reports audio timing estimates to FastAPI. Keep credentials out of Next.js. Do not enable automatic export of prompts, transcripts or raw logs.

#### Grafana Cloud Free

1. In the stack's [OpenTelemetry configuration](https://grafana.com/docs/grafana-cloud/send-data/otlp/send-data-otlp/), generate an ingestion token with metrics and traces write access. Set `OTEL_EXPORTER_OTLP_ENDPOINT` to the HTTPS base ending in `/otlp` and `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf` on both services. For local testing use `http://127.0.0.1:4318` with no credentials.
2. On the Vercel **chakra-api** production project, store the generated `OTEL_EXPORTER_OTLP_HEADERS` as a sensitive variable. Use `Authorization=Basic%20…`. Redeploy the API. It flushes spans after response tasks and exports cumulative metrics when measurements change. Each warm process has a distinct instance ID.
3. On LiveKit Cloud, store only the decoded header value `Basic …` in `CHAKRA_OTLP_AUTHORIZATION` with the literal space. This limits the credential to Chakra's private exporter. Use `lk agent update-secrets --secrets-file <private-file>` without `--overwrite` to preserve other secrets. Remove the temporary file. Leave the endpoint unset or set `OTEL_SDK_DISABLED=true` to disable Chakra export.
4. Once per worker startup, the worker calls `POST /internal/telemetry/check` using its existing API credential. No room, model or candidate is needed. Check the two deployment logs for matching `OTLP worker trace` and `OTLP API trace` IDs and `SUCCESS`. The API also reports the first check metric export. In Grafana Explore, select Tempo and search by trace ID. Verify that `worker.registered` is the parent of the API check. Look for `chakra_telemetry_checks_total{job="chakra-api"}` in Prometheus. Export success confirms transport acceptance. Querying Grafana separately verifies storage.

For an active interview window, use these PromQL queries in Explore. Replace `0.95` with `0.50` for the median. Sparse series need multiple samples per instance for rates. Recruiter Analytics computes percentiles from the owner’s stored events across interviews. The Grafana window can cover a different population.

```promql
histogram_quantile(0.95, sum by (stage, le) (rate(chakra_voice_latency_milliseconds_bucket{job="chakra-api"}[15m])))

sum by (event) (increase(chakra_voice_events_total{job="chakra-api", event=~"interrupted|false_interruption|disconnect|reconnect"}[15m]))

sum by (outcome) (increase(chakra_voice_operations_total{job="chakra-api"}[15m]))
```

Use `chakra.voice.latency` (milliseconds) by stage and `chakra.voice.events` by event. Compare first model token with the screened question, then check synthesis and browser estimates. Analytics computes p50 and p95 from the owning recruiter's events. Treat 1,000 ms median and 2,000 ms p95 playback as targets. Browser level detection does not measure physical loudspeaker output.

The [Grafana verification guide](../docs/research/grafana-cloud.md) covers trace lookup and interpreting sparse samples. A failed dispatch can be retried. A setup expiry means the interview never began. A worker replacement records a handoff. A failed evaluation requires a review before retry. These counts do not affect scoring.

During a confirmed reply, the question model checks for a relevant action, rationale and specific validation. It can request an early topic transition in the same response. The worker removes the marker and screens the question before speaking. Vague test claims prompt a concrete example. The two-probe cap, topic budget, skip and closing rules still apply.

The worker checks the first complete question before synthesis. Set `CHAKRA_PREEMPTIVE_GENERATION=1` on the worker to allow one speculative model request on short answers. This can use extra credits. Synthesis waits for a confirmed turn. Without the flag, both generation and synthesis wait.

Run `CHAKRA_LOAD_SESSIONS=1000 uv run --locked python -m pytest -q -s test_capacity.py` with a disposable `TEST_DATABASE_URL`. The simulation seeds 12 turns per attempt, sends a cursor update and heartbeat through FastAPI, and checks response isolation and deadline consistency with up to 24 concurrent test clients. It excludes real media and external services. Apply the `turn_sequence` index in [schema.sql](schema.sql) when upgrading. The HTTP API should be upgraded before the worker and browser.

## Verify

In `agent/`, run `uv run --locked python -m unittest -q`. For a live rehearsal, use a synthetic candidate, isolated devices and a disposable database. Check an interruption and reload, compare the deadline, then verify both voices, the linked quotes, unauthorized replay denial and deletion. Live rooms, recording and model calls can incur charges.

Run `uv run --locked ruff check` and `TEST_DATABASE_URL=... uv run --locked python -m pytest -q` with a dedicated disposable PostgreSQL database with pgvector. Tests replace email, storage and model calls. Never point tests at real data. Check `GET /api/health` and run `npm run lint && npm test && npm run build` in `web/`.

With that disposable `TEST_DATABASE_URL` exported, set `TEST_OPENAI_EMBEDDINGS=1` to include the paid synthetic retrieval test with the configured OpenAI key. This test uses a simulated GitHub transport, real PDF parsing and an in-memory outbox. No live profile or candidate email is required.

## Sending email

Configure a sending-only Resend key scoped to `chakra.superacharya.com`. Set `RESEND_FROM` to `Chakra <interviews@chakra.superacharya.com>`. Keep the key only in the API environment. Restart the local API and redeploy the API after changing environment variables.

For hosted templates, set `RESEND_INVITE_TEMPLATE` to a published template ID or alias with string variables `ROLE_TITLE`, `MINUTES` and `INVITE_URL`. Set `RESEND_OTP_TEMPLATE` to one with `LOGIN_CODE`. Leave the template IDs unset for the built-in branded HTML and plain-text fallback. Both messages embed [the white Chakra mark](chakra.png), copied from [the web asset](../web/public/landing/favicon.png) because the API deploys separately. Hosted templates replace the built-in HTML and need their own logo. Both send paths reuse the same idempotency key across retries. Disable link tracking for verification and invitation mail.
