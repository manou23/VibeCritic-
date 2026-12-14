import fs from "node:fs/promises";
import path from "node:path";
import { collectEvidence } from "./sources.mjs";
import { validateEvidence } from "./core.mjs";
import { writeArticle } from "./writer.mjs";
import { renderMarkdown } from "./publisher.mjs";

const required = ["V3_ISOLATED_CANDIDATE_TYPE","V3_ISOLATED_CANDIDATE_ID","V3_ISOLATED_CANDIDATE_TITLE"];
for (const key of required) if (!String(process.env[key] || "").trim()) throw new Error("Missing required isolated input: " + key);

const type = process.env.V3_ISOLATED_CANDIDATE_TYPE;
if (!["game","movie","series"].includes(type)) throw new Error("Candidate type must be game, movie or series");
const candidate = {
  type,
  id: String(process.env.V3_ISOLATED_CANDIDATE_ID).trim(),
  name: String(process.env.V3_ISOLATED_CANDIDATE_TITLE).trim()
};
const mode = process.env.V3_ISOLATED_MODE || "research";
if (!["research","generate"].includes(mode)) throw new Error("Mode must be research or generate");
if (mode === "generate" && process.env.V3_ISOLATED_CONFIRM_OPENAI !== "YES") throw new Error("OpenAI generation requires explicit confirmation");
if (mode === "generate" && !String(process.env.OPENAI_API_KEY || "").trim()) throw new Error("OPENAI_API_KEY is missing");

const outputDir = path.resolve("artifacts/v3-isolated");
await fs.mkdir(outputDir,{recursive:true});
console.log("[V3 isolated] Candidate:",JSON.stringify(candidate));
console.log("[V3 isolated] Mode:",mode);
const evidence = await collectEvidence(candidate);
if (evidence.title !== candidate.name || evidence.type !== candidate.type || evidence.sourceId !== candidate.type+":"+candidate.id) {
  throw new Error("Collected evidence identity does not match the exact requested candidate");
}
validateEvidence(evidence);
await fs.writeFile(path.join(outputDir,"evidence.json"),JSON.stringify(evidence,null,2)+"\n","utf8");
console.log("[V3 isolated] Evidence readiness:",evidence.reviewReadiness,"—",evidence.reviewReadinessReason);
if (mode === "research") {
  console.log("[V3 isolated] Research-only mode: no model generation was attempted.");
} else {
  if (!["review","preview","audience"].includes(evidence.reviewReadiness)) {
    throw new Error("Generation blocked: evidence supports only limited mode; no article or AI request will be created");
  }
  const generated = await writeArticle(evidence);
  const markdown = renderMarkdown(generated.article);
  const slug = candidate.name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"-").replace(/^-|-$/g,"").slice(0,70) || candidate.id;
  await fs.writeFile(path.join(outputDir,slug+".md"),markdown,"utf8");
  await fs.writeFile(path.join(outputDir,"generation-report.json"),JSON.stringify({
    candidate,
    readiness:evidence.reviewReadiness,
    provider:generated.provider,
    tokens:generated.tokens,
    requests:generated.requests,
    editorialReview:generated.editorialReview,
    articleTitle:generated.article.title,
    reviewMode:generated.article.reviewMode,
    score:generated.article.score ?? null,
    sourceName:generated.article.sourceName,
    sourceId:generated.article.sourceId,
    markdownWords:(markdown.match(/[\p{L}\p{N}]+/gu)||[]).length
  },null,2)+"\n","utf8");
  console.log("[V3 isolated] One article artifact created. It was not added to src/content/reviews and was not published.");
}
