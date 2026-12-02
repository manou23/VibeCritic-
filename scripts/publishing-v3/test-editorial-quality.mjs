import assert from "node:assert/strict";
import { validateEditorialCopy, buildMetaDescription } from "./editorial-quality.mjs";

const valid = {
  headline:"هل يستحق هذا الفيلم المشاهدة؟",
  summary:"قراءة تحريرية تجمع معلومات الإنتاج والاستقبال النقدي وتوضح الجمهور الذي قد يستمتع بهذا العمل.",
  verdict:"يستحق المشاهدة لمحبي الدراما ذات الإيقاع الهادئ، بينما قد لا يناسب من يبحث عن أحداث سريعة. التوصية مبنية على مراجعات نقدية منشورة وليست تجربة مشاهدة شخصية.",
  body:[
    "## ما الذي يقدمه العمل؟",
    "يعرض العمل حكاية درامية تتقدم عبر شخصيات متباينة، وتمنح المراجعات المنشورة صورة أوضح عن أسلوب السرد والموضوعات التي يناقشها.",
    "## ما الذي يميزه؟",
    "تتفق مراجعتا الناشرين على قوة أداء الشخصيات، لكنهما تختلفان في تقدير الإيقاع؛ وهذا الاختلاف مهم لمن يفضل إيقاعاً سريعاً.",
    "## لمن يناسب؟",
    "يناسب محبي الدراما الهادئة، ومن يهتم بالشخصيات أكثر من الحركة. أما من يريد حبكة سريعة فقد لا يكون خياره الأول.",
    "## هل يستحق وقتك؟",
    "توصيتنا أن تمنحه فرصة إذا كان هذا النوع قريباً من ذوقك، مع الانتباه إلى أن بطء الإيقاع قد لا يناسب الجميع."
  ].join("\n\n")
};
assert.equal(validateEditorialCopy(valid).uncertaintyCount,0);
assert.throws(()=>validateEditorialCopy({...valid,body:valid.body+"\n\nملف الأدلة: مدخلات النموذج"}),/Internal research wording leaked/);
assert.throws(()=>validateEditorialCopy({...valid,body:valid.body+"\n\nلا يمكن تأكيد ذلك. لا تثبت المعلومات هذا. لا يمكن الجزم."}),/Repeated uncertainty language/);
assert.throws(()=>validateEditorialCopy({...valid,body:valid.body+"\n\n"+valid.body.split("\n\n")[1]}),/Duplicate paragraph/);
assert.throws(()=>validateEditorialCopy({...valid,headline:"عنوان",summary:"ملخص",verdict:"خلاصة",body:"نص عام بلا توصية أو جمهور محدد"}),/does not clearly help the reader decide/);
const meta=buildMetaDescription("هذه جملة وصفية طويلة جداً ".repeat(20),160);
assert.ok(meta.length<=160);
assert.ok(meta.endsWith("…"));
console.log("Editorial quality gate tests passed.");
