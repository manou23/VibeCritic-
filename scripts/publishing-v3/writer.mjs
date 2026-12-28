import { generateJson } from "./providers.mjs";
import { compactEvidenceForPrompt } from "./sources.mjs";
import { reviewArticle } from "./editorial-reviewer.mjs";
import { validateArticle } from "./core.mjs";
import { calculateWeightedReviewScore, SCORE_SCALE_PROMPT } from "../scoring-rubric.mjs";
import { validateEditorialCopy, validateArabicFirst } from "./editorial-quality.mjs";
import { lintArticle } from "./quality-lint.mjs";

export function requireEditorialApproval(editorial) {
  if (editorial?.skipped) {
    throw new Error("Editorial AI review unavailable; publishing deferred: " + String(editorial.reason || "review was skipped").slice(0, 400));
  }
  const review = editorial?.review;
  const allowedRisk = ["low","medium","high"];
  if (!review || review.approved !== true ||
      !Number.isFinite(Number(review.score)) || Number(review.score) < 7 || Number(review.score) > 10 ||
      !allowedRisk.includes(review.factualRisk) ||
      !allowedRisk.includes(review.repetition) ||
      !allowedRisk.includes(review.exaggeration) ||
      review.factualRisk === "high" || review.repetition === "high" ||
      review.exaggeration === "high") {
    throw new Error("Editorial AI review did not return an explicit approval; publishing deferred");
  }
  return editorial.review;
}

