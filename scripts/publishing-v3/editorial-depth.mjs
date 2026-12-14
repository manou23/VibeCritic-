const WORD = /[\\p{L}\\p{N}]+(?:[’'-][\\p{L}\\p{N}]+)*/gu;
const SECTION_GROUPS = {
  game: [
    /قص[ةص]|سرد|شخصي|حبك|حوار|درام/iu,
    /أسلوب\s+اللعب|اللعب|آليات|ميكانيك|قتال|تحكم|استكشاف/iu,
    /العالم|المدينة|البيئة|تصميم\s+المراحل|المهمات|الأنشطة/iu,
    /بصري|رسوم|إخراج|صوت|موسيقى|أداء\s+صوتي|تقني/iu,
    /تقدم|تطوير|تخصيص|إعادة\s+اللعب|محتوى|أداء\s+تقني/iu,
    /النقاد|المراجعات|الاختلاف|لمن\s+يناسب|يستحق|التوصية/iu
  ],
  movie: [
    /قص[ةص]|سرد|حبك|سيناريو|حوار/iu,
    /شخصي|أداء|تمثيل|ممثل|كيمياء/iu,
    /إخراج|رؤية\s+المخرج|بناء\s+المشهد/iu,
    /تصوير|بصري|مونتاج|مؤثرات|تصميم\s+الإنتاج/iu,
    /صوت|موسيقى|إيقاع|وتيرة/iu,
    /النقاد|المراجعات|لمن\s+يناسب|يستحق|التوصية/iu
  ],
  series: [
    /قص[ةص]|سرد|حبك|مسار\s+الموسم/iu,
    /شخصي|أداء|تمثيل|ممثل/iu,
    /إيقاع|وتيرة|حلق|تطور/iu,
    /إخراج|تصوير|بصري|صوت|موسيقى/iu,
    /موسم|حلق|استمرارية|عالم\s+المسلسل/iu,
    /النقاد|المراجعات|لمن\s+يناسب|يستحق|التوصية/iu
  ]
};

const countWords = value => (String(value || "").match(WORD) || []).length;

export function validateReviewDepth(article, { minWords = 1000, minHeadings = 6, minSubstantiveParagraphs = 8 } = {}) {
  const body = String(article?.body || "");
  const words = countWords(body);
  const headings = [...body.matchAll(/^#{2,3}\\s+(.+)$/gm)].map(match => match[1].trim());
  const paragraphs = body.split(/\\n\\s*\\n/)
    .map(part => part.trim())
    .filter(part => !/^#{1,6}\\s/.test(part) && !/^>/.test(part) && countWords(part) >= 45);
  const issues = [];

  if (words < minWords) issues.push("Review body is too short for a full editorial review: " + words + " words; minimum " + minWords);
  if (headings.length < minHeadings) issues.push("Review needs at least " + minHeadings + " distinct analytical sections; found " + headings.length);
  if (paragraphs.length < minSubstantiveParagraphs) issues.push("Review needs at least " + minSubstantiveParagraphs + " substantive analytical paragraphs; found " + paragraphs.length);

  const groups = SECTION_GROUPS[article?.type] || SECTION_GROUPS.movie;
  const headingText = headings.join(" ");
  const covered = groups.filter(pattern => pattern.test(headingText)).length;
  if (covered < 5) issues.push("Review section coverage is incomplete for " + String(article?.type || "work") + ": " + covered + "/6 analytical dimensions; at least 5 required");

  if (!Array.isArray(article?.pros) || article.pros.filter(value => String(value || "").trim()).length < 4) {
    issues.push("A full review must contain at least four evidence-based strengths");
  }
  if (!Array.isArray(article?.cons) || article.cons.filter(value => String(value || "").trim()).length < 3) {
    issues.push("A full review must contain at least three evidence-based limitations");
  }

  if (issues.length) throw new Error("Editorial depth validation failed: " + issues.join("; "));
  return { words, headings: headings.length, substantiveParagraphs: paragraphs.length, sectionCoverage: covered };
}
