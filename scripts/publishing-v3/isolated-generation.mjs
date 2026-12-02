import fs from "node:fs/promises";
import path from "node:path";
import { collectEvidence } from "./sources.mjs";
import { validateEvidence } from "./core.mjs";
import { writeArticle } from "./writer.mjs";
import { renderMarkdown } from "./publisher.mjs";

function required(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new Error("Missing required isolated-test setting: " + name);
  return value;
}

function candidateFromEnv() {
  const type = required("V3_ISOLATED_CANDIDATE_TYPE");
  const id = required("V3_ISOLATED_CANDIDATE_ID");
  const name = required("V3_ISOLATED_CANDIDATE_TITLE");
  if (!["game", "movie", "series"].includes(type)) throw new Error("Candidate type must be game, movie or series");
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Candidate ID contains unsupported characters");
  return { type, id, name };
}

function outputDirectory() {
  const target = path.resolve(process.env.V3_ISOLATED_OUTPUT_DIR || "artifacts/v3-isolated");
  const protectedPaths = [
    path.resolve("src/content/reviews"),
    path.resolve("data/publisher-v3-state.json"),
    path.resolve("data/publisher-v3.lock")
  ];
  if (protectedPaths.some(item => target === item || target.startsWith(item + path.sep))) {
    throw new Error("Isolated output path overlaps a protected production path");
  }
  return target;
}

async function saveJson(directory, name, value) {
  await fs.writeFile(path.join(directory, name), JSON.stringify(value, null, 2) + "\n", "utf8");
}

async function main() {
  const mode = process.env.V3_ISOLATED_MODE || "research";
  if (!["research", "generate"].includes(mode)) throw new Error("V3_ISOLATED_MODE must be research or generate");
  if (mode === "generate") {
    // This guard runs before evidence collection or any model/API request.
    if (process.env.V3_ISOLATED_CONFIRM_OPENAI !== "YES") {
      throw new Error("Generation blocked: set V3_ISOLATED_CONFIRM_OPENAI=YES to authorize a potentially billable OpenAI request");
    }
    required("OPENAI_API_KEY");
    process.env.PUBLISHER_V3_OPENAI_ENABLED = "true";
    // The isolated test exercises the existing OpenAI writer only; do not call
    // the optional Gemini editorial reviewer or another model provider.
    process.env.GEMINI_API_KEY = "";
  }

  const candidate = candidateFromEnv();
  const evidence = await collectEvidence(candidate);
  validateEvidence(evidence);

  const directory = outputDirectory();
  await fs.mkdir(directory, { recursive: true });
  await saveJson(directory, "evidence.json", evidence);

  const evidenceSummary = {
    title: evidence.title,
    type: evidence.type,
    sourceId: evidence.sourceId,
    reviewReadiness: evidence.reviewReadiness,
    reviewReadinessReason: evidence.reviewReadinessReason,
    independentReviewCount: evidence.editorialReviewSources,
    distinctReviewPublishers: evidence.researchSummary?.distinctReviewPublishers || [],
    researchSummary: evidence.researchSummary
  };

  if (mode === "research") {
    await saveJson(directory, "result.json", { mode, candidate, evidence: evidenceSummary, generated: false });
    console.log("V3 isolated research complete:", JSON.stringify(evidenceSummary));
    return;
  }

  if (evidence.reviewReadiness !== "review") {
    throw new Error("Isolated generation requires two or more independent full-text critical reviews; refusing audience-only, preview or limited evidence");
  }

  const generated = await writeArticle(evidence);
  if (generated.article.reviewMode !== "review") throw new Error("Isolated generation did not produce a scored editorial review");
  const markdown = renderMarkdown(generated.article);

  await saveJson(directory, "article.json", generated.article);
  await fs.writeFile(path.join(directory, "article.md"), markdown, "utf8");
  await saveJson(directory, "result.json", {
    mode,
    candidate,
    evidence: evidenceSummary,
    generated: true,
    provider: generated.provider,
    tokens: generated.tokens,
    requests: generated.requests,
    editorialReview: generated.editorialReview || null,
    quality: generated.quality
  });
  console.log("V3 isolated generation complete:", JSON.stringify({
    title: generated.article.title,
    score: generated.article.score,
    provider: generated.provider,
    tokens: generated.tokens,
    requests: generated.requests,
    outputDirectory: directory
  }));
}

main().catch(error => {
  console.error("V3 isolated generation failed:", String(error?.message || error));
  process.exitCode = 1;
});
