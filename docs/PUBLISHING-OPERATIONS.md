# VibeCritic Publishing Operations

## Automated publisher V3
The V3 publisher is the automated AI publishing workflow. The GitHub Actions workflow and the Cloudflare heartbeat Worker both declare five UTC trigger times per day (07:15, 10:15, 13:15, 16:15, and 19:15), plus manual dispatch. If both schedules are active, duplicate triggers are possible; concurrency serializes runs but does not deduplicate queued events. Confirm the deployed Worker configuration before assuming only one scheduler is active. Each run handles at most one article job.

## Safe completion criteria
A cycle is complete only when:
1. V3 reliability tests pass.
2. Candidate identity and two independent HTTPS source domains are validated.
3. The Arabic article passes length, structure, score, source, strengths and limitations checks.
4. A new Markdown file is created without overwriting any existing article.
5. The production content validation and Astro build pass.
6. The workflow commits the validated article and durable V3 state.
7. A later cycle confirms that the deployed public article URL returns the expected title.

A green workflow run or a successful build alone does not prove publication. Check the V3 job summary and live URL.

## Manual publishing
Manual editorial submissions remain isolated in manual-publishing/inbox and continue to use the dedicated manual publisher. The AI publisher must never alter manual articles.

## Provider safety
The provider router supports Gemini, Groq, Cloudflare Workers AI, OpenRouter, and OpenAI in that fallback order, but only providers with the required credentials are available. The current `publishing-v3.yml` passes Gemini, Groq, OpenRouter, and OpenAI secrets; it explicitly sets `PUBLISHER_V3_OPENAI_ENABLED: 'false'`, so OpenAI is not used by scheduled publishing. Cloudflare Workers AI is supported by the router but its credentials are not passed by this workflow. OpenRouter availability is checked against its free quota. Enabling OpenAI can incur API charges and must be a separate explicit decision. Secrets stay in GitHub Actions secrets and are never written to files or logs.
