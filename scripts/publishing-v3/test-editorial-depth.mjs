import assert from "node:assert/strict";
import { validateReviewDepth } from "./editorial-depth.mjs";

const paragraph = "تقدم هذه الفقرة تحليلاً محدداً للعنصر المطروح، وتشرح أثره في تجربة الجمهور مع ربط الملاحظة بالسياق النقدي والمعلومات المنشورة. لا تكتفي بوصف عام، بل توضح لماذا يهم هذا الاختيار وما الذي يضيفه إلى العمل وكيف ينعكس على قرار القارئ. ".repeat(4);
const body = [
  "## القصة والشخصيات",
  paragraph,
  "## أسلوب اللعب والآليات",
  paragraph,
  "## العالم وتصميم المراحل",
  paragraph,
  "## الإخراج والصورة والصوت",
  paragraph,
  "## التقدم والمحتوى والأداء",
  paragraph,
  "## اختلاف آراء النقاد",
  paragraph,
  "## لمن تناسب التجربة؟",
  paragraph,
  "## هل تستحق وقتك؟",
  paragraph
].join("\n\n");
const article = { type:"game", body, pros:["ميزة أولى","ميزة ثانية","ميزة ثالثة","ميزة رابعة"], cons:["تحفظ أول","تحفظ ثان","تحفظ ثالث"] };
const result = validateReviewDepth(article);
assert.ok(result.words >= 1000);
assert.equal(result.sectionCoverage, 6);
assert.throws(() => validateReviewDepth({...article, body:"## مختصر\n\nنص قصير"}), /Editorial depth validation failed/);
assert.throws(() => validateReviewDepth({...article, pros:["واحدة","اثنتان","ثلاث"]}), /four evidence-based strengths/);
console.log("Editorial depth tests passed.");
