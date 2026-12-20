# Chakra dev log

Memory for humans and coding agents: what exists today, why we chose it, and what to do next. Update this file when infrastructure or product boundaries change materially.

## Product direction (context)

Chakra is an **AI voice interviewer** for structured first-round technical screens. Recruiters define role, duration, and rubric; candidates join via a link; evaluations should be **evidence-backed** (transcript quotes, consistent rubric). Target split (see root `AGENTS.md`): **`web/`** Next.js UI, **`api/`** FastAPI for auth/consent/tokens/state/reports (planned), **`agent/`** LiveKit worker `chakra` for voice.

This log only covers work **completed in the repo** so far; voice pipeline and FastAPI persistence are largely still ahead.

---

## Decisions and rationale

### Why Neon (Lakebase Postgres on Neon)

We chose **Neon** as the primary **PostgreSQL** host for Chakra’s application data (and related Neon primitives), instead of a default shared Postgres on another platform.

**Scale-to-zero compute.** Neon separates **storage** from **compute**. When the database is idle, **compute can scale to zero** so you are not paying for an always-on instance during long quiet periods (side projects, pre-launch, nights/weekends). Storage is still billed; compute wakes on connection.

**Why that matters for developers.** On some free or small-tier Postgres offerings (often discussed in comparison to **Supabase** or similar), an **idle** database can **suspend** or require a **cold start** that feels like “the DB is dead” — the next query may be slow or fail until the instance wakes, and local dev can be frustrating when you step away and come back. Neon’s model is built around **serverless Postgres**: wake on demand without the same “manually revive the project” workflow. We still use **pooled `DATABASE_URL`** for the app and **`DATABASE_URL_UNPOOLED`** for schema tools (Drizzle `push` / migrations), per Neon guidance.

**Other Neon capabilities we aligned with.** Same platform provides **branching** (copy-on-write branches for features and previews), **Object Storage** (S3-compatible, branches with the project), and optional MCP/CLI for agents. We declared an `uploads` bucket in `neon.ts` for future interview artifacts (recordings metadata, exports) without adopting a separate S3 account yet.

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

FastAPI may use its own Python driver/ORM later; the **current** typed SQL layer for the Next.js app is Drizzle.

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

**Data boundary.** The six views share one typed sample workspace. Adding a candidate or marking an interview reviewed updates the relevant lists and metrics as the recruiter navigates. Reloading resets those changes. The preview sends no invitations and makes no hiring decisions.

**UI components.** The dashboard uses shadcn/ui, Recharts for trends, Dashboardcn for the funnel and progress bars, and Bklit UI for the gauge. The landing page and dashboard share the same shine effect for primary actions.

**Verification.** The production build, TypeScript and changed-file lint passed. Full lint still reports pre-existing errors in shared components, a hook and local build output. Browser checks with a mock recruiter covered desktop and mobile navigation, keyboard shortcuts, filters, CSV export, review updates and theme persistence. Signed-out requests to the protected workspace redirected to Clerk. The retired Jobs, Offers, Feedback and AI Insights URLs returned 404.

### 5. Create Interview flow (2026-12-20)

Recruiters now create and edit interviews in a three-step dialog. The form keeps entered values when moving between steps and uses the dashboard’s light and dark themes and shared shine buttons.

1. **Details** — Enter a role title, choose a duration from 15 to 60 minutes and optionally describe the role. The candidate preview updates as the recruiter types, introduces Chakra as the AI interviewer and explains that recording and transcription require consent.
2. **Rubric** — Choose suggested skills based on the role, enter custom criteria or paste one per line. The editor removes duplicates and includes the last typed skill even if the recruiter skips **Add**.
3. **Review** — Check the setup and jump back to edit either section. A title is enough to save a draft at any step. Activation also requires at least one skill. Editing a paused interview keeps it paused.

Saving a new interview or draft opens `/dashboard/interviews`. Changes stay in the sample workspace until reload. The preview sends no invitations, collects no consent and records no audio.

**Verification.** The production build, TypeScript and dashboard lint passed. Browser checks with a mock recruiter covered mobile and desktop layouts, both themes, keyboard navigation, validation, drafts, activation and edits. Axe reported no violations across the three steps. Full web lint still reports 35 existing errors in shared components, a hook and generated build output.

---

## Repository map (agent quick reference)

| Path | Role |
| --- | --- |
| `web/` | Next.js 16 App Router, Clerk, Drizzle, health routes |
| `web/app/page.tsx`, `web/app/_landing/` | Homepage, navigation, sample scorecard, and landing page styles |
| `web/public/landing/` | Chakra wordmark, hero ornament, and technology logos |
| `web/app/dashboard/` | Protected recruiter routes, sidebar, forms, dialogs and shared workspace state |
| `web/app/dashboard/interview-form.tsx`, `rubric-editor.tsx`, `interview-preview.tsx` | Interview setup, skill selection, candidate preview and recruiter review |
| `web/app/dashboard/workspace.ts`, `sample-workspace.ts` | Interview and candidate types, derived metrics and fictional records |
| `web/components/ui/`, `web/components/charts/`, `web/components/shine.tsx` | Shared controls, charts and primary actions |
| `web/public/dashboard/` | Sample candidate portraits |
| `api/` | FastAPI stub (`GET /api/health` only) — planned owner of tokens, consent, reports |
| `agent/` | LiveKit agent (Python) — voice pipeline |
| `neon.ts` | Neon IaC (buckets, branch policy); `neon deploy` at repo root |
| `.neon` | Local link to the Neon project and branch |
| `.cursor/mcp.json` | Neon MCP for Cursor |
| `DEVLOG.md` | This file |

---

## Environment and secrets (agents: do not commit or print)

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
| `feat(web): guide recruiters through interview creation` | Three-step interview setup, rubric editor, candidate preview and draft activation |

Remote: `https://github.com/ANAMASGARD/Chakra.git` (branch `main`).

---

## Not done yet (intentional gaps)

- **Interview setup** — persist drafts, role context, duration, rubric and status through authorized FastAPI endpoints. Validate activation on the server and generate shareable candidate links.
- **Recruiter data** — connect candidates, invitations and review decisions to FastAPI and derive analytics from recorded events.
- **Interview reports** — the homepage scorecard and dashboard reviews use local examples. Live scoring and transcript verification still need the interview and reporting APIs.
- **FastAPI ↔ Clerk verification**, room tokens, interview state, checkpoints, reports (per `AGENTS.md`).
- **LiveKit agent** end-to-end with Gnani stack in production room.
- **Production Vercel** env: copy Neon + Clerk vars; no secrets in repo.
- **Drizzle migrations workflow** — currently `db:push` for dev; move to `generate` + `migrate` when schema stabilizes.
- **Clerk user → Neon rows** — no `users` table synced to Clerk IDs yet (only `db_health_checks` probe).
- **Object storage** — health probe only; no upload UX or retention policy in app code.

---

## Suggested next steps for agents

1. Design **domain schema** (orgs, roles, interviews, sessions, turns, rubric scores) in `web/db/schema.ts` or split migration ownership with `api/` per architecture decision.
2. Protect recruiter APIs with **`auth()`** / `auth.protect()` and pass Clerk JWT to FastAPI when that layer exists.
3. Keep **`neon checkout <feature> --create`** for risky schema experiments on a branch before touching `production`.
4. After schema changes: `npm run db:push` (or migrations) and re-run `npm run lint && npm run build` in `web/`.

When you complete a milestone, add a dated subsection under **What was implemented** and update **Not done yet**.