export function validateAnalysisHeadings(article) {
  const headings = [...String(article?.body || "").matchAll(/^#{2,3}\s+(.+?)\s*$/gm)]
    .map(match => match[1].normalize("NFKC").toLocaleLowerCase("ar").replace(/\s+/g, " ").trim());
  const distinct = new Set(headings);
  if (distinct.size < 3) {
    throw new Error("Article needs at least three distinct analysis headings (found " + distinct.size + ")");
  }
  return { analysisHeadings: distinct.size };
}

export function normalizeFinalRating(text, score) {
  const canonical = Number(score).toFixed(1) + "/10";
  return String(text || "").replace(/(\d+(?:[.,]\d+)?)\s*(?:\/\s*10|من\s*10)/g, canonical);
}

export function normalizeBodyFinalRating(text, score) {
  const canonical = Number(score).toFixed(1) + "/10";
  const body = String(text || "");
  return body
    .replace(/(\*{0,2}(?:التقييم النهائي|التقييم العام|الدرجة النهائية|Final score|Overall score)\s*[:：]?\s*)(\d+(?:[.,]\d+)?\s*(?:\/\s*10|من\s*10))(?!\d)(\*{0,2})/gi, (_, label, rating, emphasis) => label + canonical + emphasis)
    .replace(/(?<!\d)(\d{1,3}(?:[.,]\d+)?)\s*\/\s*10\b/g, (match, raw) => {
      const value = Number(raw.replace(",", "."));
      return Number.isFinite(value) && value > 10 ? canonical : match;
    });
}

export function assemble(value, evidence) {
  const reviewMode = evidence.reviewReadiness === "preview" ? "preview" : evidence.reviewReadiness === "audience" ? "audience" : evidence.reviewReadiness === "review" ? "review" : "limited";
  if (reviewMode === "limited") throw new Error("Publishing blocked: limited-evidence article is not publishable; V3 requires a scored review or a verified pre-release preview");
  const article = {
    ...value,
    title:evidence.title,
    type:evidence.type,
    sourceId:evidence.sourceId,
    sourceName:evidence.sourceName,
    sourceUrl:evidence.sourceUrl,
    sourceRating:evidence.rating ?? null,
    sourceRatingScale:evidence.ratingScale ?? null,
    sourceVoteCount:evidence.votes ?? 0,
    sourceRatingCheckedAt:evidence.collectedAt || new Date().toISOString(),
    externalRatings:Array.isArray(evidence.externalRatings) ? evidence.externalRatings : [],
    externalAwards:evidence.omdbAwards || "",
    externalBoxOffice:evidence.omdbBoxOffice || "",
    externalContentRating:evidence.omdbRated || "",
    externalRatingsSource:evidence.externalRatings?.length ? "OMDb" : "",
    externalRatingsCheckedAt:evidence.externalRatings?.length ? (evidence.collectedAt || new Date().toISOString()) : null,
    audienceScore:Number.isFinite(Number(evidence.rating)) && Number(evidence.ratingScale) > 0 ? Math.round(Number(evidence.rating) / Number(evidence.ratingScale) * 100) / 10 : null,
    releaseDate:evidence.releaseDate||"",
    poster:evidence.poster||"",
    backdrop:evidence.backdrop||evidence.poster||"",
    genres:evidence.genres||[],
    platforms:evidence.platforms||[],
    cast:evidence.cast||[],
    crew:evidence.crew||[],
    tags:evidence.genres||[],
    sources:evidence.sources,
    youtubeVideoId:evidence.youtubeVideoId,
    youtubeVideoTitle:evidence.youtubeVideoTitle,
    reviewMode
  };
  if (!/^[A-Za-z0-9_-]{11}$/.test(article.youtubeVideoId || "")) {
    throw new Error("A verified official YouTube trailer is required for a V3 article");
  }

  if (reviewMode === "review") {
    article.score = calculateWeightedReviewScore({ story:article.scores?.story, visuals:article.scores?.visuals, sound:article.scores?.sound, pacing:article.scores?.pacing });
    article.verdict = normalizeFinalRating(article.verdict, article.score);
    article.body = normalizeBodyFinalRating(article.body, article.score);
    const quality = validateArticle(article, { minWords:0, minCharacters:0 });
    if (String(article.verdict||"").trim().length < 90) throw new Error("Final verdict is too short");
    if (String(article.summary||"").trim().length < 90) throw new Error("Review summary is too short");
    return { article, quality };
  }

  delete article.score;
  delete article.scores;
  if (reviewMode === "audience") {
    if (!Number.isFinite(Number(article.sourceRating)) || !Number.isFinite(Number(article.sourceRatingScale)) || Number(article.sourceRatingScale) <= 0 || Number(article.sourceRating) <= 0 || Number(article.sourceRating) > Number(article.sourceRatingScale) || !Number.isInteger(Number(article.sourceVoteCount)) || Number(article.sourceVoteCount) < 100 || !article.sourceName) {
      throw new Error("Audience rating source or vote threshold is invalid");
    }
    article.verdict = String(article.verdict || "يعرض هذا المقال متوسط تقييم الجمهور من المصدر المحدد، وليس تقييماً تحريرياً مستقلاً.");
    article.body = String(article.body || "").trim() + "\n\n> تقييم الجمهور المعروض من المصدر المذكور، وليست درجة تحريرية صادرة عن VibeCritic.";
    const quality = validateArticle(article, { minWords:650, minCharacters:3200 });
    if (String(article.verdict).trim().length < 90 || String(article.summary||"").trim().length < 90) throw new Error("Audience article conclusion and summary must each be at least 90 characters");
    return { article, quality };
  }

  article.verdict = String(article.verdict || "هذه قراءة معلوماتية محدودة، ولا تتضمن حكماً نهائياً على جودة التنفيذ.");
  const publicText = [article.headline,article.summary,article.verdict,article.body].join("\n").replace(/https?:\/\/[^\s)\]>]+/gi,"");
  if (/(?<![0-9])\d{1,2}(?:[.,]\d+)?\s*(?:\/\s*10|من\s*10)(?![0-9])/i.test(publicText)) {
    throw new Error("Limited-evidence article must not contain a numeric final rating");
  }
  const quality = validateArticle(article, { minWords:650, minCharacters:3200 });
  if (String(article.verdict).trim().length < 90) throw new Error("Limited-evidence conclusion is too short");
  if (String(article.summary||"").trim().length < 90) throw new Error("Limited-evidence summary is too short");
  return { article, quality };
}
export function buildPrompt(evidence) {
  const isPreview = evidence.reviewReadiness === "preview";
  const isAudience = evidence.reviewReadiness === "audience";
  const isLimited = !isPreview && !isAudience && evidence.reviewReadiness !== "review";
  const prompt = (isPreview ? [
    "اكتب معاينة استباقية عربية احترافية لعمل لم يصدر بعد لموقع VibeCritic اعتماداً حصراً على الأدلة.",
    "اللغة إلزامية: اكتب متن body بالعربية الفصحى؛ لا تكتب فقرات إنجليزية. تبقى أسماء الأعمال والأشخاص والعلامات التجارية بلغتها الأصلية عند الحاجة فقط.",
    "هذه معاينة قبل الإصدار وليست مراجعة نهائية. اذكر موعد الإصدار المستقبلي، ولا تمنح درجة أو حكماً نهائياً ولا تدّع تجربة مباشرة. افصل الحقائق عن التوقعات.",
    "اكتب 650 إلى 850 كلمة عربية مفيدة، مع ثلاثة عناوين تحليلية مستقلة على الأقل، واعرض الفكرة والمعلومات الرسمية وما ننتظره عند الإصدار دون اختلاق تفاصيل أو جودة فنية.",
    "أخرج JSON صالحاً فقط بالمفاتيح headline, summary, verdict, body, pros, cons. لا تضف scores أو score. يجب أن تكون pros مصفوفة من 3 نقاط إيجابية مؤكدة على الأقل، وcons مصفوفة من نقطتين على الأقل تصفان ما لا يمكن تأكيده بعد، لا عيوباً مختلقة. لا تترك المصفوفتين فارغتين ولا تستبدلهما بنص. summary وverdict لا يقل كل منهما عن 90 كلمة.",
    "ملف الأدلة: " + JSON.stringify(compactEvidenceForPrompt(evidence))
  ] : isAudience ? [
    "اكتب مقالاً عربياً تحليلياً يساعد القارئ على اتخاذ قرار واضح بشأن العمل، اعتماداً على المعلومات المتاحة ومتوسط تقييم الجمهور الموثق لموقع VibeCritic.",
    "اللغة إلزامية: اكتب متن body بالعربية الفصحى؛ لا تكتب فقرات إنجليزية. تبقى أسماء الأعمال والأشخاص والعلامات التجارية بلغتها الأصلية عند الحاجة فقط.",
    "هذا ليس تقييماً تحريرياً مستقلاً. اعرض متوسط المصدر كما هو مع اسم المنصة ومقياسها وعدد الأصوات، واذكر بوضوح أن الدرجة المعروضة ليست درجة تحريرية صادرة عن VibeCritic. لا تنشئ أي درجة نهائية أو درجات فرعية أو أحكام رقمية من عندك.",
    "لا تدّع تجربة لعب أو مشاهدة مباشرة. قدّم إجابة عملية: لمن يناسب العمل، ما أبرز ما يميزه وفق المصادر، ما التحفظات التي ذكرها النقاد، وهل يستحق وقت القارئ. اذكر هل يحتاج القارئ إلى مشاهدة الأجزاء السابقة، وأين يتوفر العمل إذا وردت بيانات مشاهدة موثوقة. انسب كل رأي إلى ناشره، وافصل متوسط الجمهور عن النقد والحقائق الرسمية.",
    "اكتب متن body بين 650 و850 كلمة عربية فعلية مع ثلاثة عناوين تحليلية مناسبة على الأقل، وsummary وverdict لا يقل كل منهما عن 90 كلمة.",
    "أخرج JSON صالحاً فقط بالمفاتيح headline, summary, verdict, body, pros, cons. لا تضف scores أو score. يجب أن تكون pros مصفوفة من 3 نقاط إيجابية موثقة على الأقل، وcons مصفوفة من نقطتين على الأقل تصفان حدود المعلومات أو الجوانب غير المحسومة، لا عيوباً مختلقة. لا تترك المصفوفتين فارغتين ولا تستبدلهما بنص.",
    "ملف الأدلة: " + JSON.stringify(compactEvidenceForPrompt(evidence))
  ] : isLimited ? [
    "اكتب قراءة معلوماتية عربية محدودة الأدلة لموقع VibeCritic اعتماداً حصراً على ملف الأدلة أدناه.",
    "اللغة إلزامية: اكتب متن body بالعربية الفصحى؛ لا تكتب فقرات إنجليزية. تبقى أسماء الأعمال والأشخاص والعلامات التجارية بلغتها الأصلية عند الحاجة فقط.",
    "المصادر المتاحة وصف قاعدة بيانات، ومادة موسوعية، وإعلان ترويجي. هذه المصادر تثبت بعض المعلومات الأساسية فقط، ولا تثبت جودة التنفيذ أو تجربة مشاهدة/لعب. لا تقدّم النص بوصفه مراجعة مشاهدة أو مراجعة نهائية، ولا تدّع تجربة شخصية.",
    "ممنوع وضع أي درجة رقمية أو تقييم من 10 أو ترتيب جودة. لا تملأ محاور الإخراج أو الصورة أو الصوت أو الإيقاع بتخمينات. اذكر بوضوح ما نعرفه وما لا تسمح الأدلة بحسمه.",
    "اكتب متن body بين 650 و850 كلمة عربية فعلية، دون حشو أو تكرار، وبثلاثة عناوين تحليلية مستقلة على الأقل. استخدم فقط أقساماً تناسب الأدلة: ## ما الذي نعرفه عن العمل؟؛ ## القصة أو الفكرة المعلنة؛ ## معلومات الإنتاج والطاقم؛ ## ما الذي يمكن تأكيده؟؛ ## ما الذي لا نعرفه بعد؟؛ ## لمن قد يهم هذا العمل؟؛ ## خلاصة حدود الأدلة. احذف أي قسم لا تتوفر له معلومات موثقة.",
    "لا تصف الإعلان كما لو أنك شاهدت كل مشاهده. لا تستنتج من الملصق جودة الصورة، ولا من أسماء الممثلين جودة الأداء، ولا من التصنيف جودة السرد. لا تخلط بين تقييم الجمهور أو وصف الناشر وبين حكم تحريري مستقل.",
    "اجعل pros ثلاث نقاط من المعلومات أو العناصر المؤكدة فقط، لا مديحاً لجودة غير مثبتة. واجعل cons نقطتين على الأقل من الأسئلة أو الجوانب غير المحسومة، لا عيوباً فنية مختلقة.",
    "verdict خلاصة صريحة من 90 كلمة على الأقل تقول إن هذه قراءة محدودة ولا تمنح حكماً نهائياً. summary لا يقل عن 90 كلمة ويصف العمل مع بيان حدود المعلومات.",
    "أخرج JSON صالحاً فقط بالمفاتيح: headline, summary, verdict, body, pros, cons. لا تضف scores أو score.",
    "سبب تصنيف الأدلة: " + String(evidence.reviewReadinessReason || "لم تتوفر أدلة مستقلة كافية لتقييم التنفيذ."),
    "ملف الأدلة والمصادر: " + JSON.stringify(compactEvidenceForPrompt(evidence))
  ] : [
    "اكتب مراجعة نقدية عربية نهائية كاملة واحترافية لموقع VibeCritic تساعد القارئ على اتخاذ قرار المشاهدة أو اللعب، اعتماداً حصراً على المعلومات الموثقة أدناه.",
    "اللغة إلزامية وليست تفضيلاً: يجب أن يكون متن body بالعربية الفصحى، وأن تتجاوز نسبة الحروف العربية 55% من جميع الحروف في المتن. لا تكتب فقرات إنجليزية؛ أبقِ أسماء الأعمال والأشخاص والعلامات التجارية بلغتها الأصلية فقط عند الحاجة.",
    "هذه مراجعة نهائية تحريرية للعمل بعد صدوره، وليست معاينة استباقية ولا مسودة ولا قراءة محدودة. يجب إصدار حكم نقدي واضح ودرجة نهائية مبررة. لا تدّع أنك لعبت اللعبة أو شاهدت الفيلم/المسلسل بنفسك؛ قدّمها بأمانة بوصفها مراجعة تحريرية نهائية مبنية على معلومات موثقة ومواد رسمية ومصادر مستقلة كافية، وافصل بوضوح بين الحقائق والاستنتاجات.",
    "اكتب مراجعة مكتملة ومتماسكة، لا حشواً ولا تكراراً. لا توسّع النص لمجرد بلوغ عدد كلمات؛ لكن لا تختزل التحليل إلى ملخص قصير أو إعادة سرد لبيانات الكتالوج.",
    "نظّم body بثلاثة عناوين تحليلية مستقلة على الأقل، قصيرة وتناسب نوع العمل: الفكرة والسياق؛ بناء القصة؛ عناصر التميز؛ اختلاف آراء النقاد؛ الأداء أو أسلوب اللعب؛ الصورة والصوت أو الجوانب التقنية عند توافر أدلة نقدية؛ الجمهور المناسب. اختر ما يلائم العمل فقط.",
    "لا تضع داخل body قسمي ## الحكم النهائي أو ## هل يستحق وقتك؟؛ فهما يعرضان في حقول verdict وsummary/مكونات الصفحة المنفصلة. لا تكرر pros وcons داخل body؛ اجعلها في مصفوفتَي JSON المخصصتين.",
    "قدّم تفاصيل محددة لا كلاماً إنشائياً عاماً. اربط كل معلومة أو استنتاج نقدي محدد بالمصدر المناسب بذكر اسم الناشر داخل الفقرة، وميّز بوضوح بين المعلومة الرسمية ورأي الناقد والاستنتاج التحريري. قارن بين المصادر النقدية المستقلة ولا تنسب رأي مصدر واحد إلى إجماع النقاد. لا تخترع أحداثاً أو مشاهد أو آليات لعب أو أداءً أو مشكلات تقنية أو انطباعات تجربة مباشرة. إذا لم تتوفر أدلة كافية على عنصر بعينه، لا تملأ الفراغ بالتخمين.",
    "استخدم المصادر النقدية المستقلة المتاحة واذكر أسماء ناشريها بوضوح. لخّص نقاط الاتفاق والاختلاف دون ادعاء إجماع غير موجود. يمكن الاستفادة من قسم Reception في ويكيبيديا كملخص ثانوي لاستقبال النقاد، مع نسبته صراحة إلى ويكيبيديا وعدم تقديمه كمصدر أولي. استخدم TMDB والبيانات الرسمية للحقائق التعريفية والإنتاجية، وOMDb لمؤشرات Rotten Tomatoes وMetacritic عند توفرها مع تاريخ الفحص. لا تخلط تقييمات المنصات بدرجة VibeCritic. لا تمنح أي محور درجة إلا إذا دعمه نقد منشور واضح.",
    "شرط إسناد إلزامي للمراجعة ذات الدرجة: اذكر داخل body اسمَي ناشرين نقديين مستقلين على الأقل من قائمة requiredPublisherNames في الأدلة، واكتب اسم كل ناشر باللاتينية كما هو معروض في القائمة (مثلاً IGN أو GameSpot) داخل فقرة تحليلية، لا في قائمة المصادر وحدها. قارن رأي المصدرين فقط في الجوانب التي يثبتها مقتطف كل مصدر. لا تخترع ناشراً أو رأياً ولا تذكر ناشراً لا يسنده ملف الأدلة.",
    "اختم verdict بتوصية تحريرية صريحة ومعللة: هل يستحق المشاهدة/اللعب، ولأي جمهور، وما أهم سبب قد يجعل شخصاً يتجاوزه. لا تدّع تجربة مباشرة. لا تضع رقماً نهائياً في verdict أو body من عندك؛ سيُحتسب الرقم آلياً من درجات المحاور.",
    "إذا تضمن ملف الأدلة متوسط تقييم جمهور أو عدد أصوات من منصة، فاذكره فقط بوصفه مؤشراً جماهيرياً ثانوياً منسوباً بوضوح إلى مصدره، ولا تستخدمه بديلاً عن حكم VibeCritic التحريري أو عن الدرجات المستقلة للمحاور.",
    "أخرج JSON كاملاً صالحاً فقط بالمفاتيح: headline, summary, verdict, body, scores, pros, cons.",
    "scores كائن يحوي story وvisuals وsound وpacing بأرقام من 0 إلى 10. معيار المعايرة: " + SCORE_SCALE_PROMPT + ". يجب أن تكون كل درجة مدعومة بأدلة فعلية عن العنصر الذي تقيسه. إذا لم تتوفر أدلة كافية على محور، فاذكر ذلك بوضوح ولا ترفع الدرجة استناداً إلى الإعلان الترويجي.",
    "pros أربع نقاط محددة على الأقل، وcons ثلاث نقاط محددة على الأقل. verdict حكم نهائي معلل لا يقل عن 90 كلمة. summary لا يقل عن 90 كلمة.",
    "بيانات الفيديو الرسمية الموثقة: " + JSON.stringify({youtubeVideoId:evidence.youtubeVideoId,youtubeVideoTitle:evidence.youtubeVideoTitle,youtubeChannel:evidence.youtubeChannel}),
    "الأدلة والمصادر: " + JSON.stringify(compactEvidenceForPrompt(evidence))
  ]).join("\n\n");
  return prompt;
}
function compactDraftForRetry(draft) {
  return {
    headline:draft?.headline,
    summary:String(draft?.summary||"").slice(0,650),
    verdict:String(draft?.verdict||"").slice(0,850),
    body:String(draft?.body||"").slice(0,4600),
    scores:draft?.scores,
    pros:Array.isArray(draft?.pros)?draft.pros.slice(0,4):draft?.pros,
    cons:Array.isArray(draft?.cons)?draft.cons.slice(0,4):draft?.cons
  };
}
function buildCompactQualityRetryContext(evidence) {
  const packed=compactEvidenceForPrompt(evidence);
  const sources=(packed.sources||[])
    .filter(source=>["catalog-metadata","official","independent-review","promotional"].includes(source.kind))
    .slice(0,5)
    .map(source=>({
      name:source.name,title:source.title,publishedAt:source.publishedAt,
      url:source.url,kind:source.kind,
      extract:String(source.extract||"").slice(0,source.kind==="independent-review"?700:180)
    }));
  const requiredPublisherNames=[...new Map(sources.filter(source=>source.kind==="independent-review").map(source=>{let domain="";try{domain=new URL(source.url).hostname.toLowerCase().replace(/^www\\./,"");}catch{}const token=domain.split(".")[0]||"";return [token,{name:String(source.name||token),token,domain}];}).filter(([token])=>token)).values()];
  const compactEvidence={
    title:packed.title,type:packed.type,sourceId:packed.sourceId,
    releaseDate:packed.releaseDate,reviewReadiness:packed.reviewReadiness,
    overview:String(packed.overview||"").slice(0,350),
    sources,
    requiredPublisherNames,
    rating:packed.rating,ratingScale:packed.ratingScale,votes:packed.votes,
    youtubeVideoId:packed.youtubeVideoId,youtubeVideoTitle:packed.youtubeVideoTitle,
    genres:(packed.genres||[]).slice(0,5),platforms:(packed.platforms||[]).slice(0,5)
  };
  return [
    "أصلح المسودة السابقة اعتماداً على الأدلة المختصرة أدناه. حافظ على هوية العمل وحقائقه، ولا تخترع مصادر أو تجربة شخصية.",
    "بيانات العمل والأدلة المستقلة: "+JSON.stringify(compactEvidence)
  ].join("\n\n");
}

