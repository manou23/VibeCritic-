import assert from "node:assert/strict";
import { buildQualityRetryPrompt, validateAnalysisHeadings } from "./writer.mjs";
const retry=buildQualityRetryPrompt("base prompt",{body:"English draft"},new Error("Arabic-first validation failed: Arabic-first requirement failed: Arabic letter ratio 0.08; minimum 0.55"),0,"repair lists","rewrite");
assert.match(retry,/أعد كتابة body كاملاً بالعربية الفصحى/);
assert.match(retry,/55%/);
assert.match(retry,/لا تكرر pros وcons/);

const headingsRetry=buildQualityRetryPrompt("base prompt",{body:"مسودة قصيرة"},new Error("Article needs at least three distinct analysis headings (found 2)"),0,"repair lists","rewrite");
assert.match(headingsRetry,/ثلاثة عناوين تحليلية مستقلة على الأقل/);
assert.match(headingsRetry,/3 إلى 5 أقسام مختلفة/);
assert.deepEqual(validateAnalysisHeadings({body:"## القسم الأول\nنص\n## القسم الثاني\nنص\n### القسم الثالث\nنص"}),{analysisHeadings:3});
assert.throws(()=>validateAnalysisHeadings({body:"## قسم أول\nنص\n## قسم ثان\nنص"}),/at least three distinct analysis headings/);
assert.throws(()=>validateAnalysisHeadings({body:"## قسم أول\nنص\n## قسم أول\nنص\n### قسم ثان\nنص"}),/at least three distinct analysis headings/);
console.log("Analysis heading retry tests passed.");
