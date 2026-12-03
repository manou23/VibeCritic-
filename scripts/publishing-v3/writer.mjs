import { generateJson, availableProviders } from "./providers.mjs";
import { selectEditorialReviewers, assessEditorialTeam, buildTeamRevisionPrompt, teamRejectionMessage } from "./editorial-team.mjs";
import { reviewArticle } from "./editorial-reviewer.mjs";
import { validateArticle } from "./core.mjs";
import { calculateWeightedReviewScore, SCORE_SCALE_PROMPT } from "../scoring-rubric.mjs";
import { validateEditorialCopy } from "./editorial-quality.mjs";
import { lintArticle } from "./quality-lint.mjs";
import { buildSpecialistEditorialContext } from "./editorial-specialists.mjs";
import { buildSteamCommunityContext } from "./steam-community.mjs";

export function normalizeFinalRating(text, score) {
  const canonical = Number(score).toFixed(1) + "/10";
  return String(text || "").replace(/(\d+(?:[.,]\d+)?)\s*(?:\/\s*10|من\s*10)/g, canonical);
}

export function normalizeBodyFinalRating(text, score) {
  const canonical = Number(score).toFixed(1) + "/10";
  return String(text || "").replace(/(\*{0,2}(?:التقييم النهائي|التقييم العام|الدرجة النهائية|Final score|Overall score)\s*[:：]?\s*)(\d+(?:[.,]\d+)?\s*(?:\/\s*10|من\s*10))(\*{0,2})/gi, (_, label, rating, emphasis) => label + canonical + emphasis);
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
    const quality = validateArticle(article, { minWords:1000, minCharacters:5200 });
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

  // Fail closed: catalog, encyclopedia and promotional material must never become a scored review.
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
    "هذه معاينة قبل الإصدار وليست مراجعة نهائية. اذكر موعد الإصدار المستقبلي، ولا تمنح درجة أو حكماً نهائياً ولا تدّع تجربة مباشرة. افصل الحقائق عن التوقعات.",
    "اكتب 650 إلى 850 كلمة عربية مفيدة، مع عرض الفكرة والمعلومات الرسمية وما ننتظره عند الإصدار دون اختلاق تفاصيل أو جودة فنية.",
    "أخرج JSON صالحاً فقط بالمفاتيح headline, summary, verdict, body, pros, cons. لا تضف scores أو score. يجب أن تكون pros مصفوفة من 3 نقاط إيجابية مؤكدة على الأقل، وcons مصفوفة من نقطتين على الأقل تصفان ما لا يمكن تأكيده بعد، لا عيوباً مختلقة. لا تترك المصفوفتين فارغتين ولا تستبدلهما بنص. summary وverdict لا يقل كل منهما عن 90 كلمة.",
    "ملف الأدلة: " + JSON.stringify(evidence)
  ] : isAudience ? [
    "اكتب مقالاً عربياً تحليلياً يساعد القارئ على اتخاذ قرار واضح بشأن العمل، اعتماداً على المعلومات المتاحة ومتوسط تقييم الجمهور الموثق لموقع VibeCritic.",
    "هذا ليس تقييماً تحريرياً مستقلاً. اعرض متوسط المصدر كما هو مع اسم المنصة ومقياسها وعدد الأصوات، واذكر بوضوح أن الدرجة المعروضة ليست درجة تحريرية صادرة عن VibeCritic. لا تنشئ أي درجة نهائية أو درجات فرعية أو أحكاماً رقمية من عندك.",
    "لا تدّع تجربة لعب أو مشاهدة مباشرة. قدّم إجابة عملية: لمن يناسب العمل، ما أبرز ما يميزه وفق المصادر، ما التحفظات التي ذكرها النقاد، وهل يستحق وقت القارئ. اذكر هل يحتاج القارئ إلى مشاهدة الأجزاء السابقة، وأين يتوفر العمل إذا وردت بيانات مشاهدة موثوقة. انسب كل رأي إلى ناشره، وافصل متوسط الجمهور عن النقد والحقائق الرسمية.",
    "اكتب متن body بين 650 و850 كلمة عربية فعلية مع ثلاثة عناوين تحليلية مناسبة على الأقل، وsummary وverdict لا يقل كل منهما عن 90 كلمة.",
    "أخرج JSON صالحاً فقط بالمفاتيح headline, summary, verdict, body, pros, cons. لا تضف scores أو score. يجب أن تكون pros مصفوفة من 3 نقاط إيجابية موثقة على الأقل، وcons مصفوفة من نقطتين على الأقل تصفان حدود المعلومات أو الجوانب غير المحسومة، لا عيوباً مختلقة. لا تترك المصفوفتين فارغتين ولا تستبدلهما بنص.",
    "بيانات متوسط الجمهور ومصدره وعدد الأصوات: " + JSON.stringify({rating:evidence.rating,ratingScale:evidence.ratingScale,votes:evidence.votes,sourceName:evidence.sourceName}),
    "ملف الأدلة: " + JSON.stringify(evidence)
  ] : isLimited ? [
    "اكتب قراءة معلوماتية عربية محدودة الأدلة لموقع VibeCritic اعتماداً حصراً على ملف الأدلة أدناه.",
    "المصادر المتاحة وصف قاعدة بيانات، ومادة موسوعية، وإعلان ترويجي. هذه المصادر تثبت بعض المعلومات الأساسية فقط، ولا تثبت جودة التنفيذ أو تجربة مشاهدة/لعب. لا تقدّم النص بوصفه مراجعة مشاهدة أو مراجعة نهائية، ولا تدّع تجربة شخصية.",
    "ممنوع وضع أي درجة رقمية أو تقييم من 10 أو ترتيب جودة. لا تملأ محاور الإخراج أو الصورة أو الصوت أو الإيقاع بتخمينات. اذكر بوضوح ما نعرفه وما لا تسمح الأدلة بحسمه.",
    "اكتب متن body بين 650 و850 كلمة عربية فعلية، دون حشو أو تكرار. استخدم فقط أقساماً تناسب الأدلة: ## ما الذي نعرفه عن العمل؟؛ ## القصة أو الفكرة المعلنة؛ ## معلومات الإنتاج والطاقم؛ ## ما الذي يمكن تأكيده؟؛ ## ما الذي لا نعرفه بعد؟؛ ## لمن قد يهم هذا العمل؟؛ ## خلاصة حدود الأدلة. احذف أي قسم لا تتوفر له معلومات موثقة.",
    "لا تصف الإعلان كما لو أنك شاهدت كل مشاهده. لا تستنتج من الملصق جودة الصورة، ولا من أسماء الممثلين جودة الأداء، ولا من التصنيف جودة السرد. لا تخلط بين تقييم الجمهور أو وصف الناشر وبين حكم تحريري مستقل.",
    "اجعل pros ثلاث نقاط من المعلومات أو العناصر المؤكدة فقط، لا مديحاً لجودة غير مثبتة. واجعل cons نقطتين على الأقل من الأسئلة أو الجوانب غير المحسومة، لا عيوباً فنية مختلقة.",
    "verdict خلاصة صريحة من 90 كلمة على الأقل تقول إن هذه قراءة محدودة ولا تمنح حكماً نهائياً. summary لا يقل عن 90 كلمة ويصف العمل مع بيان حدود المعلومات.",
    "أخرج JSON صالحاً فقط بالمفاتيح: headline, summary, verdict, body, pros, cons. لا تضف scores أو score.",
    "سبب تصنيف الأدلة: " + String(evidence.reviewReadinessReason || "لم تتوفر أدلة مستقلة كافية لتقييم التنفيذ."),
    "ملف الأدلة والمصادر: " + JSON.stringify(evidence)
  ] : [
    "اكتب مراجعة نقدية عربية نهائية كاملة واحترافية لموقع VibeCritic تساعد القارئ على اتخاذ قرار المشاهدة أو اللعب، اعتماداً حصراً على المعلومات الموثقة أدناه.",
    "هذه مراجعة نهائية تحريرية للعمل بعد صدوره، وليست معاينة استباقية ولا مسودة ولا قراءة محدودة. يجب إصدار حكم نقدي واضح ودرجة نهائية مبررة. لا تدّع أنك لعبت اللعبة أو شاهدت الفيلم/المسلسل بنفسك؛ قدّمها بأمانة بوصفها مراجعة تحريرية نهائية مبنية على معلومات موثقة ومواد رسمية ومصادر مستقلة كافية، وافصل بوضوح بين الحقائق والاستنتاجات.",
    "اكتب متن body بين 1000 و1200 كلمة عربية فعلية على الأقل. لا تحتسب العناوين والقوائم والملخص ضمن العدد. لا تختصر التحليل ولا تكرر الفكرة بصيغ مختلفة.",
    "نظّم المقال بعناوين قصيرة مناسبة لنوع العمل: مقدمة وسياق؛ ما الذي يقدمه العمل؟؛ عناصر التميز؛ ملاحظات النقاد ونقاط الخلاف؛ هل تحتاج إلى الأجزاء السابقة؟ (عند انطباق ذلك)؛ لمن يناسب؟؛ هل يستحق وقتك؟؛ الحكم النهائي. حلّل الصورة والصوت والإيقاع أو أسلوب اللعب فقط عندما تسندها مراجعات نقدية فعلية.",
    "قدّم تفاصيل محددة لا كلاماً إنشائياً عاماً. اربط كل معلومة أو استنتاج نقدي محدد بالمصدر المناسب بذكر اسم الناشر داخل الفقرة، وميّز بوضوح بين المعلومة الرسمية ورأي الناقد والاستنتاج التحريري. قارن بين المصادر النقدية المستقلة ولا تنسب رأي مصدر واحد إلى إجماع النقاد. لا تخترع أحداثاً أو مشاهد أو آليات لعب أو أداءً أو مشكلات تقنية أو انطباعات تجربة مباشرة. إذا لم تتوفر أدلة كافية على عنصر بعينه، لا تملأ الفراغ بالتخمين.",
    "استخدم المصادر النقدية المستقلة المتاحة واذكر أسماء ناشريها بوضوح. لخّص نقاط الاتفاق والاختلاف دون ادعاء إجماع غير موجود. يمكن الاستفادة من قسم Reception في ويكيبيديا كملخص ثانوي لاستقبال النقاد، مع نسبته صراحة إلى ويكيبيديا وعدم تقديمه كمصدر أولي. استخدم TMDB والبيانات الرسمية للحقائق التعريفية والإنتاجية، وOMDb لمؤشرات Rotten Tomatoes وMetacritic عند توفرها مع تاريخ الفحص. لا تخلط تقييمات المنصات بدرجة VibeCritic. لا تمنح أي محور درجة إلا إذا دعمه نقد منشور واضح.",
    "اختم بتوصية تحريرية صريحة ومعللة: هل يستحق المشاهدة/اللعب، ولأي جمهور، وما أهم سبب قد يجعل شخصاً يتجاوزه. لا تدّع تجربة مباشرة. لا تضع رقماً نهائياً في verdict أو body من عندك؛ سيُحتسب الرقم آلياً من درجات المحاور.",
    "إذا تضمن ملف الأدلة متوسط تقييم جمهور أو عدد أصوات من منصة، فاذكره فقط بوصفه مؤشراً جماهيرياً ثانوياً منسوباً بوضوح إلى مصدره، ولا تستخدمه بديلاً عن حكم VibeCritic التحريري أو عن الدرجات المستقلة للمحاور.",
    "أخرج JSON كاملاً صالحاً فقط بالمفاتيح: headline, summary, verdict, body, scores, pros, cons.",
    "scores كائن يحوي story وvisuals وsound وpacing بأرقام من 0 إلى 10. معيار المعايرة: " + SCORE_SCALE_PROMPT + ". يجب أن تكون كل درجة مدعومة بأدلة فعلية عن العنصر الذي تقيسه.",
    "pros أربع نقاط محددة على الأقل، وcons ثلاث نقاط محددة على الأقل. verdict حكم نهائي معلل لا يقل عن 90 كلمة. summary لا يقل عن 90 كلمة.",
    "بيانات الفيديو الرسمية الموثقة: " + JSON.stringify({youtubeVideoId:evidence.youtubeVideoId,youtubeVideoTitle:evidence.youtubeVideoTitle,youtubeChannel:evidence.youtubeChannel}),
    "الأدلة والمصادر: " + JSON.stringify(evidence)
  ]).join("\n\n");
  const specialistContext = buildSpecialistEditorialContext(evidence);
  const steamContext = buildSteamCommunityContext(evidence.steamCommunity);
  return [prompt, specialistContext, steamContext].filter(Boolean).join("\n\n");
}
async function validateGeneratedDraft(value, evidence, { isPreview, isAudience } = {}) {
  const result = assemble(value,evidence);
  if (!isPreview) validateEditorialCopy(result.article);
  const lint = lintArticle(result.article,{maxCaveatsPer1000:isAudience ? 8 : 6});
  if (!lint.ok) throw new Error("Quality lint failed: " + lint.issues.join("; "));
  return result;
}

