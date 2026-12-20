# Chakra dev log

Memory for humans and coding agents: what exists today, why we chose it, and what to do next. Update this file when infrastructure or product boundaries change materially.

## Product direction (context)

Chakra is an **AI voice interviewer** for structured first-round technical screens. Recruiters define a role, duration and rubric. Candidates register through an invitation link. The goal is to support every evaluation with timestamped evidence and leave the hiring decision to a recruiter.

**Current scope, 2026-12-20.** [Chakra](https://chakra.superacharya.com) supports 3–60 minute English and Hindi interviews with an optional video interviewer. Recruiters can check scores against timestamped answers, replay or download consented recordings and make the final decision. [Architecture](https://chakra.superacharya.com/architecture) explains recovery, measured API performance and the path to 10,000 simultaneous interviews.

**Production monitoring.** FastAPI and the LiveKit worker export OpenTelemetry signals to Grafana Cloud. The latest release passed 102 offline tests. Both services reported successful export of the same registration trace. Independent readback from Grafana and a hosted interview with the new follow-up logic remain open.

**Local reliability update.** Section 15 covers the final-answer race, 143 passing offline tests and a local LiveKit rehearsal. The production deployment still uses the earlier completion protocol.

---

## Decisions and rationale

### Why Neon (Lakebase Postgres on Neon)

We chose **Neon** as the primary **PostgreSQL** host for Chakra’s application data (and related Neon primitives), instead of a default shared Postgres on another platform.

**Scale-to-zero compute.** Neon separates **storage** from **compute**. When the database is idle, **compute can scale to zero** so you are not paying for an always-on instance during long quiet periods (side projects, pre-launch, nights/weekends). Storage is still billed; compute wakes on connection.

**Why that matters for developers.** On some free or small-tier Postgres offerings (often discussed in comparison to **Supabase** or similar), an **idle** database can **suspend** or require a **cold start** that feels like “the DB is dead” — the next query may be slow or fail until the instance wakes, and local dev can be frustrating when you step away and come back. Neon’s model is built around **serverless Postgres**: wake on demand without the same “manually revive the project” workflow. We still use **pooled `DATABASE_URL`** for the app and **`DATABASE_URL_UNPOOLED`** for schema tools (Drizzle `push` / migrations), per Neon guidance.

**Storage boundaries.** Neon PostgreSQL holds interview records, vector passages and recording metadata. Neon Object Storage holds uploaded candidate documents in the `uploads` bucket declared in `neon.ts`. LiveKit Egress writes consented MP4 files to a separate private Cloudflare R2 bucket.

**Linked project (do not recreate casually).**

| Field | Value |
| --- | --- |
| Org | `org-green-scene-11850115` (Gareeb) |
| Project | **Chakra** — `lingering-recipe-13505170` |
| Primary branch | `production` |
| Region | `aws-ap-southeast-1` |

Keep the CLI link metadata in **`.neon`** local. Never commit **`.env.local`** (Clerk + Neon secrets).

### Why Clerk (authentication)

We use **Clerk** for recruiter (and later role-aware) **sign-in / sign-up**, not Neon Auth or a from-scratch session stack.

**Reasons:**

- **Speed and defaults:** Hosted sign-in UI, session management, social/email strategies, and dashboard configuration without building auth flows first.
- **Fits the architecture:** Root `AGENTS.md` already planned Clerk with FastAPI for authorization; the **web** app owns the recruiter experience and redirects after auth.
- **Neon stays the data plane:** Clerk holds identity; Neon holds **application** data. No need to enable `auth: true` in `neon.ts` while Clerk is the IdP.

Clerk application in use: **Chakra** — `app_3Ne2gN0MmtQfoIL62o1znBfftv8` (linked via `clerk init`, not checked into git).

### Why Drizzle ORM

We use **Drizzle** (`drizzle-orm@rc`, `drizzle-kit@rc`) in **`web/`** with the **Neon HTTP** driver (`@neondatabase/serverless`), suited to **serverless / Vercel** route handlers (single queries, no long-lived TCP pool in the Next.js process).

- Schema as code: `web/db/schema.ts`
- Push in dev: `cd web && npm run db:push` (uses unpooled URL in `drizzle.config.ts`)
- Runtime: `getDb()` in `web/db/index.ts`

FastAPI uses psycopg and a separate `chakra` schema for interviews and pgvector passages. Drizzle owns the web development probe. Both web probes write test data and are disabled on Vercel.

### Agent tooling preference (Cursor)

- **Neon MCP** is configured at **`.cursor/mcp.json`** (OAuth URL `https://mcp.neon.tech/mcp`). Prefer MCP + CLI for Neon operations in this repo.
- **Neon agent skills** are **not** vendored in the repo (removed from tree on purpose); optional install is documented in `README.md`.

---

## What was implemented (chronological summary)

### 1. Frontend authentication (Clerk)

**Commits:** `fdebe78` — `feat(web): complete frontend authentication setup`

- Installed `@clerk/nextjs` (v7) and `@clerk/ui` (shadcn theme).
- `web/proxy.ts` — `clerkMiddleware()` (Next.js 16 proxy).
- `web/app/layout.tsx` — `ClerkProvider` with shadcn appearance inside `<body>`.
- Routes: `/sign-in`, `/sign-up` (catch-all, wrapped in `<Suspense>` for cache components).
- `web/components/auth-header.tsx` — Sign in / Sign up / `UserButton`.
- Post-auth redirect: **`/dashboard`** via `forceRedirectUrl` / `fallbackRedirectUrl` and `web/lib/routes.ts` (`DASHBOARD_PATH`).
- `web/app/dashboard/` — protected layout (`auth.protect()`), placeholder page.
- Supporting UI: shadcn components, `components.json`, Biome overrides for `components/ui/**`.

**Verify:** `cd web && npm run build`; run dev and complete sign-in — profile control in header; land on `/dashboard`.

### 2. Database and storage (Neon + Drizzle)

**Commits:** `2633955` — `feat: set up database with NeonDB and Drizzle ORM`

- Root **`neon.ts`** — `auth: false`, private **`uploads`** bucket, branch TTL policy for non-default branches (`7d`).
- Root **`package.json`** — `@neon/config`, `@neon/env`; `npx neon@latest init` / `deploy` link and apply policy.
- Env: Neon vars pulled into **`web/.env.local`** (`neon env pull --file web/.env.local`) alongside Clerk keys.
- Drizzle schema: table **`db_health_checks`** (connectivity probe; trim or replace later).
- Health APIs:
  - `GET /api/health/db` — insert + read via Drizzle.
  - `GET /api/health/storage` — HeadBucket + test object on **`uploads`** via Neon S3-compatible endpoint (`web/lib/neon-storage.ts`).
- `web/next.config.ts` — `turbopack.root` set to `web/` (repo has root + web lockfiles).

**Verify:** `cd web && npm run db:push && npm run build`; with dev server and valid env, call `/api/health/db` and `/api/health/storage` (expect `ok: true`).

### 3. Responsive landing page (2026-12-19)

The homepage at `/` now explains the first-round interview process for recruiters and candidates. Visitors can explore a sample scorecard before creating an account.

- **Signed out** — The header offers **Sign in** and **Sign up**. **Try Chakra** opens `/sign-up`.
- **Signed in** — The Clerk profile sits at the right edge of the header. **Go to Dashboard** is the single hero action and links to `/dashboard`.
- **Sample scorecard** — `/#scorecards` uses a fictional backend engineering interview. The Debugging and Testing tabs link scores to timestamped answers. Collaboration shows how to flag insufficient evidence.
- **Interaction** — The mobile menu supports keyboard navigation. Buttons light up on hover and focus. The technology logos move right to left and slow to half speed on hover. Reduced motion keeps the logos still.

**Verification.** The production build and `npm run lint -- app/page.tsx app/_landing` passed in `web/`. Browser checks covered desktop and mobile layouts, Clerk sign-in and sign-up forms, keyboard navigation, and reduced motion. The signed-in layout was checked with a test fixture. Full lint still reports existing errors in shared components, a hook, and generated Next.js output.

### 4. Recruiter dashboard UI (2026-12-19)

Replaced the dashboard placeholder with six routes under the existing Clerk-protected layout. The sidebar collapses on desktop and opens as a drawer on mobile. Recruiters can search interviews and candidates with `/`, `Ctrl+K` or `⌘K`.

| Route | Recruiter workflow |
| --- | --- |
| `/dashboard` | Check upcoming interviews, scores awaiting review, recent activity and the funnel from invitation through advancement. |
| `/dashboard/candidates` | Add a candidate to an active interview, search by name or role, filter by stage, sort by score, page through results and export the filtered list as CSV. |
| `/dashboard/interviews` | Set the role, duration and rubric. Save drafts, activate, edit, duplicate, pin, pause, resume, archive or restore interviews. Open the candidate list for a role. |
| `/dashboard/analytics` | Compare invitations, completions and average duration over 7 or 14 days. Inspect conversion and completion rates. Select **Candidates advanced** to see who advanced. |
| `/dashboard/reviews` | Check a rubric score against a timestamped sample answer and mark the interview reviewed. Missing transcript evidence is flagged as insufficient. |
| `/dashboard/settings` | Manage the Clerk profile and choose light or dark mode. The browser remembers the theme. |

**Original data boundary.** This milestone used a typed sample workspace that reset on reload. Milestone 6 replaced the sample interviews and candidates with recruiter-owned records.

**UI components.** The dashboard uses shadcn/ui, Recharts for trends, Dashboardcn for the funnel and progress bars, and Bklit UI for the gauge. The landing page and dashboard share the same shine effect for primary actions.

**Verification.** The production build, TypeScript and changed-file lint passed. Full lint still reports pre-existing errors in shared components, a hook and local build output. Browser checks with a mock recruiter covered desktop and mobile navigation, keyboard shortcuts, filters, CSV export, review updates and theme persistence. Signed-out requests to the protected workspace redirected to Clerk. The retired Jobs, Offers, Feedback and AI Insights URLs returned 404.

### 5. Create Interview flow (2026-12-20)

Recruiters now create and edit interviews in a three-step dialog. The form keeps entered values when moving between steps and uses the dashboard’s light and dark themes and shared shine buttons.

1. **Details** — Enter a role title, choose a duration and optionally describe the role. The original presets spanned 15–60 minutes. Milestone 13 added a three-minute preset and custom durations. The candidate preview updates as the recruiter types, introduces Chakra as the AI interviewer and explains that recording and transcription require consent.
2. **Rubric** — Choose suggested skills based on the role, enter custom criteria or paste one per line. The editor removes duplicates and includes the last typed skill even if the recruiter skips **Add**.
3. **Review** — Check the setup and jump back to edit either section. A title is enough to save a draft at any step. Activation also requires at least one skill. Editing a paused interview keeps it paused.

Saving a new interview or draft opens `/dashboard/interviews`. This first version stored changes in the sample workspace. The preview collects no recording consent and records no audio.

**Verification.** The production build, TypeScript and dashboard lint passed. Browser checks with a mock recruiter covered mobile and desktop layouts, both themes, keyboard navigation, validation, drafts, activation and edits. Axe reported no violations across the three steps. Full web lint still reports 35 existing errors in shared components, a hook and generated build output.

### 6. Interview persistence and candidate imports (2026-12-20)

The [recruiter dashboard](https://chakra.superacharya.com/dashboard/interviews) now loads interviews and candidates from FastAPI. The browser sends the recruiter's Clerk token through `/api/v1/*`. FastAPI verifies the token and its authorized origin, scopes reads and writes to the recruiter, checks revisions to avoid overwriting edits and recognizes repeated save requests.

| Mode | Recruiter setup | Candidate access |
| --- | --- | --- |
| General | Paste the shared test and rubric. Activate the interview to get one public link. | Enter a name and email, then verify the email. |
| Personalized | Use a common role and rubric for one or more candidates. Supply each person's name, email and résumé, and confirm permission to process the materials. | Each link becomes available after that résumé is processed. The code goes to the email supplied by the recruiter. |

The personalized flow adds a **Candidates** step and keeps the single-person form available alongside bulk import. Recruiters can upload multiple PDFs or map up to 100 rows from a Google Forms or Microsoft Forms CSV export. The [example CSV](web/public/interview-candidates.csv) shows how to match local files by name. Shared Google Drive, OneDrive and SharePoint links must allow direct PDF downloads. The limits are 1 MB per CSV and 4 MB and 30 pages per PDF.

Drafts, activation, edits, duplication, pinning, pausing, archiving and restoring now survive a reload. The dashboard refreshes during processing and offers retries or replacement files when a source fails. Analytics counts candidates when they are added. Review actions and the activity feed still use local state.

### 7. Candidate context and retention (2026-12-20)

- FastAPI stores uploaded PDFs in the private Neon `uploads` bucket. Workers extract text from the résumé and optional LinkedIn profile PDF. The LinkedIn URL is a reference only. GitHub enrichment reads public, non-fork repository names, languages and descriptions.
- PostgreSQL tracks each source independently. Workers claim jobs with expiring leases, retry transient failures and keep a failed optional source from blocking a ready résumé.
- OpenAI `text-embedding-3-small` produces 1,536-dimensional vectors. Each passage retains its source and page or repository. The internal `processing.session_context(session, question)` checks the verified session and active interview before returning up to five passages for that candidate. General interviews return only the shared setup. Treat candidate materials as untrusted background. Scores will require evidence from the actual interview.
- Archiving invalidates existing links immediately. Restoring within 30 days cancels the scheduled purge. After that window, cleanup removes personalization sources, vectors, profile references and associated files while keeping candidate names and email addresses. Unclaimed uploads expire after a day.

### 8. Invitations and registration (2026-12-20)

Activating an interview opens **Invite candidates**. Recruiters can copy a link, share it on WhatsApp or email it through Resend. The invitation token travels in the URL fragment on `/invite`. The candidate page confirms the interview details and completes registration without requiring a Clerk account.

Resend verified `chakra.superacharya.com` for sending. The API uses a domain-restricted sending key and two published templates, `chakra-interview-invite` and `chakra-verification-code`. Both send from `Chakra <interviews@chakra.superacharya.com>`. Email retries reuse the same request key to prevent duplicate sends. The API limits sends, stores a keyed digest of each code, allows five attempts within ten minutes and issues a one-hour HTTP-only registration cookie after verification.

### 9. Production deployment and verification (2026-12-20)

| Service | Configuration |
| --- | --- |
| [Website](https://chakra.superacharya.com) | Vercel project `chakra-web`, root `web/`. Cloudflare publishes the DNS-only CNAME recommended by Vercel. The previous `chakra-web-two.vercel.app` address permanently redirects to the same path on the primary domain. |
| [FastAPI health](https://chakra-api.vercel.app/api/health) | Vercel project `chakra-api`, root `api/`. Next.js forwards `/api/v1/*` to FastAPI. The first entry in `WEB_ORIGIN` sets the email link origin. |
| Processing | Submissions start work immediately. The authenticated Vercel cron runs `/internal/maintenance` daily at 02:00 UTC. The standalone worker in [the API guide](api/README.md) handles more frequent retries and cleanup when running. |

**Domain checks.** Both authoritative Cloudflare nameservers and public resolvers returned the Vercel record. The development machine had cached a negative DNS result. Clearing its resolver cache restored access. A clean Chrome session loaded the homepage, sign-up and invitation pages over HTTPS. Opening the protected interview list redirected to sign-in. The workspace API rejected an unauthenticated request with HTTP 401.

**Automated checks.** A clean copy of the staged files passed `npm ci`, full Biome lint, three frontend tests and the Next.js production build. The build included the production API rewrite. Formatting the shared UI components and excluding nested Next.js output resolved the earlier lint failures. Ruff checks and formatting passed. Seven API tests passed against disposable PostgreSQL with pgvector, covering ownership, registration, source failures, candidate isolation, archive cleanup and provider contracts.

**Email checks.** The local FastAPI flow sent both templates to Resend's delivery simulator. Both were delivered with the expected HTML and plain text. Repeating an invitation returned the same email ID. The delivered code established a registration session and a second use was rejected. No real candidate was emailed.

### 10. Candidate memory and GitHub enrichment (2026-12-20)

Recruiters can include a LinkedIn profile PDF at creation or add it later in **Invite candidates** without replacing the invitation. A LinkedIn URL remains a reference. Chakra uses no paid proxy or automated LinkedIn scraping. The individual and CSV forms share the same permission check. Editing the materials clears that confirmation.

The processor prioritizes résumés, then LinkedIn PDFs. Once a résumé is ready, sharing works even if an optional source is unavailable. GitHub imports use the public REST API directly. New submissions can include project summaries, languages, README excerpts, author-matched commits and selected code additions. Excerpts require a recognized permissive license. Merge diffs are excluded. Earlier submissions retain their original metadata-only authorization.

The API and worker share a GitHub cooldown in Postgres. They serialize GitHub jobs, reserve the last ten reported requests for summaries and respect reset times. Without a token, the reader looks deeper into one project per profile. With a dedicated read-only token, it can inspect three. The dashboard distinguishes partial imports and quota delays. See the [worker setup](api/README.md#candidate-memory) and [source research](docs/research/candidate-enrichment.md).

The private `session_context` lookup checks registration and interview access again after embedding a query. It returns up to five distinct candidate passages with provenance and similarity. A temporary embedding outage preserves access to the rubric with empty background. Pausing or archiving invalidates processing leases. Workers check those leases between batches. Profile material can inform future questions. Scores still require timestamped interview evidence.

**Neon migration.** Rehearsed the repeatable schema upgrade twice on a temporary schema-only branch, then applied it to the linked production database over a direct connection. A fresh connection verified `sources.authorization_version`, the shared `github_quota` row, the `active_github_jobs` index and pgvector. Existing jobs default to authorization version 1.

**Checks.** The full suite passed 30 API tests including the opt-in OpenAI test. The clean release run passed 29 API tests with the paid check skipped, four frontend tests, Ruff, Biome and the Next.js production build. A synthetic two-candidate run with real OpenAI embeddings, simulated GitHub responses and local pgvector took 3.00 seconds for ingestion and 0.53 seconds for one query. A separate temporary-table check on Neon excluded the other candidate’s more similar passage. With GitHub paused, a local batch using simulated storage and embeddings processed 200 PDFs and unlocked 100 invitations. Twelve concurrent claims acquired one GitHub lease after the cooldown. Production throughput remains unmeasured.

### 11. Live interviews, recording and recruiter review (2026-12-20)

- Candidates can move from email verification to AI disclosure, consent, local device checks and a private room. Transcript only is the default. Optional recording captures both voices or the shared display with a webcam inset and both voices. A recruiter can waive camera or fullscreen checks. Losing a required device pauses the interview while the original deadline continues.
- FastAPI snapshots the role and rubric, dispatches the named LiveKit worker, and checks worker leases. Neon stores consent, a checkpoint, unique turns and the deadline. On personalized attempts, the worker retrieves background for the current skill. The handler rechecks candidate and lease after embedding. Pausing a role stops new starts only. Archive revokes live access.
- The worker uses Silero, Gnani Prisma v3.0, GPT-6 Luna and Gnani Timbre v3.0. LiveKit Egress writes private MP4 segments to Cloudflare R2. Signed recording events and reconciliation update the segment state. Playback checks recruiter ownership and expiry for every byte range. Deletion blocks replay immediately and removes the R2 media. Recording access expires 30 days after completion.
- The assessment uses completed conversation turns and the rubric. Each score requires a verbatim quote from a completed candidate turn. Missing evidence leaves a skill unscored. Recruiters inspect the transcript, jump to the recording and record a decision. Analytics show sampled latency, interruptions and reconnects.
- Applied the additive schema on production Neon and verified the 11 new tables. Released FastAPI and Next.js on Vercel. LiveKit Cloud reported one running worker in Mumbai. Configured the three signed Egress events and verified the sender key selection.

**Checks.** A clean install, Biome, four web tests, Next.js build, Ruff, six worker tests and 38 API tests passed. The paid embedding test was skipped in this run. Browser checks covered consent, microphone setup, failed join recovery and the architecture page at widths of 390 and 1290 pixels. A separate browser check used synthetic canvas tracks and a simulated room to verify the webcam inset, sharing stop and silent microphone at publication. Tests also covered lease revocation during retrieval and rejoining before the heartbeat timeout.

**One synthetic rehearsal.** A local browser, API and Python worker used an isolated database and inbox with live LiveKit Cloud, Gnani, OpenAI and R2 services. The general interview used a camera waiver. It produced 17 saved turns, one interruption, one reconnect and three citations that matched the transcript. The reviewer marked the report reviewed. Replay rejected an anonymous request and returned a valid byte range for an authorized request. After saving a local proof copy, the deletion check found zero remaining R2 objects for this interview. The same playback request then returned 404. The report remained readable.

**Recording and replay proof.** The 3-minute 40-second MP4 contains the shared test screen and both voices. The local replay page links the transcript and rubric citations to timestamps in the video. Verified decoding, playback, seeking and layout at desktop and mobile widths. The MP4 and replay page stay together outside the repository to keep interview media and transcripts out of Git.

**Release verification.** Vercel marked the [web deployment](https://vercel.com/anamasgards-projects/chakra-web/3Qr8BL8NvgZE9nidC5RXTwdKrwMT) and [API deployment](https://vercel.com/anamasgards-projects/chakra-api/7j2ko5KG8CaogC6hDv3dQVivDy2R) ready and assigned their production domains. The web build included `/invite`, `/dashboard/reviews` and `/architecture`. LiveKit Cloud registered worker `chakra` version `eriHPLHPUVUD` in `ap-south`. These checks covered deployment status. The live rehearsal used the local application before rollout.

**Limits.** Five browser estimates of speech end to playback had p50 of 3.90 s and p95 of 4.07 s. The synthetic voice led to transcription errors, including technical terms. One device-test phrase entered the transcript during refresh. The release resets readiness on rejoin and publishes silence until the server confirms readiness. This fix was checked offline. No additional provider interview was run.

---

### 12. Bilingual video interviews and screen setup (2026-12-20)

- Candidates choose Mateo with Gnani Avinash or Zahra with Gnani Shivani. Mateo is the default. The optional Simli video requires separate consent. The voice orb remains available if the candidate declines video, turns it off or loses the avatar connection. The worker keeps the selected voice and original deadline.
- The LiveKit room shows the webcam inset, current question and a collapsible transcript with names and timestamps. Candidates can mute, pause, resume, repeat a question and end the interview. Pause stops devices and recording while the clock continues. Explicit language requests and repeats stay out of scoring evidence.
- FastAPI snapshots the `voice-v2` consent and respects earlier consent on recovery. The browser confirms the selected audio subscription before the interviewer speaks. Simli receives directed interviewer audio and publishes its own audio and video. It cannot subscribe to candidate tracks. Recording follows the active speaker when the worker switches to direct voice.
- With screen recording selected, consent comes first, then a local monitor preview, camera and microphone checks, and fullscreen at the final step. Sharing a tab or window prompts a retry. A blank feed blocks confirmation. A small preview keeps the monitor stream active through device checks. Replacing a lost display during setup preserves completed input checks. Audio and transcript-only setups skip screen capture.
- Camera checks allow time for permission prompts and retry unreadable frames through a local canvas. If the detector is unavailable, candidates confirm a live preview. Disconnects and failed framing still require attention.

**Local verification.** A clean npm install, Biome, 12 web tests and a production build passed. Ruff checks and formatting passed in both Python projects. All 46 API tests passed on disposable pgvector, including live OpenAI embeddings. The agent passed 15 tests and its CLI import check. FastAPI health returned HTTP 200. Simli validated both preset IDs. Synthetic browser checks covered delayed permissions, rejected and blank shares, recovery, fullscreen loss and resume. A three-minute local interview also reached the end screen on Fedora.

**Test isolation.** An earlier desktop capture included a browser tab outside the intended test window. The temporary clip and extracted frame were removed. Automated screen tests should supply generated video tracks and keep access to the desktop disabled.

**Production release.** Commit `9d7e79b` shipped to [FastAPI](https://vercel.com/anamasgards-projects/chakra-api/C66CJSqUwmkK6UmioY9gU7dmysPX) and [Next.js](https://vercel.com/anamasgards-projects/chakra-web/5koPWmnRrUCNGVhdrwDpAqP9M8ww). LiveKit Cloud reported worker `chakra` version `5nDqGuoQXhR5` running in `ap-south`. The Simli key is a worker secret. FastAPI returned HTTP 200 on health and 401 for anonymous workspace access. The main site, invitation, architecture page and both preset images loaded.

**Hosted rehearsal.** A temporary Clerk development user created a general interview through the deployed API. Resend accepted a separate request to its test address. The send-only key cannot read an inbox, so the candidate used an isolated outbox with Chakra’s code generator and submitted the code to the hosted verification endpoint. Generated camera, microphone and screen tracks kept the desktop and real candidate data out of the call.

- LiveKit received Simli audio and a 1366 × 768 H.264 track. The hosted interview reached the end screen with four distinct saved turns, including two candidate answers. Three report citations matched the candidate transcript and timestamps. The recruiter saved a review.
- Anonymous replay returned 401. Owner-authorized byte ranges returned 206 and the full MP4 decoded with 1280 × 720 video and AAC audio. Deletion revoked playback with 404 and the API confirmed storage cleanup. The temporary interview records and Clerk test user were removed.
- The automated Chromium build lacked an H.264 decoder. The hosted run verified publication only for avatar video. In a separate offline Chrome check, a local LiveKit server sent synthetic H.264 video. Chrome displayed moving interviewer and webcam feeds, switched to the voice orb with the microphone and inset still active, and paused successfully. This leaves live Simli rendering and lip sync unverified in the hosted browser.

---

### 13. Evidence checks, recording downloads and voice recovery (2026-12-20)

**Release [`70ed602`](https://github.com/ANAMASGARD/Chakra/commit/70ed6021503f7643ba9f1b7e5c2beb7d5594603a0b1f7a91b08ef3055fbf48f8).** Both Vercel projects reported Ready for this commit. The [LiveKit Cloud worker](https://cloud.livekit.io/projects/d_chakra-c5xmms5m/agents/CA_MFncY3GL2WbJ) reported version `cG5ZHBzQqbEh` running with one replica in Mumbai (`ap-south`). The release checks used existing recordings and simulated speech. No additional paid interview ran.

#### What changed

- **Scoring.** The original validator accepted “I like coffee” as evidence for a hypothetical 5/5 in SQL indexing because the words appeared in the transcript. FastAPI still verifies the speaker, turn completion, exact quote and timestamp. A second pass with the same model now grades the excerpts against five scoring levels without seeing the proposed grade or rationale. A 4 needs separate quoted support for the action and its justification. A 5 also requires a failure case and a way to test the outcome. Disagreement or missing support leaves the skill unscored and suppresses the overall average. Earlier reports retain their scores and show a notice. A scored report can cost two model requests.
- **Timing and follow-ups.** Recruiters can select three minutes or enter any whole number from 3 to 60. The worker adapts the speech-end delay, screens the first complete question before synthesis and adjusts the next probe based on the answer and remaining time. It reserves the last 15 seconds for a brief English or Hindi closing when the conversation allows. The browser releases devices at the deadline. FastAPI requests a recorder stop immediately on pause or finish.
- **Recruiter replay.** Open a completed candidate in [Reviews](https://chakra.superacharya.com/dashboard/reviews) or [Candidates](https://chakra.superacharya.com/dashboard/candidates). Select a quote or transcript timestamp to seek. The player supports captions, ten-second skips, 0.5×–2× speed and full MP4 downloads. Paused interviews play in sequence with one download per recorded part. Deletion and expiry block new requests. Copies already downloaded remain with the recruiter. Transcript-only interviews have no recording.
- **Recovery.** Creating the room before listing dispatches fixed a reproduced HTTP 503 on the local LiveKit server. LiveKit delivers captions immediately. The browser now sends one request with the last saved turn ID every five seconds during steady conversation, with faster checks during setup. A replacement worker restores the latest 16 turns, topic and original deadline. Neon retains the full history and enforces unique turn IDs per attempt.
- **Observability.** A local OTLP/HTTP receiver confirmed a shared trace across dispatch, worker requests, FastAPI and browser playback events. The API exports latency histograms and event counters separately. Analytics shows p50 and p95 for turn detection, transcription, model response, speech synthesis and estimated playback. Browser audio levels approximate when a reply becomes audible.

#### Verification

| Check | Result |
| --- | --- |
| Next.js | 12 tests passed. Biome, TypeScript and the production build passed. |
| FastAPI | 59 tests passed on disposable PostgreSQL with pgvector. The paid embedding test was skipped. |
| LiveKit worker | 20 tests passed. The CLI import check passed. Ruff lint, formatting and lockfile checks passed for both Python projects. |
| Total | **91 offline tests passed, 1 paid test skipped.** Model doubles exercised evidence checks, adversarial answers, equivalent inputs and English/Hindi examples. Human calibration remains open. |
| Local failure test | Terminated a worker after its first synthetic turn in a local LiveKit room. A new worker resumed with the same deadline, preserved history and unique turn IDs. |
| Chrome | At 375 and 1366 pixels, checked three- and seven-minute settings, quote seeking, captions, 1.5× playback and a byte-for-byte MP4 download through FastAPI with synthetic storage. Also verified switching between parts. |
| Existing R2 recording | Matched the three-minute local attempt to a private 59,570,100-byte MP4 with 1280 × 720 H.264 video and AAC audio. The owner’s report included 12 turns and one playable part. Another owner received 404. The interview clock ran for 180 seconds. The raw video included about six extra seconds around capture. |

The local rehearsal used a separate database on the app served at port 3100. Its report belongs to [local Reviews](http://localhost:3100/dashboard/reviews). The default app on port 3000 and the production dashboard use separate workspaces. Keep recordings, personal data and access tokens out of Git.

#### Measurements and production checks

| Measurement | Scope and result |
| --- | --- |
| Voice baseline before the changes | Six playback estimates from one local interview gave a median of 1,550 ms and p95 of 4,838 ms. Targets are below 1,000 ms and 2,000 ms respectively. Post-release voice latency remains unmeasured. |
| Local API simulation | 24 concurrent test clients exercised 1,000 synthetic attempts with 12 seeded turns each. All 2,000 requests succeeded at about 288 requests/s. Transcript updates measured p50 78 ms and p95 95 ms. Worker heartbeats measured p50 79 ms and p95 162 ms. The test checked isolation and deadlines and excluded WebRTC, models, recording and external services. |
| Capacity projection | At 10,000 live interviews, five-second browser updates and 2.5-second worker heartbeats imply about 6,000 control requests/s before turn saves, startup or recovery. Live capacity at this scale remains untested. See the [architecture diagrams](https://chakra.superacharya.com/architecture) and [test instructions](api/README.md#monitoring-and-load-checks). |

- Applied the `turn_sequence` index on `chakra.turns (session_id, seq)` concurrently on production Neon and verified that PostgreSQL marked it valid.
- [Next.js deployment](https://vercel.com/anamasgards-projects/chakra-web/EqU9zeMx2UDHZEEzCti7tXKpG7Vp) served the homepage, invitation and updated architecture page with HTTP 200. The [FastAPI deployment](https://vercel.com/anamasgards-projects/chakra-api/HSkthLc7DJobLeKHtbpDHYxJb1NH) returned a healthy [status](https://chakra-api.vercel.app/api/health). Anonymous workspace access returned 401.
- Confirmed the Gnani, OpenAI and Simli secret names on the LiveKit worker. A targeted scan of the 35-file release diff found no matches for locally configured sensitive values or the credential patterns checked.

---

### 14. Production OpenTelemetry, Grafana and interview follow-ups (2026-12-20)

#### What changed

- **Follow-ups.** “Because I tested it” used to advance the interview on two keywords. Chakra now asks for a specific test case and its result. During a confirmed reply, the existing question model can request an early transition when the answer explains a relevant action, its rationale and concrete validation. The worker screens the question and strips the internal transition marker before speech and transcript storage. The two-probe limit, time budget, explicit skip and closing rules still apply. This uses no extra model request.
- **Tracing.** The worker and FastAPI send OTLP over HTTPS directly to Grafana Cloud. Each worker registration makes one authenticated check against `POST /internal/telemetry/check`. The API accepts a parent trace only from an authenticated worker on the control routes. The check uses a separate counter and opens no interview room.
- **Metrics.** `chakra.voice.latency` separates turn detection, transcription, model response, first token, synthesis and estimated browser playback. `chakra.voice.events` counts interruptions and connection changes. `chakra.voice.operations` distinguishes failed dispatches, expired starts, worker replacements and failed evaluations. A replacement can represent successful recovery. These signals do not influence grades.
- **Delivery and privacy.** Vercel flushes telemetry after the response and background tasks. Each process has a distinct metric identity. Skipping unchanged counters and histograms reduced exports from 39 to 5 in a local replay with 22 browser polls. The API limits exported metrics and labels to the approved set. Spans use route templates and omit transcript content, candidate identifiers and raw errors. The worker uses a private exporter and flushes at shutdown.
- **Operations.** Added a [six-panel dashboard for import](docs/observability/chakra-grafana.json) and a [verification guide](docs/research/grafana-cloud.md). The [architecture page](https://chakra.superacharya.com/architecture) explains how monitoring informs scaling decisions. Neon remains authoritative for turns, leases and deadlines. Redis is a future option if measurements show contention. The 10,000-interview figure remains a capacity projection.

#### Verification

| Check | Result |
| --- | --- |
| FastAPI | 65 tests passed on disposable PostgreSQL with pgvector. The live embedding test was skipped. |
| LiveKit worker | 25 tests passed, including vague English and Hindi answers, invalid transition markers, speculative replies and deadline handling. The CLI import check passed. |
| Next.js | 12 tests passed. Biome, TypeScript and the production build passed. Checked the built architecture page at 390 and 1366 pixels and verified keyboard access to the home link. |
| Total | **102 offline tests passed, 1 paid test skipped.** Ruff lint, formatting and lockfile checks passed for both Python projects. No paid provider calls were made for this release. |
| Local recovery | Terminated the worker after a synthetic turn in a local LiveKit room. Its replacement preserved history, unique turn IDs and the original deadline. All 17 interview spans shared one trace with resolved parent links. |
| Local collector | Received all six timing stages, interruptions, disconnects, reconnects and a simulated evaluation failure. The captured telemetry excluded the test answer, error text and credentials. |
| Dashboard | All seven PromQL queries parsed successfully. Import and rendered panels in the hosted stack remain unverified. |

#### Production deployments and evidence

- Vercel marked the [FastAPI deployment](https://vercel.com/anamasgards-projects/chakra-api/3Q2SixxKNf3pemJ4MeGAEYYcDBFe) and [Next.js deployment](https://vercel.com/anamasgards-projects/chakra-web/D82dWRaFsMffrSkVjcoUpkoegdda) ready. The [API health endpoint](https://chakra-api.vercel.app/api/health) and the live architecture page returned HTTP 200.
- LiveKit Cloud reported worker version `yX6mvSHrPqDg` running in `ap-south` with one replica. The authenticated registration check returned 200 and the anonymous check returned 403. Worker and API logs reported successful export with the same trace ID. The API also confirmed metric export.
- Rotated the Grafana ingestion credential and configured it only on the API and worker. Synthetic writes to the trace and metric endpoints both returned HTTP 200. Grafana's setup check confirmed ingestion. Separate Tempo and Prometheus queries returned 401 with the write credential, so stored production spans and metric values were not independently verified. Registration checks do not measure live speech latency.

---

### 15. Preserve the final answer before scoring (2026-12-20, local only)

**Reproduction at `696c664`.** A barrier held the last FastAPI turn request before the attempt lock. End let the evaluator read four turns and created one job. The fifth turn received HTTP 403. In a separate worker test, two queued turns survived but the third message emitted during close disappeared. The worker stopped listening before shutdown and marked failed HTTP saves as done.

**Change.** All normal end paths now fix the cutoff and stop capture before waiting for persistence. The same worker gets a non-renewable window ending 15 seconds after cutoff. It stops new input and questions, processes eligible late LiveKit events, seals the queue and verifies the ordered HTTP writes. FastAPI checks the authenticated acknowledgement against the committed turn count under the attempt lock. It clears the lease and creates the evaluation job atomically. A timeout or failed save preserves durable history for manual review without a score. Withdrawal and archive cancel the window. Candidate refresh resumes status checks, and recruiter reports refresh through finalization.

**Regression evidence.** The same barrier left four committed turns, zero jobs and zero evaluator calls while the fifth write was blocked. Releasing it yielded HTTP 200, five ordered turns, one evaluation and one report with the final quote at 17,300 ms. The worker test saved all three turns before acknowledging. Ten repetitions each of the blocked save, concurrent finish/acknowledgement and concurrent withdrawal passed. The suites also cover the original deadline, pauses, recording failure, duplicate and conflicting requests, rollback, lost responses, stale leases, interrupted speech, serverless recovery and private telemetry.

| Local check | Result |
| --- | --- |
| Baseline | 65 FastAPI, 25 worker and 12 web tests passed. One paid embedding test skipped. |
| Final | 93 FastAPI, 38 worker and 12 web tests passed. **143 passed, 0 failed, 1 paid test skipped.** Both Python lock checks, Ruff lint and formatting, agent CLI imports and local FastAPI health passed. |
| Frontend | Clean install, Biome, Next.js route type generation, TypeScript and production build passed. At 390 px a failed status poll offered retry, the incomplete result withheld score and decision actions, and the architecture page fit. |
| Browser and LiveKit | Chrome, local LiveKit, FastAPI and disposable pgvector ran a three-minute configuration ended early. The microphone was synthetic. A simulated worker supplied six conversation items. The browser ended while the last write was blocked and refreshed during the drain. One join, one worker claim, six unique turns, one evaluation and one report. The reviewer followed the exact citation and advanced the candidate. Transcript-only mode created zero recording segments. Separate audio and screen tests used simulated Egress. |
| Recovery and tracing | Killed a local worker after a saved turn. Its replacement restored history, unique IDs and the unchanged deadline. The local OTLP collector linked `control.ack`, `voice.finalize` and `evaluation.assess` on the same trace. One finalization span measured 884 ms in the blocked-write rehearsal. The exported data contained none of the synthetic answer or credential strings checked. |
| API simulation | 1,000 sessions with 12 seeded turns and 24 clients. All 2,000 requests passed at 283 requests/s. Pulse p50/p95 was 79.0/106.3 ms and heartbeat p50/p95 was 79.7/157.3 ms. This measures the control API only. |

**Rollout and limits.** [Protocol and deployment order](api/README.md#ending-an-interview-safely) · [LiveKit and Gnani findings](docs/research/final-turn.md). No migration, hosted change or paid call. Drain active interviews before updating the API and processor, worker, then web. No database protocol can reconstruct audio or events lost solely in a crashed process. Real STT timing, cloud Egress and production behavior still require an authorized live rehearsal.

---

### 16. Make the interview design visible (2026-12-20)

The homepage now links to [the architecture article](web/app/architecture/page.tsx) on desktop and mobile. We separated the live audio path from the saved interview state to explain why a refresh keeps the deadline. The article also shows why an unconfirmed final answer goes to manual review. The [README](README.md) includes four screenshots from local Chromium with synthetic data.

- Chromium checked navigation at 375, 1024 and 1440 pixels, keyboard access, consent gating and an invalid invitation in a fresh browser context. FastAPI health returned OK. No live voice room was started.
- Web lint, 12 tests and production build passed. The agent CLI and 38 tests passed. API lint and 93 tests passed on disposable pgvector. The opt-in synthetic embedding test passed separately.
- In this run 24 clients made 2,000 successful requests across 1,000 synthetic sessions at 222.9 requests/s. Transcript updates took 93.0 ms at p50 and 226.8 ms at p95. Heartbeats took 93.4 ms at p50 and 219.1 ms at p95. These timings cover FastAPI and Postgres only. The 10,000-call estimate remains a projection.

---

## Repository map (agent quick reference)

| Path | Role |
| --- | --- |
| `web/` | Next.js 16 App Router, Clerk, Drizzle, health routes |
| `web/app/page.tsx`, `web/app/_landing/` | Homepage, navigation, sample scorecard, and landing page styles |
| `web/public/landing/` | Chakra wordmark, hero ornament, and technology logos |
| `web/app/dashboard/` | Protected recruiter routes, sidebar, forms, dialogs and shared workspace state |
| `web/app/dashboard/interview-form.tsx`, `rubric-editor.tsx`, `interview-preview.tsx` | Interview setup, skill selection, candidate preview and recruiter review |
| `web/app/dashboard/workspace.ts`, `dashboard.tsx`, `api.ts` | Interview and candidate types, metrics, recruiter workspace refresh and authenticated requests |
| `web/app/dashboard/candidate-form.tsx`, `imports.ts`, `share.tsx` | Individual and bulk imports, processing status, retries and invitation sharing |
| `web/app/invite/` | Invitation, verification, consent, device setup, screen capture and live room |
| `web/app/dashboard/report.tsx`, `web/app/dashboard/recording-player.tsx` | Recruiter review, transcript navigation, captions, private replay and downloads |
| `web/app/architecture/`, `api/test_capacity.py` | Architecture diagrams, capacity assumptions and repeatable API simulation |
| `api/evidence.py`, `api/test_evidence.py` | Scoring anchors, blinded verification and evidence regression tests |
| `api/observability.py`, `agent/voice_trace.py` | OTLP export, trace propagation and voice timings |
| `api/test_observability.py`, `agent/test_voice_trace.py` | Authentication, export filtering, flush failures and worker registration checks |
| `docs/observability/chakra-grafana.json`, `docs/research/grafana-cloud.md` | Importable dashboard, queries and verification steps |
| `api/attempts.py`, `rooms.py`, `recordings.py`, `reports.py` | Attempt lifecycle, LiveKit, R2 and evidence checks |
| `web/components/ui/`, `web/components/charts/`, `web/components/shine.tsx` | Shared controls, charts and primary actions |
| `web/public/dashboard/` | Sample candidate portraits |
| `api/main.py`, `security.py`, `interviews.py`, `invitations.py` | FastAPI routes, Clerk verification, recruiter operations and candidate access |
| `api/database.py`, `schema.sql`, `materials.py`, `processing.py` | Neon schema, private storage, source processing, retrieval and cleanup |
| `api/github_projects.py`, `api/source_text.py` | GitHub request limits, source attribution and text cleanup |
| `api/test_interviews.py`, `api/test_sources.py`, `web/tests/candidate-import.test.ts` | API integration, retrieval, source and CSV import tests |
| `web/app/invite/screen-check.tsx`, `screen.ts`, `framing.ts` | Monitor selection, local preview and camera checks |
| `web/app/invite/stage.tsx`, `room-view.tsx`, `captions.ts` | LiveKit controls, speaker selection, orb, video and transcript |
| `agent/agent.py`, `agent/interviewer.py`, `agent/avatar.py`, `agent/captions.py` | Speech providers, bilingual pacing, Simli output, captions and recovery |
| `agent/Dockerfile`, `agent/livekit.toml` | LiveKit Cloud build and deployment target |
| `api/test_voice.py`, `agent/test_interviewer.py` | Consent, lease isolation, reconnects, recording, evaluation and turn behavior |
| `neon.ts` | Neon IaC (buckets, branch policy); `neon deploy` at repo root |
| `.neon` | Local link to the Neon project and branch |
| `.cursor/mcp.json` | Neon MCP for Cursor |
| `DEVLOG.md` | This file |

---

## Environment and secrets (agents: do not commit or print)

- Follow the [Grafana setup guide](api/README.md#grafana-cloud-free). Both services use `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`. Use `OTEL_EXPORTER_OTLP_HEADERS` on FastAPI and the decoded authorization value in `CHAKRA_OTLP_AUTHORIZATION` on the LiveKit worker. Keep ingestion credentials out of Next.js. Leave the endpoint unset to disable export.
- Worker flag `CHAKRA_PREEMPTIVE_GENERATION=1` permits one speculative model request on a short answer. It defaults off because discarded responses can consume credits.
- See [the API setup guide](api/README.md) and [variable names](api/.env.example). Keep database, storage, OpenAI, Resend, OTP and cron secrets server-side. Vercel uses the `CHAKRA_AWS_*` names for API storage. Keep `.env.local`, `.neon` and `.vercel/` out of Git.
- Set `CHAKRA_API_URL` before building the web app. Production uses `https://chakra-api.vercel.app`. The local default is `http://127.0.0.1:8000`.
- The [voice deployment guide](api/README.md#voice-worker-and-recording) covers the worker, LiveKit events and R2. FastAPI and the voice worker share `CHAKRA_WORKER_SECRET`. The worker uses `CHAKRA_INTERNAL_API_URL` for session control. Keep speech, model and storage credentials out of browser bundles and build logs.
- **`web/.env.local`:** `NEXT_PUBLIC_CLERK_*`, `CLERK_SECRET_KEY`, `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, Neon branch vars, Object Storage `AWS_*` vars.
- **Root `.env.local`:** may exist after `neon deploy`; web app reads **`web/.env.local`** when running from `web/`.
- Refresh Neon: `npx neon@latest env pull --file web/.env.local` from repo root (after `neon link` / branch checkout).
- Clerk keys: restore via `npx clerk@latest link` / `env pull` if missing — do not run `clerk init` on an already-linked app without user approval (risk of new app + key overwrite).

---

## Git history pushed to `main` (relevant)

| Commit | Summary |
| --- | --- |
| `fdebe78` | Clerk auth UI, dashboard redirect, proxy, shadcn |
| `2633955` | Neon link, `neon.ts`, Drizzle, health routes, README Neon section |
| `7c651a2` | Responsive homepage, Clerk account actions, and interactive sample scorecard |
| `0c03b29` | Recruiter navigation, interviews, candidate pipeline, reviews, analytics and settings |
| `a05ee8d` | Three-step interview setup, rubric editor, candidate preview and draft activation |
| `61298ab` | Recruiter persistence, candidate imports, pgvector retrieval, Resend registration and Vercel deployment |
| `f5c74ca` | GitHub enrichment, LinkedIn PDF fallback, shared quota handling and verified retrieval |
| `a22216e` | LiveKit interviews, reconnect recovery, R2 recording, transcript citations and recruiter decisions |
| `9d7e79b` | Consented video, LiveKit controls, live captions and setup recovery |
| `8c7325a` | Deployment records and hosted interview verification |
| `70ed602` | Evidence verification, custom durations, private downloads, voice timing, recovery and telemetry |
| `28cbf8a` | Interview release notes, verification results and deployment records |
| `696c664` | Grafana export and more specific follow-up questions |

Remote: `https://github.com/ANAMASGARD/Chakra.git` (branch `main`).

---

## Not done yet (intentional gaps)

- The final-answer protocol is local. Verify the deployed versions together and run an authorized immediate-End rehearsal with real speech before recording the hosted demonstration.
- The deployed app uses Clerk development credentials. Real inbox delivery and code entry together still need a hosted check.
- The hosted API and daily maintenance job are deployed. A continuously running hosted processing worker and delivery-event tracking remain open.
- GitHub runs anonymously until a dedicated public-read token is configured. Monitor quota delays and processing latency before increasing import volume.
- Production export is active. Check stored registration spans in Tempo, query the health counter in Prometheus and validate the imported dashboard with read access. Verify the new follow-up behavior and voice metrics during a separately authorized hosted interview.
- A recording check found avatar mouth movement during the four interviewer turns. Mixed audio leaves precise lip sync uncertain. Hosted checks still need to cover personalized retrieval, both voices, Hindi speech, worker replacement, reconnection and the new player together.
- Compare the new scores with human-reviewed examples, including paraphrases, adversarial responses and equivalent answers across languages. Measure the new voice latency distribution and live concurrency separately from the API simulation.
- The GitHub repository is private. Confirm evaluator access and prepare a shareable 3–5 minute walkthrough featuring a real interview before sending the submission.
- Plan versioned migrations for the FastAPI schema and the separate Drizzle schema before evolving production data.

---

## Suggested next steps for agents

1. Follow the [Grafana verification guide](docs/research/grafana-cloud.md) with read access separate from ingestion credentials. Use a controlled inbox for the next hosted registration test. Confirm that a second candidate cannot access the first candidate's materials.
2. With separate live-test approval, use an H.264-capable browser to check avatar rendering, bilingual speech, personalized retrieval, re-sharing and worker replacement. Verify that device checks stay out of the transcript.
3. Compare speech recognition against audio across accents and technical terms. Benchmark consented sessions at increasing concurrency before raising limits.

When you complete a milestone, add a dated subsection under **What was implemented** and update **Not done yet**.
