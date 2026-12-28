import assert from "node:assert/strict";
import { buildQualityRetryPrompt, validateAnalysisHeadings } from "./writer.mjs";
const retry=buildQualityRetryPrompt("base prompt",{body:"English draft"},new Error("Arabic-first validation failed: Arabic-first requirement failed: Arabic letter ratio 0.08; minimum 0.55"),0,"repair lists","rewrite");
assert.match(retry,/أعد كتابة body كاملاً بالعربية الفصحى/);
assert.match(retry,/55%/);
assert.match(retry,/لا تكرر pros وcons/);

const largeEvidence={
  title:"Example Work",type:"game",sourceId:"game:1",releaseDate:"2026-01-01",
  reviewReadiness:"review",overview:"Verified catalog overview ".repeat(30),
  sources:[
    {name:"Catalog",kind:"catalog-metadata",url:"https://example.com/catalog",extract:"catalog evidence ".repeat(100)},
    {name:"IGN",kind:"independent-review",url:"https://ign.com/review",extract:"independent review evidence ".repeat(150)},
    {name:"GameSpot",kind:"independent-review",url:"https://gamespot.com/review",extract:"independent review evidence ".repeat(150)},
    {name:"Official",kind:"official",url:"https://example.com/official",extract:"official evidence ".repeat(100)}
  ],
  genres:["Action"],platforms:["PC"],youtubeVideoId:"abcdefghijk",youtubeVideoTitle:"Official Trailer"
};
const compactRetry=buildQualityRetryPrompt(
  "A very large original prompt ".repeat(2000),
  {headline:"Example",summary:"summary ".repeat(500),verdict:"verdict ".repeat(500),body:"body ".repeat(5000),scores:{story:8},pros:["one","two","three"],cons:["one","two"]},
  new Error("does not clearly help the reader decide whether the work is suitable or worth their time"),
  0,"repair lists","rewrite",largeEvidence
);
assert.ok(compactRetry.length<12000,"provider repair prompt should stay bounded instead of repeating the full original prompt and draft");
assert.match(compactRetry,/independent review evidence/);
assert.doesNotMatch(compactRetry,/A very large original prompt/);

const publisherRetry=buildQualityRetryPrompt("base",{body:"مسودة" },new Error("Scored review must identify at least two independent critical publishers in its analysis"),0,"repair","rewrite",largeEvidence);
assert.match(publisherRetry,/requiredPublisherNames/);
assert.match(publisherRetry,/ign/);
assert.match(publisherRetry,/gamespot/);
assert.match(publisherRetry,/اسمَي ناشرين مستقلين/);
assert.ok(publisherRetry.includes("independent review evidence ".repeat(23).slice(0,100)),"publisher evidence excerpts must remain available to the repair prompt");

const headingsRetry=buildQualityRetryPrompt("base prompt",{body:"مسودة قصيرة"},new Error("Article needs at least three distinct analysis headings (found 2)"),0,"repair lists","rewrite");
assert.match(headingsRetry,/ثلاثة عناوين تحليلية مستقلة على الأقل/);
assert.match(headingsRetry,/3 إلى 5 أقسام مختلفة/);
assert.deepEqual(validateAnalysisHeadings({body:"## القسم الأول\nنص\n## القسم الثاني\nنص\n### القسم الثالث\nنص"}),{analysisHeadings:3});
assert.throws(()=>validateAnalysisHeadings({body:"## قسم أول\nنص\n## قسم ثان\nنص"}),/at least three distinct analysis headings/);
assert.throws(()=>validateAnalysisHeadings({body:"## قسم أول\nنص\n## قسم أول\nنص\n### قسم ثان\nنص"}),/at least three distinct analysis headings/);
console.log("Analysis heading retry tests passed.");