async function runEditorialTeamRound(article, evidence, authorProviderId) {
  const reviewers = selectEditorialReviewers(availableProviders(),authorProviderId);
  if (!reviewers.length) {
    throw new Error("Publishing blocked: V3 requires at least one independent AI reviewer different from the article writer");
  }
  const settled = await Promise.allSettled(
    reviewers.map(provider => reviewArticle(article,evidence,{providerId:provider.id}))
  );
  const requests = settled.reduce((sum,item) =>
    sum + (item.status === "fulfilled" ? Number(item.value.requests)||0 : Number(item.reason?.requests)||0),0);
  const tokens = settled.reduce((sum,item) =>
    sum + (item.status === "fulfilled" ? Number(item.value.tokens)||0 : 0),0);
  const failedProviders = settled
    .map((item,index)=>item.status === "rejected" ? {
      provider:reviewers[index].id,
      reason:String(item.reason?.message || item.reason || "provider unavailable").slice(0,300)
    } : null)
    .filter(Boolean);
  const reviews = settled
    .filter(item=>item.status === "fulfilled")
    .map(item => ({
      provider:item.value.provider,
      model:item.value.model,
      role:item.value.role || "",
      review:item.value.review
    }));
  if (!reviews.length) {
    const error = new Error("All independent V3 AI reviewers failed: " + failedProviders.map(x=>x.provider+": "+x.reason).join(" | "));
    error.requests = requests;
    throw error;
  }
  return { ...assessEditorialTeam(reviews), reviews, unavailable:failedProviders, requests, tokens };
}

