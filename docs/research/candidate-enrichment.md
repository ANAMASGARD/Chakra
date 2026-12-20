# Candidate enrichment for personalized interviews

## LinkedIn access

The selected approach uses candidate-provided LinkedIn profile PDFs. Profile links are references only. [LinkedIn’s User Agreement, §§8–8.2](https://www.linkedin.com/legal/user-agreement) restricts automated access. The [Profile API](https://learn.microsoft.com/en-us/linkedin/shared/integrations/people/profile-api) requires approval and permits storage only for the authenticated member with their permission. The [code100x endpoint](https://github.com/code100x/ai-interviewer/blob/5438b4a18f42cd31140989ffc5c04b33a0446761/apps/backend/index2.js#L89-L153) returns rendered HTML through a paid proxy. Chakra avoids that cost and dependency.

## GitHub context

The [reference helper](https://github.com/code100x/ai-interviewer/blob/5438b4a18f42cd31140989ffc5c04b33a0446761/apps/backend/scrapers/github.ts#L6-L15) returns repository names, descriptions and stars. For a small sample of [public, owned repositories](https://docs.github.com/en/rest/repos/repos#list-repositories-for-a-user), skip forks and collect the [README](https://docs.github.com/en/rest/repos/contents#get-a-repository-readme), a short [source excerpt](https://docs.github.com/en/rest/repos/contents#get-repository-content) and recent [commits filtered by author](https://docs.github.com/en/rest/commits/commits#list-commits). Keep repository, path and revision with each excerpt. Repository ownership alone cannot establish who wrote a file.

Cap requests and bytes. [GitHub’s primary limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) are 60 requests per IP per hour anonymously and typically 5,000 per authenticated user per hour. [GitHub recommends](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) making requests serially and respecting `Retry-After` and `X-RateLimit-Reset`.

Use personal data only for the [candidate-authorized purpose](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies#8-privacy). Respect [repository licenses](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository). Exclude credentials, contact details and unrelated contributors. Never execute code or follow [instructions embedded in external content](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html).

## Retrieval and evidence

Reuse [candidate sources and passages](../../api/schema.sql) and the private [session lookup](../../api/processing.py). It rechecks authorization after embedding, filters ready passages by participant and model, then returns up to five by [pgvector cosine distance](https://github.com/pgvector/pgvector#querying). General interviews get no background. Use retrieved context to ask questions. [Scoring requires verified, timestamped candidate quotes](../../AGENTS.md#interview-rules).

## Speed and verification

Chakra currently [embeds up to 16 passages per request](../../api/processing.py) with [OpenAI `text-embedding-3-small`](https://developers.openai.com/api/docs/guides/embeddings/). The [extractor](../../api/materials.py) caps each source at 64 passages. With three sources that is at most 192 passages per candidate. [Neon supports pgvector](https://neon.com/docs/extensions/pgvector), and [pgvector recommends considering ordinary indexes for selective filters](https://github.com/pgvector/pgvector#filtering). Chakra already indexes candidate and source IDs. Measure exact search on that small subset before considering a global approximate index.

The [retrieval tests](../../api/test_interviews.py) now include distinct vectors and an opt-in OpenAI check with synthetic candidates. They check both the returned passage and its source. Track résumé readiness, optional source completion, query embedding time and database search time separately. The [10,000-interview target](../../AGENTS.md#submission) remains a capacity goal until measured.
