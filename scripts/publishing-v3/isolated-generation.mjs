import fs from "node:fs/promises";
import path from "node:path";
import { collectEvidence } from "./sources.mjs";

const outputDir = path.resolve("artifacts/v3-isolated");
const mode = process.env.V3_ISOLATED_MODE || "research";
const type = String(process.env.V3_ISOLATED_CANDIDATE_TYPE || "").trim();
const id = String(process.env.V3_ISOLATED_CANDIDATE_ID || "").trim();
const title = String(process.env.V3_ISOLATED_CANDIDATE_TITLE || "").trim();

function assertResearchOnly() {
  if (mode !== "research") {
    throw new Error("This isolated runner is research-only. AI generation is disabled.");
  }
  if (process.env.OPENAI_API_KEY || process.env.PUBLISHER_V3_OPENAI_ENABLED === "true") {
    throw new Error("OpenAI credentials or generation flag detected; refusing to run.");
  }
  if (!["game", "movie", "series"].includes(type)) {
    throw new Error("V3_ISOLATED_CANDIDATE_TYPE must be game, movie, or series.");
  }
  if (!/^\d+$/.test(id)) {
    throw new Error("V3_ISOLATED_CANDIDATE_ID must be a numeric catalog ID.");
  }
  if (!title) throw new Error("V3_ISOLATED_CANDIDATE_TITLE is required.");
  if (type === "game" && !process.env.RAWG_API_KEY) {
    throw new Error("RAWG_API_KEY is required for game research.");
  }
  if (type !== "game" && !process.env.TMDB_API_KEY) {
    throw new Error("TMDB_API_KEY is required for movie/series research.");
  }
}

function markdownReport(evidence) {
  const sources = (evidence.sources || []).map((source, index) =>
    `${index + 1}. **${source.name || "Source"}** (${source.kind || "unclassified"})\n   - URL: ${source.url || "not supplied"}\n   - Extract: ${String(source.extract || "").slice(0, 900).replace(/\n/g, " ")}`
  ).join("\n\n");
  const summary = evidence.researchSummary || {};
  return [
    "# V3 Isolated Research Report",
    "",
    `- Work: ${evidence.title}`,
    `- Type: ${evidence.type}`,
    `- Catalog ID: ${evidence.sourceId}`,
    `- Collected: ${evidence.collectedAt}`,
    `- Mode: research only (no AI generation, no publishing)`,
    `- Readiness: ${evidence.reviewReadiness}`,
    `- Readiness reason: ${evidence.reviewReadinessReason}`,
    `- Release date: ${evidence.releaseDate || "not supplied"}`,
    `- Catalog rating: ${evidence.rating ?? "not supplied"} / ${evidence.ratingScale ?? "n/a"} (${evidence.votes ?? 0} votes)`,
    `- Trailer: ${evidence.youtubeVideoId ? "https://www.youtube.com/watch?v=" + evidence.youtubeVideoId : "not found"}`,
    "",
    "## Research diagnostics",
    "",
    `- Feeds searched: ${summary.feedsSearched ?? 0}`,
    `- Feed items: ${summary.feedItems ?? 0}`,
    `- Candidates found: ${summary.candidatesFound ?? 0}`,
    `- Articles fetched: ${summary.articlesFetched ?? 0}`,
    `- Independent reviews collected: ${summary.independentReviewCount ?? 0}`,
    `- Distinct review publishers: ${(summary.distinctReviewPublishers || []).join(", ") || "none"}`,
    `- Official source collected: ${Boolean(summary.officialSourceCollected)}`,
    "",
    "## Collected sources",
    "",
    sources || "No sources were returned.",
    "",
    "## Safety boundary",
    "",
    "This run only calls collectEvidence() and writes these report files under artifacts/v3-isolated/. It does not call article generation, editorial AI review, publishing, or modify src/content/reviews/."
  ].join("\n");
}

await fs.mkdir(outputDir, { recursive: true });
const startedAt = new Date().toISOString();

try {
  assertResearchOnly();
  // Research-only runs deliberately exclude optional OMDb credentials as well.
  delete process.env.OMDB_API_KEY;
  const evidence = await collectEvidence({ type, id, name: title, preview: false, researchOnly: true });
  const payload = {
    status: "completed",
    mode: "research",
    startedAt,
    finishedAt: new Date().toISOString(),
    candidate: { type, id, requestedTitle: title },
    evidence
  };
  await fs.writeFile(path.join(outputDir, "evidence.json"), JSON.stringify(payload, null, 2) + "\n");
  await fs.writeFile(path.join(outputDir, "report.md"), markdownReport(evidence) + "\n");
  console.log(JSON.stringify({
    status: payload.status,
    candidate: payload.candidate,
    readiness: evidence.reviewReadiness,
    sourceCount: evidence.sources?.length || 0,
    independentReviewCount: evidence.editorialReviewSources || 0,
    trailerFound: Boolean(evidence.youtubeVideoId),
    artifactDirectory: "artifacts/v3-isolated"
  }, null, 2));
} catch (error) {
  const failure = {
    status: "failed",
    mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    candidate: { type, id, requestedTitle: title },
    error: String(error?.stack || error)
  };
  await fs.writeFile(path.join(outputDir, "failure.json"), JSON.stringify(failure, null, 2) + "\n");
  console.error(failure.error);
  process.exitCode = 1;
}
