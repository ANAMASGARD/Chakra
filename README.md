# Chakra

**First-round voice interviews in English and Hindi.** Set a role, a time limit and a rubric. Share one link. When you review a score, jump straight to the answer that earned it. Your team decides who moves forward.

[Open Chakra](https://chakra.superacharya.com/) · [Read the architecture article](https://chakra.superacharya.com/architecture) · [Run locally](#run-locally) · [Developer log](DEVLOG.md)

[![Chakra homepage with links to the sample scorecard and architecture](docs/screenshots/home.png)](https://chakra.superacharya.com/)

## Try a three-minute interview

1. In [Interviews](https://chakra.superacharya.com/dashboard/interviews), choose **General** and set the role to **Backend Engineer**. Ask “How would you investigate a slow search endpoint?” Use one criterion, “Identify the bottleneck and explain how to verify the fix.”
2. Open the invitation in a separate browser profile. Verify your email and choose **Transcript only** for a first run. Consent comes before device setup. Try a vague answer, interrupt a follow-up, then refresh. The original deadline should stay the same.
3. Open [Reviews](https://chakra.superacharya.com/dashboard/reviews). Follow a timestamp to the candidate’s words. If the evidence is too thin, the skill stays unscored.

| Candidate consent | What a reviewer can check |
| --- | --- |
| ![AI disclosure, voice selection and recording choices before the device check](docs/screenshots/consent.png) | [![Sample scorecard showing the testing question, answer at 04:02 and scoring rationale](docs/screenshots/scorecard.png)](https://chakra.superacharya.com/#scorecards) |

Screenshots come from local Chromium. The invitation uses synthetic data and the interactive scorecard uses a fictional interview.

## Architecture

[Read the full article at `/architecture`](https://chakra.superacharya.com/architecture) · [Page source](web/app/architecture/page.tsx) · [Recovery protocol](api/README.md#ending-an-interview-safely)

[![System diagram showing access, two-way live audio and the path from saved turns to recruiter review](docs/screenshots/architecture.png)](https://chakra.superacharya.com/architecture)

**Why separate audio from interview state?** Next.js forwards `/api/v1/*` to FastAPI. The browser streams audio directly through LiveKit. The named `chakra` worker uses Silero for speech detection, Gnani Prisma for transcription, GPT-6 Luna for follow-ups and Gnani Timbre for speech. Neon Postgres keeps the rubric, deadline, topic and completed turns across reconnects.

**Why wait before grading?** We found that clicking End could block the last answer from being saved. Capture now stops immediately. The worker has up to 15 seconds to confirm the saved turn count. Without confirmation, a human reviews the transcript. [How we reproduced it](docs/research/final-turn.md)

**What counts as evidence?** Background documents can guide questions. Only completed candidate answers can support scores. FastAPI checks the exact quote, speaker and timestamp. A second pass of the same model grades the cited evidence without seeing the first grade. Disagreements stay unscored. [Scoring rules](api/evidence.py)

**What would 10,000 calls require?** Current polling and heartbeat intervals imply about 6,000 requests per second before new joins and turn saves. That’s a projection. Our [local test](api/test_capacity.py) exercised 1,000 synthetic sessions with 24 clients and excluded live media and providers. [Monitoring and load checks](api/README.md#monitoring-and-load-checks)

## Run locally

Use the GitHub CLI, Node.js 22+ with npm, Python 3.12+, [uv](https://docs.astral.sh/uv/) and PostgreSQL with pgvector. Use development credentials and a separate LiveKit project so the local worker cannot pick up production interviews.

### 1. Install and configure

```bash
gh repo clone ANAMASGARD/Chakra
cd Chakra
cp -n web/.env.example web/.env.local
cp -n api/.env.example api/.env.local
cp -n agent/.env.example agent/.env.local
(cd web && npm ci)
(cd api && uv sync --locked)
(cd agent && uv sync --locked && uv run --locked python -m livekit.agents download-files)
```

Fill in the local files. For just the homepage, sample scorecard and architecture, configure Clerk and run the web command below.

| File | What to set |
| --- | --- |
| [web/.env.local](web/.env.example) | Clerk development publishable and secret keys. The API defaults to `http://127.0.0.1:8000`. |
| [api/.env.local](api/.env.example) | Same Clerk publishable key, local web origin, database URLs, Resend key and verified sender for codes, OpenAI key and LiveKit credentials. Generate separate values for `OTP_SECRET`, `CRON_SECRET` and `CHAKRA_WORKER_SECRET` with `openssl rand -hex 32` each time. |
| [agent/.env.local](agent/.env.example) | Same LiveKit credentials and worker secret, Gnani and OpenAI keys. Keep `CHAKRA_INTERNAL_API_URL` pointed at FastAPI. |

For a local database with Docker, run the following and set **both** database URLs in the API file to `postgresql://postgres:chakra_dev@127.0.0.1:55432/chakra`. With Neon, use the pooled and direct URLs of a development branch instead.

```bash
docker run -d --name chakra-dev -p 127.0.0.1:55432:5432 \
  -e POSTGRES_DB=chakra -e POSTGRES_PASSWORD=chakra_dev pgvector/pgvector:pg17
```

Optional features need extra credentials. Use the API’s `AWS_*` settings for a private `uploads` bucket for personalized interviews, `R2_*` for recordings and the worker’s `SIMLI_API_KEY` for avatar video. [Storage, webhooks and deployment](api/README.md#voice-worker-and-recording)

### 2. Start the services

Once Postgres is ready, initialize the interview schema from the repository root.

```bash
(cd api && uv run --locked python database.py)
```

Run each line in a separate terminal from the repository root.

```bash
cd api && uv run --locked fastapi dev main.py
cd api && uv run --locked python processing.py
cd agent && uv run --locked python agent.py dev
cd web && npm run dev
```

Check [API health](http://127.0.0.1:8000/api/health) for `{"status":"ok"}`. Open [localhost:3000](http://localhost:3000), [Interviews](http://localhost:3000/dashboard/interviews) or [the architecture article](http://localhost:3000/architecture). The processor handles retries and cleanup. Live calls can use paid provider credits.

### 3. Run the tests

Use a **separate disposable database**. The first two commands assume the Docker container above and create a fresh test database once.

```bash
docker exec chakra-dev createdb -U postgres chakra_test
export TEST_DATABASE_URL=postgresql://postgres:chakra_dev@127.0.0.1:55432/chakra_test
(cd api && uv run --locked ruff check && uv run --locked python -m pytest -q)
(cd agent && uv run --locked python agent.py --help && uv run --locked python -m unittest -q)
(cd web && npm run lint && npm test && npm run build)
```

Set `TEST_OPENAI_EMBEDDINGS=1` for the paid synthetic retrieval test. Set `CHAKRA_LOAD_SESSIONS=1000` to repeat the larger API simulation. [Live verification checklist](api/README.md#verify)

<details>
<summary>Deployment and database notes</summary>

Vercel serves [Chakra](https://chakra.superacharya.com) from `web/` in `chakra-web` and [FastAPI](https://chakra-api.vercel.app/api/health) from `api/` in `chakra-api`. Build the web project with `CHAKRA_API_URL=https://chakra-api.vercel.app`. LiveKit Cloud runs the voice worker. Follow the [coordinated rollout order](api/README.md#ending-an-interview-safely) when changing the worker protocol.

[neon.ts](neon.ts) defines the uploads bucket. FastAPI owns the [interview schema](api/schema.sql). The [Drizzle schema](web/db/schema.ts) is separate. The local web database and storage probes write test data and are disabled on Vercel.

</details>
