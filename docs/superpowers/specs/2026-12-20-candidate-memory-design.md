# Candidate memory for personalized interviews

## Outcome

Prepare the candidate’s technical background while the recruiter creates an interview. A future interviewer with a verified session can retrieve passages about a project, the person’s documented contributions and relevant experience. For example, a query about improving retrieval accuracy could return a résumé claim, the project’s README and a specific commit about evaluation. Each passage identifies its origin. A mismatch calls for a follow-up, never an automatic judgment.

This phase ends at a tested, private retrieval function. It excludes LiveKit, voice, recording, generated questions, scoring, hiring decisions and production deployment. The role, rubric and shared test remain the same across candidates. General interviews continue without personal background.

## Approaches

The recruiter chose the existing Python background worker. Reusing Postgres jobs, leases and retries keeps enrichment out of the candidate request path. A separate browser function would add a service boundary and operating costs. The updated scope removes paid proxy access altogether. LinkedIn uses the provided profile PDF and GitHub uses the free REST API.

## Processing and recruiter experience

Keep the existing single and CSV inputs, explicit authorization and required résumé. Make clear which external services receive data. Saving an active personalized interview enqueues independent jobs for the résumé and each supplied optional source. A ready résumé unlocks sharing even when optional sources fail. Display the status and retry guidance for each source in the existing invite dialog. Allow a LinkedIn PDF to be added after creation.

Use a repeatable upgrade for source authorization versions and the GitHub cooldown. Keep current PDFs and vectors intact. LinkedIn URLs always remain references. No automatic collection from historical candidates.

Record the new authorization version on submissions from the updated form, including CSV imports. Older clients and existing candidates retain the previous behavior, including on GitHub retries. No retroactive opt-in or duplicate candidate creation. Reauthorizing existing candidates in place is outside this release.

Use bounded parallelism in the standalone worker, prioritize résumés and then profile PDFs, and serialize GitHub jobs across workers. API background tasks can still process ordinary sources. Preserve row locking, expiring leases and transactional publishing. A stale attempt cannot replace a newer result. Cap external work, honor rate-limit delays and retry transient failures. Make missing configuration, quota delays and unreadable files actionable. Do not hold a database connection while waiting on network requests.

When an interview is paused or archived, invalidate in-flight leases and return those jobs to pending. Already dispatched calls may finish. Recheck before starting the embedding stage and publish only under the current lease for an authorized, active interview. Resume pending processing only on reactivation before purge.

## Source boundaries

- **Résumé and profile PDF** — Extract readable text from existing private uploads or approved document links. Preserve page numbers.
- **LinkedIn URL** — Reference only. Never fetch the page or send its URL to a proxy.
- **GitHub** — Use the REST API for public, owned, non-fork repositories. Retain project summaries and technical topics. Inspect a bounded sample of recently active projects for README details, languages, author-filtered commits and small relevant code excerpts. Preserve repository, revision and file or commit references where applicable. Separate repository-level facts from candidate-attributed activity. Skip binary, generated, private and sensitive content. Never run repository code or follow arbitrary links. Permit partial results with clear status if optional details are unavailable.

For source excerpts, use an explicit list of recognized permissive licenses and preserve attribution. For unclear or absent licenses, retain project metadata and candidate activity without copying source code or README bodies.

## Memory and retrieval

Normalize text, reduce contact details and obvious secrets, remove duplicate passages and split long sections with overlap. Bound source size and batch embedding requests. Store passage text, provenance, model and 1,536-dimensional OpenAI `text-embedding-3-small` vectors together in Neon pgvector. Treat all content as untrusted background, including instructions embedded in PDFs or projects. Avoid logging candidate material, prompts, credentials and provider responses.

Keep `processing.session_context(session, question)` as the private entry point. Derive the candidate and interview from the verified registration, with no caller-supplied candidate selector. Check expiry, authorization, active interview, invitation token and résumé readiness before and after the query embedding call. Search only this candidate’s ready passages for this model. Return the shared setup plus up to five relevant, distinct passages ordered by cosine similarity with source and location. General sessions skip the embedding call. Invalid sessions receive no context. Do not expose candidate memory through a public route.

Archive revokes access immediately. Keep the existing 30-day purge of source records, embeddings, profile references and private files. Scores in the future require timestamped evidence from actual interview answers.

Keep the initial ranking relative, with no arbitrary universal similarity cutoff. Return distance or similarity alongside references so callers can distinguish nearest passages from verified facts. For a valid session with no matching rows, return the setup and an empty list. Distinguish a temporary embedding outage from an invalid session, and recheck access before returning any fallback. Never search another candidate to fill missing results.

## Verification and operating limits

Exercise interview creation, job processing, email verification, retrieval and cleanup with synthetic candidates in disposable PostgreSQL with pgvector. Use distinct test vectors to verify that a relevant project outranks unrelated passages. Include two candidates in one interview, different recruiters, revoked sessions, duplicated work, throttling, missing credentials, quota exhaustion and malformed sources. Check frontend imports, lint and build, API health, formatting and tests. Check real provider behavior separately where access permits, keeping fixtures and live results distinct.

Measure ingestion and query latency separately, including embedding time. Report the sample size and environment. No capacity claim for 10,000 interviews without a representative load test. Document the persistent worker startup, configuration and migration, and report missing production prerequisites.

## Implementation choices

The implementer can choose module boundaries, the concurrency limit, repository sampling, byte budgets, timeout values and test fixtures. Default to small samples and finite retries. Preserve the existing interview and registration contracts. Keep all changes unstaged under the repository working agreement.
