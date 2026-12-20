# Chakra

An AI-powered voice interviewer platform for conducting structured technical interviews.

## Tech Stack

| Technology | Purpose |
|---|---|
| Next.js | Frontend |
| TypeScript | Type safety |
| Tailwind CSS | Styling |
| FastAPI | Backend |
| LiveKit Agents | AI agent framework |
| Gnani Prisma | Speech-to-text |
| GPT-6 Luna | Language model |
| Gnani Timbre | Text-to-speech |
| Silero VAD | Voice activity detection |
| OpenTelemetry | Observability |

## Project Structure

- web/ — Next.js application
- api/ — FastAPI backend
- agent/ — LiveKit voice agent

## Deployments

[Chakra](https://chakra.superacharya.com) runs on the `chakra-web` Vercel project. The Next.js app forwards `/api/v1/*` to `chakra-api` using the build-time `CHAKRA_API_URL` setting. FastAPI exposes a [health check](https://chakra-api.vercel.app/api/health). See the [API guide](api/README.md) for the database, file processing and Resend setup.

The projects use `web/` and `api/` as their respective root directories. Run manual Vercel deployments from the repository root, selecting the project with `--project chakra-web` or `--project chakra-api`. Run `vercel deploy --dry --project <project>` to review files before uploading.

## Neon (database)

- **Project:** Chakra (`lingering-recipe-13505170`), branch `production` (see git-ignored `.neon`).
- **IaC:** `neon.ts` at the repo root (`uploads` object-storage bucket). Apply with `npx neon@latest deploy` from the repo root.
- **Env:** `npx neon@latest env pull --file web/.env.local` merges Neon vars into the Next.js app (Clerk keys stay in the same file).
- **ORM:** Drizzle (`drizzle-orm@rc`) in `web/` with Neon HTTP driver (`@neondatabase/serverless`). Schema in `web/db/schema.ts`; push with `cd web && npm run db:push`.
- The local probes `GET /api/health/db` and `GET /api/health/storage` write test data. They are disabled on Vercel.

**Cursor:** Neon MCP in `.cursor/mcp.json` (`https://mcp.neon.tech/mcp`). Reload MCP and complete OAuth when prompted.

Optional Neon agent skills (not in this repo): `neon skills -y -a cursor -s neon -s neon-postgres` — see [Neon agent tooling](https://neon.com/docs/ai/ai-agents-tools.md).