export async function writeArticle(evidence) {
  const today = new Date().toISOString().slice(0,10);
  if (evidence.releaseDate && evidence.releaseDate > today && evidence.reviewReadiness !== "preview") throw new Error("Candidate release date is still in the future");
  const isPreview = evidence.reviewReadiness === "preview";
  const isAudience = evidence.reviewReadiness === "audience";
  const isLimited = !isPreview && !isAudience && evidence.reviewReadiness !== "review";
  if (isLimited) throw new Error("Publishing blocked: limited-evidence article is not publishable; V3 requires a scored review, a verified audience rating or a pre-release preview");
  if (availableProviders().length < 2) {
    throw new Error("Publishing blocked: collaborative V3 requires at least two configured AI providers (one writer and one independent reviewer)");
  }

  const prompt = buildPrompt(evidence);
  let totalRequests = 0;
  let totalTokens = 0;
  let generation;
  let result;
  let qualityRepairUsed = false;

  try {
    const first = await generateJson(prompt,{maxTokens:10000});
    generation = {provider:first.provider};
    totalRequests += Number(first.requests)||1;
    totalTokens += Number(first.tokens)||0;

    try {
      result = await validateGeneratedDraft(first.value,evidence,{isPreview,isAudience});
    } catch (qualityError) {
      const minimumWords = isPreview || isAudience ? 650 : 1000;
      const retryGuidance = isPreview
        ? "أعد كتابة المعاينة كاملة من البداية، لا تلخصها. يجب أن يحتوي body وحده على 800 إلى 950 كلمة عربية فعلية، مع ثلاثة عناوين تحليلية على الأقل، ومن دون درجة أو حكم نهائي."
        : isAudience
          ? "أعد كتابة المقال كاملاً من البداية. يجب أن يحتوي body وحده على 700 إلى 850 كلمة عربية فعلية، وأن ينسب متوسط الجمهور إلى المصدر وعدد الأصوات، ويؤكد أن الدرجة ليست درجة تحريرية صادرة عن VibeCritic، ومن دون scores أو score."
          : "أعد كتابة المراجعة كاملة من البداية، لا تلخصها. يجب أن يحتوي body وحده على 1100 إلى 1300 كلمة عربية فعلية، مع ثلاثة عناوين تحليلية على الأقل، وأدلة واضحة لكل درجة.";
      const listRepairGuidance = "شرط إلزامي: أخرج pros كمصفوفة JSON تحتوي 3 عناصر نصية غير فارغة على الأقل، وcons كمصفوفة JSON تحتوي عنصرين نصيين غير فارغين على الأقل. استخرجها من الأدلة والمتن فقط؛ لا تختلق عيوباً أو مزايا. لا تحذف المفتاحين ولا تضعهما كسلسلتين نصيتين.";
      const retry = await generateJson(
        prompt + "\n\nفشلت المسودة السابقة في فحص الجودة: " + String(qualityError.message).slice(0,300) +
        ". الحد الأدنى الإلزامي للمتن هو " + minimumWords + " كلمة. " + listRepairGuidance + retryGuidance +
        " أخرج JSON كاملاً صالحاً فقط، ولا تحذف أقسام المقال أو تستبدلها بملخص.",
        {providerId:first.provider,maxTokens:10000}
      );
      totalRequests += Number(retry.requests)||1;
      totalTokens += Number(retry.tokens)||0;
      result = await validateGeneratedDraft(retry.value,evidence,{isPreview,isAudience});
      qualityRepairUsed = true;
    }

    // Each configured provider other than the author independently audits the same evidence and draft.
    const firstRound = await runEditorialTeamRound(result.article,evidence,generation.provider);
    totalRequests += firstRound.requests;
    totalTokens += firstRound.tokens;

    let finalRound = firstRound;
    let rounds = 1;
    if (firstRound.needsRevision) {
      // The writer has a strict two-call budget: first draft + one evidence-bound revision.
      // If the first call was already spent repairing local quality, fail closed instead of exceeding it.
      if (qualityRepairUsed) {
        throw new Error(teamRejectionMessage(firstRound.reviews) + " (writer revision budget was used by the structural repair)");
      }
      const revision = await generateJson(
        buildTeamRevisionPrompt(prompt,result.article,firstRound.reviews),
        {providerId:generation.provider,maxTokens:10000}
      );
      totalRequests += Number(revision.requests)||1;
      totalTokens += Number(revision.tokens)||0;
      result = await validateGeneratedDraft(revision.value,evidence,{isPreview,isAudience});

      const finalReview = await runEditorialTeamRound(result.article,evidence,generation.provider);
      totalRequests += finalReview.requests;
      totalTokens += finalReview.tokens;
      finalRound = finalReview;
      rounds = 2;
    }

    if (!finalRound.approved) {
      throw new Error(teamRejectionMessage(finalRound.reviews));
    }

    return {
      ...result,
      provider:generation.provider,
      tokens:totalTokens,
      requests:totalRequests,
      editorialReview:{
        collaborative:true,
        writerProvider:generation.provider,
        rounds,
        approved:true,
        team:finalRound.reviews.map(item=>({
          provider:item.provider,
          model:item.model,
          role:item.role,
          review:item.review
        })),
        unavailableProviders:finalRound.unavailable
      }
    };
  } catch (error) {
    error.requests = (Number(error.requests)||0) + totalRequests;
    throw error;
  }
}