export function buildQualityRetryPrompt(prompt, draft, qualityError, minimumWords, repairGuidance, retryGuidance, evidence) {
  const message = String(qualityError?.message || qualityError || "quality validation failed");
  const context = evidence ? buildCompactQualityRetryContext(evidence) : prompt;
  const retryDraft = evidence ? compactDraftForRetry(draft) : draft;
  if (/Scored review must identify at least two independent critical publishers in its analysis/i.test(message)) {
    return context
      + "\\n\\nفشل شرط إسناد النقد: يجب أن تذكر في متن body اسمَي ناشرين مستقلين على الأقل من requiredPublisherNames كما وردا حرفياً باللاتينية. اذكر كل اسم داخل فقرة تحليلية مرتبطة فعلاً بمقتطف ذلك الناشر، وقارن بين نقطتي الاتفاق أو الاختلاف المدعومتين. لا يكفي وضع الأسماء في قائمة المصادر أو المقدمة، ولا تكتفِ بعبارة «النقاد». لا تضف أي ناشر أو رأي غير موجود في الأدلة. حافظ على بقية الحقائق والدرجات الصحيحة وأعد JSON كاملاً. المسودة السابقة: "
      + JSON.stringify(retryDraft)
      + "\\n\\n" + repairGuidance;
  }
  if (/Article needs at least three distinct analysis headings/i.test(message)) {
    return context
      + "\n\nفشل فحص بنية التحليل: يجب أن يحتوي body على ثلاثة عناوين تحليلية مستقلة على الأقل بصيغة Markdown (## أو ###). أعد بناء المتن مع 3 إلى 5 أقسام مختلفة فعلاً، ولكل قسم تحليل محدد مرتبط بالأدلة، لا تغيّر العناوين شكلياً ولا تكرر الفكرة نفسها. احتفظ بالمعلومات الصحيحة في المسودة، ولا تضف وقائع أو مصادر أو تجربة شخصية غير موثقة. أعد JSON كاملاً صالحاً مع الحفاظ على الحقول والدرجات الصحيحة. المسودة السابقة: "
      + JSON.stringify(retryDraft)
      + "\n\n" + repairGuidance;
  }
  if (/Arabic-first requirement failed|duplicate section headings|Final verdict and worth-your-time sections/i.test(message)) {
    return context
      + "\n\nفشلت المسودة في شرط اللغة أو تنظيم الأقسام. أعد كتابة body كاملاً بالعربية الفصحى من البداية، واجعل الحروف العربية أكثر من 55% من جميع حروف المتن. لا تكتف بترجمة العناوين؛ ترجم التحليل كله مع الحفاظ على أسماء الأعمال والأشخاص الأصلية عند الحاجة. احذف العناوين المكررة وقسمي الحكم النهائي وهل يستحق وقتك من body، ولا تكرر pros وcons داخله. لا تحذف الأدلة أو تختلق معلومات. المسودة السابقة: "
      + JSON.stringify(retryDraft)
      + "\n\n" + repairGuidance;
  }
  if (/does not clearly help the reader decide whether the work is suitable or worth their time/i.test(message)) {
    return context
      + "\n\nفشل فحص فائدة المقال للقارئ. أصلح المسودة السابقة بإضافة توصية عملية صريحة ومحددة في verdict وفي متن body: وضّح نوع الجمهور الذي يناسبه العمل، ومن قد لا يناسبه، وما السبب المستند إلى الأدلة. استخدم صياغة عربية طبيعية مثل «يناسب محبي…» أو «قد لا يكون الخيار الأفضل لمن…» أو «إذا كنت من محبي… فقد يناسبك». لا تكتف بعبارة عامة مثل «العمل جيد»، ولا تضف ادعاءً أو تفصيلاً غير موثق، ولا تغيّر الدرجة أو الحقائق دون سند. المسودة السابقة: "
      + JSON.stringify(retryDraft)
      + "\n\n" + repairGuidance;
  }
  const shortMatch = message.match(/Article is too short: (\d+) words/);
  if (shortMatch && draft && typeof draft === "object") {
    const actualWords = Number(shortMatch[1]);
    const deficit = Math.max(150, minimumWords - actualWords + 250);
    return context
      + "\n\nالمسودة الأولى التي فشلت في شرط الطول (احتفظ بمعلوماتها الصحيحة ولا تبدأ من الصفر): "
      + JSON.stringify(retryDraft)
      + "\n\nفشل فحص الطول: المتن يحتوي " + actualWords + " كلمة فقط، والحد الأدنى " + minimumWords
      + " كلمة. وسّع المتن بإضافة ما لا يقل عن " + deficit
      + " كلمة عربية فعلية جديدة، ليصل إلى 1250–1400 كلمة. أضف تحليلاً مستقلاً لكل قسم، وقارن بوضوح بين آراء الناشرين المذكورين في ملف الأدلة، واشرح نقاط الاتفاق والاختلاف وحدود الاستنتاج. لا تكرر الفقرات ولا تحشو النص ولا تخترع وقائع أو تجربة شخصية أو مصادر. أعد JSON كاملاً مع المحافظة على headline وsummary وverdict وscores وpros وcons الصحيحة وتحديثها عند الحاجة."
      + "\n\n" + repairGuidance;
  }
  const lengthGuidance = minimumWords > 0
    ? "الحد الأدنى الإلزامي للمتن هو " + minimumWords + " كلمة. "
    : "لا يوجد حد أدنى للكلمات في المراجعة النقدية؛ عالج الخلل التحريري المحدد دون توسيع النص لمجرد زيادة الطول. ";
  return context + "\n\nفشلت المسودة السابقة في فحص الجودة: " + message.slice(0,300)
    + ". " + lengthGuidance
    + repairGuidance + retryGuidance
    + " أخرج JSON كاملاً صالحاً فقط، ولا تحذف أقسام المقال أو تستبدلها بملخص.";
}

