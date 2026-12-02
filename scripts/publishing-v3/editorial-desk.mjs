import { buildSpecialistSkillContext } from "../specialist-skills.mjs";
import { buildEditorialReasoning, formatEditorialReasoningContext } from "../editorial-reasoning.mjs";
import { assessCriticalQuestions, formatCriticalQuestionContext } from "../critical-questions.mjs";
import { assessKnowledgeGaps, formatKnowledgeGapContext } from "../knowledge-gaps.mjs";

const list = value => Array.isArray(value) ? value : [];
const names = value => list(value).map(entry => typeof entry === "string" ? entry : entry?.name).filter(Boolean);

function toEditorialItem(evidence = {}) {
  const metadata = {
    genres: names(evidence.genres),
    platforms: names(evidence.platforms),
    developers: names(evidence.developers),
    cast: names(evidence.cast),
    directors: names(evidence.directors),
    creators: names(evidence.creators),
    composers: names(evidence.composers),
    soundDesigners: names(evidence.soundDesigners),
    musicBy: names(evidence.musicBy),
    seasons: evidence.seasons,
    episodes: evidence.episodes,
    runtime: evidence.runtime,
    episodeRuntime: list(evidence.episodeRuntime),
    catalogContext: evidence.catalogContext
  };
  return {
    id: evidence.sourceId || evidence.id || evidence.title,
    name: evidence.title || evidence.name,
    type: evidence.type,
    date: evidence.releaseDate || evidence.date,
    description: evidence.overview || evidence.description || "",
    summary: evidence.overview || evidence.description || "",
    genres: metadata.genres,
    platforms: metadata.platforms,
    developers: metadata.developers,
    metadata,
    // Critical evidence is intentionally not inferred from a source URL or
    // publisher label. It must be supplied as separately validated claims.
    criticalEvidence: evidence.criticalEvidence || {}
  };
}

export function buildV3EditorialDesk(evidence = {}) {
  const item = toEditorialItem(evidence);
  const preview = evidence.reviewReadiness === "preview";
  const specialistSkills = buildSpecialistSkillContext(item, { limit: 3 });
  const reasoning = buildEditorialReasoning(item);
  const criticalQuestions = assessCriticalQuestions(item, { preview });
  const knowledgeGaps = assessKnowledgeGaps(item, {
    today: evidence.collectedAt?.slice(0, 10),
    assessedAt: evidence.collectedAt,
    unresolvedConflicts: evidence.unresolvedConflicts
  });

  return {
    version: 1,
    workType: item.type,
    specialistSkills,
    reasoning,
    criticalQuestions,
    knowledgeGaps,
    sourceDiscipline: {
      independentReviewCount: Number(evidence.editorialReviewSources) || 0,
      distinctReviewPublishers: list(evidence.researchSummary?.distinctReviewPublishers),
      criticalClaimsArePrevalidated: Object.values(item.criticalEvidence).some(entries => list(entries).length > 0)
    }
  };
}

export function formatV3EditorialDeskContext(desk) {
  if (!desk) return "";
  const sections = [
    "غرفة التحرير المتخصصة V1 — توجيه تحليلي داخلي لا يُنقل حرفياً إلى المقال:",
    desk.specialistSkills?.context || "",
    desk.reasoning?.eligible
      ? formatEditorialReasoningContext(desk.reasoning)
      : "لا توجد زاوية تحريرية مدعومة بما يكفي من البيانات التعريفية؛ لا تختلق زاوية أو تفاصيل فنية.",
    formatCriticalQuestionContext(desk.criticalQuestions),
    formatKnowledgeGapContext(desk.knowledgeGaps),
    "انضباط الأدلة: عدد المراجعات النقدية المستقلة المجموعة = " + desk.sourceDiscipline.independentReviewCount +
      "؛ الناشرون المختلفون المسجلون = " + desk.sourceDiscipline.distinctReviewPublishers.length + ".",
    "لا تُعامل تنوع الحقول أو أسماء الطاقم أو روابط المصادر على أنها أدلة مستقلة على جودة التنفيذ. لا تمنح درجة لمحور فني ما لم يصف مصدر نقدي موثوق ذلك المحور فعلياً. لا تحول الأسئلة غير المجابة أو فجوات البيانات إلى عيوب في العمل."
  ];
  return sections.filter(Boolean).join("\n\n");
}
