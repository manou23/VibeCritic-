# VibeCritic Publishing Engine V3

V3 is a clean, isolated publishing engine. It does not import V2 runtime modules.

## Pipeline
1. Discover one unpublished candidate from TMDB or RAWG with a verified release date in 2024 or later; reject pre-2024, missing, and invalid dates. Future-dated candidates remain eligible only when explicitly marked as a near-term preview.
2. Collect catalog metadata, an encyclopedia article extract, an official website extract when available, and a verified official trailer.
3. Search Google News RSS with three title-specific query variants and Bing News RSS with two additional variants; follow candidate links and retain only full-text reviews from the trusted publisher allowlist.
4. Deduplicate reviews by publisher domain, extract substantive article text from structured article data or article/main paragraphs, and require at least two distinct trusted publishers with 500+ characters each before a scored editorial review is eligible.
5. Record source coverage and publisher diversity in the evidence dossier. The writer must cite named publishers in the article body, compare their points of agreement/disagreement, and keep catalog facts, official statements, critic opinions, and VibeCritic synthesis separate.
6. Validate identity, source domains, and evidence completeness.
8. Generate one complete Arabic critical review using OpenAI only, without changing the configured writing provider.
9. Validate length, score fields, pros/cons, verdict, and sources.
10. Create a new Markdown file with exclusive-create semantics; never overwrite existing content.
11. Verify the public article URL before marking the job published.

## Reliability
- A filesystem lock prevents overlapping local runs; GitHub Actions concurrency provides the hosted lock. A separate Cloudflare Cron Worker dispatches the workflow every 15 minutes; GitHub's daily schedule is only a backup.
- State is versioned and atomically replaced.
- Jobs are resumed from durable state and retried with bounded exponential backoff.
- A failed generation is never published.
- Provider allowlisting is explicit. OpenRouter is restricted to model IDs ending in :free.
- The workflow runs tests before every publishing cycle and commits state even when a cycle fails. The heartbeat uses the GH_ACTIONS_TOKEN secret and a fine-grained GitHub token limited to Actions: Read and write on this repository.
- No paid provider or paid fallback is permitted by the V3 provider router.

## Safety boundaries
- Existing manual reviews are not modified.
- The publisher creates files with exclusive-create semantics and refuses to overwrite.
- A successful build is not considered a successful publication; the live article URL must be checked.
- V3 is not activated until the migration PR passes CI and deployment configuration is verified.
