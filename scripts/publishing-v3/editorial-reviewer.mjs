import { generateJson, availableProviders } from "./providers.mjs";
import { compactEvidenceForPrompt } from "./sources.mjs";

function parseReview(raw) {
  const cleaned = String(raw || "").trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/i, "");
  const value = JSON.parse(cleaned);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Gemini returned an invalid review object");
  return value;
}

function validateReview(review) {
  const allowed = ["low","medium","high"];
  if (typeof review.approved !== "boolean" || !Number.isFinite(Number(review.score)) ||
      Number(review.score) < 0 || Number(review.score) > 10 ||
      !allowed.includes(review.factualRisk) || !allowed.includes(review.repetition) ||
      !allowed.includes(review.exaggeration) || !Array.isArray(review.issues) ||
      !review.issues.every(issue => typeof issue === "string") ||
      (review.notes !== undefined && typeof review.notes !== "string")) {
    throw new Error("Gemini editorial review schema validation failed");
  }
}

export async function reviewArticle(article, evidence) {
  if (!availableProviders().length) return { skipped:true, reason:"No editorial AI provider is configured", provider:null, tokens:0, requests:0 };
  const isPreview = article.reviewMode === "preview";
  const isAudience = article.reviewMode === "audience";
  const isLimited = article.reviewMode === "limited";
  const prompt = [
    "أنت محرر تدقيق مستقل لموقع VibeCritic. راجع المقال العربي قبل النشر، ولا تعِد كتابته.",
    "نوع المقال: " + (isPreview ? "معاينة استباقية قبل الإصدار بلا درجة نهائية" : isAudience ? "تحليل مبني على تقييم الجمهور من مصدر موثق، وليس درجة تحريرية" : isLimited ? "قراءة معلوماتية محدودة الأدلة بلا درجة أو حكم نهائي" : "مراجعة نقدية كاملة ذات درجة نهائية"),
    "قارن كل ادعاء واقعي في المقال بملف الأدلة المرفق. لا تعتبر وجود رابط مصدر دليلاً على أن كل ما في المقال صحيح.",
    "افحص اختلاق التفاصيل، والخلط بين الحقائق والاستنتاجات، والادعاء الكاذب بتجربة مباشرة، والتكرار والحشو، وحدود الأدلة ودقة وصف المصادر. ارفض تسريب عبارات الكواليس مثل ملف الأدلة والمواد المقدمة وخلاصة البحث المرفقة إلى النص المنشور.",
    "قيّم القيمة المضافة للقارئ بصورة مستقلة عن طول المقال: هل يجيب بوضوح هل يستحق العمل المشاهدة أو اللعب، ولمن يناسب، وما الذي يميزه وما أبرز تحفظاته؟ هل يوضح الحاجة إلى الأجزاء السابقة وأماكن المشاهدة عندما تتوفر بيانات موثوقة؟ ارفض الحشو وإعادة صياغة بيانات الكتالوج أو الموسوعة بلا تفسير أو فائدة جديدة. في المراجعة النهائية افحص عمق ستة محاور تحليلية على الأقل وثمانية فقرات جوهرية، ولا تعتبر بلوغ عدد الكلمات دليلاً على الجودة. يجب أن تضيف كل فقرة حقيقة موثقة أو مقارنة نقدية أو تفسيراً محدداً. يجب أن تكون القراءة البحثية صريحة بأنها ليست تجربة مشاهدة أو لعب شخصية.",
    "تحقق من أن المقال يذكر أسماء مصادره النقدية عند الاستناد إلى آرائها، ويميز بين كل مصدر والآخر، ولا يحول وصفاً ترويجياً أو متوسط جمهور إلى حقيقة نقدية. افحص تغطية عناصر الموضوع ذات الصلة بنوعه، واذكر فجوات التغطية الجوهرية في issues.",
    isPreview
      ? "تحقق من أن تاريخ الإصدار مستقبلي وأن الحقائق منفصلة عن التوقعات، ولا تسمح بدرجة رقمية أو حكم نهائي."
      : isAudience
        ? "تحقق من تطابق متوسط الجمهور وعدد الأصوات واسم المنصة مع الأدلة، وانسب الدرجة للمصدر ولا تعرضها كتقييم VibeCritic أو تخترع درجات فرعية."
        : isLimited
          ? "تحقق من أن كل معلومة واقعية مسندة، وأن المقال يميز المؤكد عن المجهول، ولا يختلق تجربة أو عيوباً أو مزايا فنية، ولا يتضمن درجة أو حكماً نهائياً. قيّم جودة التحرير والوضوح والاكتمال ضمن حدود الأدلة فقط."
          : "تحقق من أن كل درجة ومحور نقدي مدعوم بأدلة فعلية كافية، وارفض أي محور لا تسمح الأدلة بتقييمه. افحص عمق القصة/الشخصيات، وطبيعة التجربة أو الأداء، والعالم/البناء، والعناصر الفنية، والإيقاع، وخلاصة قرار القارئ بحسب نوع العمل. ارفض الفقرات العامة التي لا تضيف معلومة أو تحليلاً قابلاً للتتبع.",
    "أخرج JSON صالحاً فقط بهذه المفاتيح: approved (boolean), score (number 0..10), factualRisk (low|medium|high), repetition (low|medium|high), exaggeration (low|medium|high), issues (array of short Arabic strings), notes (short Arabic string). لا تضف Markdown أو نصاً خارج JSON.",
    isPreview
      ? "ارفض إذا كان تاريخ الإصدار غير مستقبلي، أو عرض المقال توقعات كحقائق، أو تضمن تقييماً نهائياً."
      : isAudience
        ? "ارفض إذا كان متوسط الجمهور أو عدد الأصوات غير مطابق للمصدر، أو نُسبت الدرجة إلى VibeCritic، أو اختُلقت آراء الجمهور أو تفاصيل التجربة."
        : isLimited
          ? "ارفض عند وجود اختلاق واقعي جوهري، أو ادعاء تجربة مباشرة، أو درجة/حكم نهائي غير مسند، أو تقديم معلومات غير مؤكدة كحقائق. لا ترفض لمجرد أن الأدلة لا تسمح بتحليل الجودة الفنية؛ المطلوب تقييم أمانة القراءة المعلوماتية وجودتها."
          : "ارفض عند وجود خطر واقعي جوهري أو اختلاق واضح أو نقص شديد في اكتمال المراجعة أو حشو/تكرار شديد أو تضليل القارئ. لا تكن متساهلاً ولا متشدداً بلا سبب.",
    "ملف الأدلة: " + JSON.stringify(compactEvidenceForPrompt(evidence)),
    "المقال: " + JSON.stringify({title:article.title,summary:article.summary,verdict:article.verdict,body:article.body,pros:article.pros,cons:article.cons,sources:article.sources,youtubeVideoId:article.youtubeVideoId,youtubeVideoTitle:article.youtubeVideoTitle})
  ].join("\n\n");

  let generated = null;
  try {
    generated = await generateJson(prompt,{maxTokens:2400});
    const review = generated.value;
    validateReview(review);
    const rejected = !review.approved || Number(review.score) < 7 ||
      review.factualRisk === "high" || review.repetition === "high" || review.exaggeration === "high";
    if (rejected) {
      const reasons = (review.issues || []).slice(0,5).join("; ") || review.notes || "Editorial quality gate rejected the article";
      throw new Error("Editorial review rejected article (score " + review.score + "/10): " + reasons);
    }
    return {skipped:false,provider:generated.provider,model:generated.model,review,tokens:generated.tokens||0,requests:generated.requests||1};
  } catch (error) {
    if (String(error?.message||error).startsWith("Editorial review rejected article")) throw error;
    const timedOut = error?.name === "TimeoutError" || /timeout|timed out|aborted/i.test(String(error?.message||error));
    return {skipped:true,reason:"Editorial AI review "+(timedOut?"timed out":"unavailable")+"; local article validation remains required: "+String(error?.message||error).slice(0,280),provider:null,tokens:Number(error?.tokens ?? generated?.tokens)||0,requests:Number(error?.requests ?? generated?.requests)||0};
  }
}
