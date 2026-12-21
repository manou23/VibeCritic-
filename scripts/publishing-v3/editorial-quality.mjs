const INTERNAL_LEAKS = [
  /ملف\s+الأدلة/iu,
  /خلاصة\s+البحث\s+المرفقة/iu,
  /المواد\s+المقدمة/iu,
  /المدخلات\s+(?:المرفقة|المقدمة)/iu,
  /سياق\s+النموذج/iu,
  /وفق\s+ملف\s+البحث/iu
];
const UNCERTAINTY = /لا\s+(?:يمكن|تثبت|يثبت|تسمح|يتوفر|تتوفر|توجد)/giu;

function normalizeParagraph(value) {
  return String(value || "").toLocaleLowerCase("ar")
    .normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function validateArabicFirst(article, minimumRatio = 0.55) {
  const body = String(article?.body || "");
  const letters = body.match(/\p{L}/gu) || [];
  const arabicLetters = body.match(/\p{Script=Arabic}/gu) || [];
  const ratio = letters.length ? arabicLetters.length / letters.length : 0;
  const issues = [];
  if (ratio < minimumRatio) {
    issues.push("Arabic-first requirement failed: Arabic letter ratio " + ratio.toFixed(3) + "; minimum " + minimumRatio);
  }

  const headings = [...body.matchAll(/^#{2,3}\s+(.+)$/gm)]
    .map(match => normalizeParagraph(match[1]));
  if (new Set(headings).size !== headings.length) {
    issues.push("Article contains duplicate section headings");
  }
  const forbiddenHeadings = headings.filter(heading =>
    new Set(["الحكم النهائي", "هل يستحق وقتك"].map(normalizeParagraph)).has(heading)
  );
  if (forbiddenHeadings.length) {
    issues.push("Final verdict and worth-your-time sections belong in structured article fields, not the body");
  }

  if (issues.length) throw new Error("Arabic-first validation failed: " + issues.join("; "));
  return { arabicLetterRatio: ratio, headings: headings.length };
}

export function validateEditorialCopy(article) {
  const fields = ["headline", "summary", "verdict", "body"];
  const publicText = fields.map(key => String(article?.[key] || "")).join("\n\n");
  const issues = [];

  validateArabicFirst(article);

  for (const pattern of INTERNAL_LEAKS) {
    const match = publicText.match(pattern);
    if (match) issues.push("Internal research wording leaked into public copy: " + match[0]);
  }

  const uncertaintyCount = [...publicText.matchAll(UNCERTAINTY)].length;
  const publicWordCount = (publicText.match(/[\p{L}\p{N}]+/gu) || []).length;
  const uncertaintyPer1000 = uncertaintyCount / Math.max(1, publicWordCount) * 1000;
  // Apply a density threshold rather than a brittle absolute count: longer,
  // carefully qualified reviews naturally need more caveats than short copy.
  // Keep this aligned with quality-lint's default ceiling of 6 per 1,000 words.
  if (uncertaintyPer1000 > 6) {
    issues.push("Uncertainty language density too high (" + uncertaintyPer1000.toFixed(1) + " per 1000 words; maximum 6)");
  }

  const paragraphs = String(article?.body || "").split(/\n\s*\n/)
    .map(normalizeParagraph).filter(value => value.length >= 90);
  const seen = new Set();
  for (const paragraph of paragraphs) {
    if (seen.has(paragraph)) {
      issues.push("Duplicate paragraph detected");
      break;
    }
    seen.add(paragraph);
  }

  // Accept natural Arabic recommendation phrasing without weakening the gate:
  // the article must still contain an explicit suitability or recommendation signal.
  const decisionSignals = [
    /هل\s+(?:يستحق|أنصح|ننصح)/iu,
    /لمن\s+(?:قد\s+)?يناسب/iu,
    /(?:يناسب|تلائم|يلائم|مناسب(?:ة)?)\s+(?:(?:هذا|هذه)\s+)?(?:العمل\s+)?(?:محبي|عشاق|من|جمهور|المهتمين)/iu,
    /(?:قد\s+)?(?:يكون|يمثل)\s+(?:خياراً|اختياراً)\s+(?:مناسباً|جيداً)\s+(?:لـ?محبي|لـ?عشاق|لمن)/iu,
    /إذا\s+كنت\s+(?:من\s+)?(?:محبي|عشاق|المهتمين)/iu,
    /مناسب(?:اً|ا)?\s+(?:لمن|لمحبي|لعشاق|للمهتمين)/iu,
    /لا\s+(?:يكون\s+)?الخيار\s+الأفضل\s+(?:لمن|لمحبي|لعشاق)/iu,
    /(?:يوصى|نوصي)\s+به|لا\s+يناسب\s+(?:محبي|عشاق|من)/iu,
    /توصيتنا|توصيتي|الخلاصة\s+العملية/iu
  ];
  if (!decisionSignals.some(pattern => pattern.test(publicText))) {
    issues.push("Article does not clearly help the reader decide whether the work is suitable or worth their time");
  }

  if (issues.length) throw new Error("Editorial copy validation failed: " + issues.join("; "));
  return { uncertaintyCount, uncertaintyPer1000: Math.round(uncertaintyPer1000 * 10) / 10, uniqueParagraphs: seen.size };
}

export function buildMetaDescription(value, maxLength = 160) {
  const clean = String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength - 1);
  const boundary = slice.lastIndexOf(" ");
  return (boundary >= Math.floor(maxLength * 0.65) ? slice.slice(0, boundary) : slice).trimEnd() + "…";
}
