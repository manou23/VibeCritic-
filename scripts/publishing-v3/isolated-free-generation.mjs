import fs from "node:fs/promises";
import path from "node:path";
import { writeArticle } from "./writer.mjs";
import { availableProviders } from "./providers.mjs";

const outputDir = path.resolve("artifacts/v3-isolated");
const inputFile = path.join(outputDir, "input", "evidence.json");
const mode = process.env.V3_ISOLATED_MODE || "";
const type = String(process.env.V3_ISOLATED_CANDIDATE_TYPE || "").trim();
const id = String(process.env.V3_ISOLATED_CANDIDATE_ID || "").trim();
const title = String(process.env.V3_ISOLATED_CANDIDATE_TITLE || "").trim();

function assertSafeFreeGeneration() {
  if (mode !== "generate-free") throw new Error("Only generate-free mode is allowed.");
  if (process.env.V3_ISOLATED_CONFIRM_FREE_QUOTA !== "YES") {
    throw new Error("Free-provider quota confirmation is required.");
  }
  if (String(process.env.OPENAI_API_KEY || "").trim() ||
      /^(true|1|yes)$/i.test(String(process.env.PUBLISHER_V3_OPENAI_ENABLED || ""))) {
    throw new Error("OpenAI is forbidden in this isolated free-generation test.");
  }
  if (!String(process.env.GEMINI_API_KEY || "").trim()) {
    throw new Error("GEMINI_API_KEY is not configured; no model request was made.");
  }
  const providers = availableProviders();
  if (providers.length !== 1 || providers[0].id !== "gemini") {
    throw new Error("Safety stop: expected Gemini as the only configured provider; found " +
      providers.map(provider => provider.id).join(", "));
  }
  if (type !== "movie" || id !== "1226863" || title !== "The Super Mario Galaxy Movie") {
    throw new Error("Candidate does not match the previously collected evidence artifact.");
  }
}

function wordCount(value) {
  return (String(value || "").match(/[\\p{L}\\p{N}]+/gu) || []).length;
}

function renderMarkdown(article, result) {
  const pros = (article.pros || []).map(item => "- " + item).join("\\n");
  const cons = (article.cons || []).map(item => "- " + item).join("\\n");
  return [
    "# " + (article.headline || article.title),
    "",
    "> مسودة مولّدة آلياً للاختبار فقط. لم تُنشر ولم تُضف إلى مكتبة المراجعات.",
    "> المزوّد: " + result.provider + " — النموذج: " + result.model,
    "",
    "## الملخص",
    "",
    article.summary || "",
    "",
    "## متن المقال",
    "",
    article.body || "",
    "",
    "## الحكم التحريري",
    "",
    article.verdict || "",
    "",
    article.score != null ? "## الدرجة التجريبية\n\n**" + Number(article.score).toFixed(1) + "/10**" : "",
    "",
    "## نقاط القوة",
    "",
    pros,
    "",
    "## نقاط التحفظ",
    "",
    cons,
    "",
    "## بيانات الاختبار",
    "",
    "- عدد الكلمات في المتن: " + wordCount(article.body),
    "- طلبات النموذج: " + result.requests,
    "- الرموز المسجلة: " + result.tokens,
    "- مراجعة الجودة الآلية: " + (result.editorialReview?.skipped ? "تخطيت: " + result.editorialReview.reason : "اجتازت بوابة المراجعة"),
    ""
  ].join("\\n");
}

await fs.mkdir(outputDir, { recursive: true });
const startedAt = new Date().toISOString();

try {
  assertSafeFreeGeneration();
  const payload = JSON.parse(await fs.readFile(inputFile, "utf8"));
  const evidence = payload?.evidence;
  if (!evidence || evidence.type !== type || evidence.sourceId !== type + ":" + id ||
      evidence.title !== title || evidence.reviewReadiness !== "review") {
    throw new Error("Downloaded evidence does not match the requested candidate or is not review-ready.");
  }
  if (!Array.isArray(evidence.sources) || evidence.sources.length < 5) {
    throw new Error("Evidence artifact is incomplete; at least five collected sources are required.");
  }

  const result = await writeArticle(evidence);
  if (!result.article || !result.quality) throw new Error("V3 writer returned an incomplete result.");
  if (Number(result.requests) > 3) throw new Error("Safety budget exceeded: more than three Gemini requests.");
  if (result.provider !== "gemini") throw new Error("Safety stop: generated draft did not use Gemini.");

  const report = {
    status: "completed",
    mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    candidate: { type, id, title },
    provider: result.provider,
    model: result.model,
    requests: result.requests,
    tokens: result.tokens,
    score: result.article.score ?? null,
    bodyWordCount: wordCount(result.article.body),
    evidenceSourceCount: evidence.sources.length,
    reviewReadiness: evidence.reviewReadiness,
    quality: result.quality,
    editorialReview: result.editorialReview,
    safety: {
      openaiUsed: false,
      onlyConfiguredProvider: "gemini",
      published: false,
      contentDirectoryModified: false,
      requestLimit: 3
    }
  };

  await fs.writeFile(path.join(outputDir, "generated-draft.json"),
    JSON.stringify({ report, article: result.article }, null, 2) + "\\n");
  await fs.writeFile(path.join(outputDir, "generated-draft.md"),
    renderMarkdown(result.article, report) + "\\n");
  await fs.writeFile(path.join(outputDir, "generation-report.json"),
    JSON.stringify(report, null, 2) + "\\n");
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  const failure = {
    status: "failed",
    mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    candidate: { type, id, title },
    error: String(error?.stack || error),
    safety: { openaiUsed: false, published: false, contentDirectoryModified: false }
  };
  await fs.writeFile(path.join(outputDir, "generation-failure.json"),
    JSON.stringify(failure, null, 2) + "\\n");
  console.error(failure.error);
  process.exitCode = 1;
}
