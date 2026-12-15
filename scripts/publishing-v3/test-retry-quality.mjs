import assert from "node:assert/strict";
import { buildQualityRetryPrompt } from "./writer.mjs";
const retry=buildQualityRetryPrompt("base prompt",{body:"English draft"},new Error("Arabic-first validation failed: Arabic-first requirement failed: Arabic letter ratio 0.08; minimum 0.55"),0,"repair lists","rewrite");
assert.match(retry,/أعد كتابة body كاملاً بالعربية الفصحى/);
assert.match(retry,/55%/);
assert.match(retry,/لا تكرر pros وcons/);
