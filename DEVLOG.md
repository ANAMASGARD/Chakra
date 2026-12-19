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

---

## Repository map (agent quick reference)

| Path | Role |
| --- | --- |
| `web/` | Next.js 16 App Router, Clerk, Drizzle, health routes |
| `web/app/page.tsx`, `web/app/_landing/` | Homepage, navigation, sample scorecard, and landing page styles |
| `web/public/landing/` | Chakra wordmark, hero ornament, and technology logos |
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
| `feat(web): build the Chakra landing page` | Responsive homepage, Clerk account actions, and interactive sample scorecard |

Remote: `https://github.com/ANAMASGARD/Chakra.git` (branch `main`).

---

## Not done yet (intentional gaps)

- **Recruiter dashboard** — the landing page links to the protected route, which is still a placeholder.
- **Interview reports** — the homepage scorecard uses local examples. Live scoring and transcript verification still need the interview and reporting APIs.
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