export async function writeArticle(evidence) {
  const today = new Date().toISOString().slice(0,10);
  if (evidence.releaseDate && evidence.releaseDate > today && evidence.reviewReadiness !== "preview") throw new Error("Candidate release date is still in the future");
  const isPreview = evidence.reviewReadiness === "preview";
  const isAudience = evidence.reviewReadiness === "audience";
  const isLimited = !isPreview && !isAudience && evidence.reviewReadiness !== "review";
  if (isLimited) throw new Error("Publishing blocked: limited-evidence article is not publishable; V3 requires a scored review, a verified audience rating or a pre-release preview");
  const prompt = buildPrompt(evidence);

  const first = await generateJson(prompt, { maxTokens:14000 });
  let result;
  let generation = first;
  try {
    result = assemble(first.value,evidence);
    validateAnalysisHeadings(result.article);
    if (isPreview) validateArabicFirst(result.article); else validateEditorialCopy(result.article);
    const lint = lintArticle(result.article, { maxCaveatsPer1000: isAudience ? 8 : 6 }); if (!lint.ok) throw new Error("Quality lint failed: " + lint.issues.join("; "));
  } catch (qualityError) {
    console.warn("[V3 quality gate] Initial draft rejected: " + String(qualityError?.message || qualityError).slice(0, 500));
    const minimumWords = isLimited || isPreview || isAudience ? 650 : 0;
    const retryGuidance = isPreview
        ? "أعد كتابة المعاينة كاملة من البداية، لا تلخصها. يجب أن يحتوي body وحده على 800 إلى 950 كلمة عربية فعلية، مع ثلاثة عناوين تحليلية على الأقل، ومن دون درجة أو حكم نهائي."
        : isAudience
          ? "أعد كتابة المقال كاملاً من البداية. يجب أن يحتوي body وحده على 700 إلى 850 كلمة عربية فعلية، وأن ينسب متوسط الجمهور إلى المصدر وعدد الأصوات، ويؤكد أن الدرجة ليست درجة تحريرية صادرة عن VibeCritic، ومن دون scores أو score."
          : isLimited
            ? "أعد كتابة النص كاملاً من البداية، لا تلخصه. يجب أن يحتوي body وحده على 800 إلى 950 كلمة عربية فعلية، مع ثلاثة عناوين تحليلية على الأقل، ومن دون درجة أو حكم نهائي."
             : "أصلح أوجه القصور النقدية المحددة فقط. اجعل المراجعة مكتملة ومتماسكة، وأضف تحليلاً أو أدلة عند الحاجة لا لمجرد زيادة الطول. لا تحذف عناصر مهمة، ولا تكرر الأفكار، ولا تستهدف عدد كلمات معيناً. يجب أن تكون كل درجة مدعومة بأدلة واضحة.";
    const listRepairGuidance = "شرط إلزامي مستقل: أخرج pros كمصفوفة JSON تحتوي 3 عناصر نصية غير فارغة على الأقل، وcons كمصفوفة JSON تحتوي عنصرين نصيين غير فارغين على الأقل. استخرجها من الأدلة والمتن فقط؛ في المعاينة أو مقال الجمهور أو القراءة المعلوماتية، عبّر في cons عن حدود ما تثبته المعلومات بدلاً من اختلاق عيوب. لا تحذف هذين المفتاحين ولا تضعهما كسلسلتين نصيتين. إذا تعذر إثبات نقطة إيجابية، لا تخترعها؛ أعد صياغة النقاط كحقائق محددة مدعومة بالمصادر. ";
    const retryPrompt = buildQualityRetryPrompt(prompt, first.value, qualityError, minimumWords, listRepairGuidance, retryGuidance, evidence);
    let retry;
    try {
      retry = await generateJson(retryPrompt, { providerId:first.provider, fallbackOnProviderFailure:true, maxTokens:6000 });
    } catch (error) {
      error.message = String(error?.message || error) + "; initial draft failed local quality validation: " + String(qualityError?.message || qualityError).slice(0, 500);
      error.requests = (Number(first.requests) || 1) + (Number(error.requests) || 0);
      error.tokens = (Number(first.tokens) || 0) + (Number(error.tokens) || 0);
      throw error;
    }
    try { result = assemble(retry.value,evidence); validateAnalysisHeadings(result.article); if (isPreview) validateArabicFirst(result.article); else validateEditorialCopy(result.article); const lint = lintArticle(result.article, { maxCaveatsPer1000: isAudience ? 8 : 6 }); if (!lint.ok) throw new Error("Quality lint failed: " + lint.issues.join("; ")); }
    catch (error) {
      error.requests = (Number(first.requests)||1) + (Number(retry.requests)||1);
      error.tokens = (Number(first.tokens)||0) + (Number(retry.tokens)||0);
      throw error;
    }
    generation = { provider:retry.provider, tokens:(Number(first.tokens)||0)+(Number(retry.tokens)||0), requests:(Number(first.requests)||1)+(Number(retry.requests)||1) };
  }

  let editorial;
  try {
    editorial = await reviewArticle(result.article,evidence);
    requireEditorialApproval(editorial);
  } catch (error) {
    error.requests = (Number(generation.requests)||1) + Math.max(1,Number(error.requests)||0);
    error.tokens = (Number(generation.tokens)||0) + (Number(error.tokens)||0);
    if (editorial?.skipped) {
      error.article = result.article;
      error.provider = generation.provider;
      error.editorialReview = { skipped:true, reason:editorial.reason };
    }
    throw error;
  }
  return {
    ...result,
    provider:generation.provider,
    tokens:(Number(generation.tokens)||0)+(Number(editorial.tokens)||0),
    requests:(Number(generation.requests)||1)+(Number(editorial.requests)||0),
    editorialReview:editorial.skipped ? { skipped:true, reason:editorial.reason } : editorial.review
  };
}
