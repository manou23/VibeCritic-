import assert from "node:assert/strict";
import { validateArabicFirst, validateEditorialCopy, buildMetaDescription } from "./editorial-quality.mjs";

const valid = {
  headline:"هل يستحق هذا الفيلم المشاهدة؟",
  summary:"تقدم هذه القراءة صورة تحريرية واضحة عن الفيلم وسياقه وما يميزه وفق المعلومات المنشورة ومراجعات النقاد المستقلة.",
  verdict:"نوصي به لمن يهتم بهذا النوع ويبحث عن تجربة مناسبة لذوقه، وقد لا يكون الخيار الأفضل لمن يفضل إيقاعاً أسرع. الحكم مبني على مراجعات منشورة وليس تجربة مشاهدة شخصية.",
  body:[
    "## ما الذي يقدمه العمل؟",
    "يعرض العمل حكاية درامية تتقدم عبر شخصيات متباينة، وتمنح المراجعات المنشورة صورة أوضح عن أسلوب السرد والموضوعات التي يناقشها.",
    "## ما الذي يميزه؟",
    "تتفق مراجعتا الناشرين على قوة أداء الشخصيات، لكنهما تختلفان في تقدير الإيقاع؛ وهذا الاختلاف مهم لمن يفضل إيقاعاً سريعاً.",
    "## لمن يناسب؟",
    "يناسب محبي الدراما الهادئة، ومن يهتم بالشخصيات أكثر من الحركة. أما من يريد حبكة سريعة فقد لا يكون خياره الأول.",
    "## خلاصة القراءة",
    "توصيتنا أن تمنحه فرصة إذا كان هذا النوع قريباً من ذوقك، مع الانتباه إلى أن بطء الإيقاع قد لا يناسب الجميع."
  ].join("\n\n")
};
assert.equal(validateEditorialCopy(valid).uncertaintyCount,0);
const naturalRecommendation = {
  ...valid,
  body: valid.body.replace(
    "يناسب محبي الدراما الهادئة، ومن يهتم بالشخصيات أكثر من الحركة. أما من يريد حبكة سريعة فقد لا يكون خياره الأول.",
    "إذا كنت من محبي الدراما الهادئة وتهتم بالشخصيات أكثر من الحركة، فقد يكون هذا العمل خياراً مناسباً لك. أما من يريد حبكة سريعة فقد لا يكون خياره الأول."
  )
};
assert.equal(validateEditorialCopy(naturalRecommendation).uncertaintyCount,0);
const alternateRecommendation = {
  ...valid,
  body: valid.body.replace(
    "يناسب محبي الدراما الهادئة، ومن يهتم بالشخصيات أكثر من الحركة. أما من يريد حبكة سريعة فقد لا يكون خياره الأول.",
    "قد لا يكون الخيار الأفضل لمن يبحث عن حبكة سريعة، لكنه يظل مناسباً لمن يفضل الدراما الهادئة."
  )
};
assert.equal(validateEditorialCopy(alternateRecommendation).uncertaintyCount,0);
assert.ok(validateArabicFirst({...valid,body:valid.body+"\n\nيتناول الفيلم The Man with the Bag شخصية سانتا."}).arabicLetterRatio >= 0.55);
assert.throws(()=>validateArabicFirst({...valid,body:"The film follows a group of characters through a Christmas heist. The pacing is slow and the jokes rarely work."}),/Arabic-first requirement failed/);
assert.throws(()=>validateArabicFirst({...valid,body:valid.body+"\n\n## ما الذي يقدمه العمل؟\n\nفقرة إضافية عن العمل."}),/duplicate section headings/);
assert.throws(()=>validateArabicFirst({...valid,body:valid.body+"\n\n## الحكم النهائي\n\nخلاصة مكررة."}),/belong in structured article fields/);
assert.throws(()=>validateEditorialCopy({...valid,body:valid.body+"\n\nملف الأدلة: مدخلات النموذج"}),/Internal research wording leaked/);
assert.throws(()=>validateEditorialCopy({...valid,body:valid.body+"\n\nلا يمكن تأكيد ذلك. لا تثبت المعلومات هذا. لا يمكن الجزم."}),/Uncertainty language density too high/);
assert.throws(()=>validateEditorialCopy({...valid,body:valid.body+"\n\n"+valid.body.split("\n\n")[1]}),/Duplicate paragraph/);
assert.throws(()=>validateEditorialCopy({...valid,headline:"عنوان",summary:"ملخص",verdict:"خلاصة",body:"## وصف العمل\\n\\nيقدم هذا النص وصفاً عاماً للعمل وسياقه ومعلومات الإنتاج المتاحة دون تفاصيل إضافية."}),/does not clearly help the reader decide/);

const isolatedNaturalRecommendation = {
  headline:"قراءة تحريرية للعمل",
  summary:"تتناول هذه القراءة بنية العمل وسياقه والعناصر التي ناقشتها المصادر المستقلة، مع توضيح حدود المعلومات المتاحة للقارئ.",
  verdict:"تقدم هذه الخلاصة صورة متوازنة عن طبيعة العمل واختلاف زوايا تناوله في المراجعات المنشورة، دون الادعاء بتجربة شخصية أو تعميم رأي مصدر واحد.",
  body:[
    "## ملامح العمل",
    "يعتمد العمل على مجموعة من الشخصيات ومسار سردي تتضح ملامحه عبر المعلومات المنشورة والمراجعات النقدية المستقلة.",
    "## عناصر التجربة",
    "تتناول المصادر أسلوب السرد وتطور الشخصيات، وتختلف في تقدير بعض اختيارات الإيقاع والبناء الدرامي.",
    "## الجمهور الذي قد يفضله",
    "إذا كنت من محبي الدراما الهادئة والقصص التي تركز على الشخصيات، فقد يكون هذا العمل مناسباً لذوقك، بينما قد يفضل الباحثون عن إيقاع سريع خياراً آخر."
  ].join("\n\n")
};
assert.doesNotThrow(()=>validateEditorialCopy(isolatedNaturalRecommendation));
assert.throws(()=>validateEditorialCopy({
  ...isolatedNaturalRecommendation,
  body:isolatedNaturalRecommendation.body.replace(
    "إذا كنت من محبي الدراما الهادئة والقصص التي تركز على الشخصيات، فقد يكون هذا العمل مناسباً لذوقك، بينما قد يفضل الباحثون عن إيقاع سريع خياراً آخر.",
    "يتناول العمل مجموعة من الشخصيات ضمن سياق درامي متنوع، وتعرض المصادر آراء مختلفة حول إيقاعه وبنائه."
  )
}),/does not clearly help the reader decide/);

const meta=buildMetaDescription("هذه جملة وصفية طويلة جداً ".repeat(20),160);
assert.ok(meta.length<=160);
assert.ok(meta.endsWith("…"));
console.log("Editorial quality gate tests passed.");
