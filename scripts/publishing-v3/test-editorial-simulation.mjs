import assert from "node:assert/strict";
import { buildPrompt } from "./writer.mjs";
import { buildSpecialistEditorialContext } from "./editorial-specialists.mjs";
import { validateEditorialCopy } from "./editorial-quality.mjs";
import { buildReviewSearchFeeds, hasIndependentReviewEvidence, isTrustedReviewUrl } from "./sources.mjs";

// Offline editorial simulation: no API calls, provider calls, publishing, or writes to content.
const fixtures = [
  { type:"movie", title:"Dune: Part Two", expected:"film" },
  { type:"series", title:"Fallout", expected:"TV series" },
  { type:"game", title:"Helldivers 2", expected:"video game" }
];

const sampleCopy = {
  headline:"هل يستحق هذا العمل وقتك؟",
  summary:"تقدم هذه القراءة صورة واضحة عن العمل وسياقه وما يميزه وفق المعلومات المنشورة ومراجعات النقاد المستقلة. وهي تساعد القارئ على تحديد مدى ملاءمته لاهتماماته، مع الفصل بين الحقائق الرسمية وآراء المراجعين والاستنتاج التحريري.",
  verdict:"نوصي به لمن يهتم بهذا النوع ويبحث عن تجربة متماسكة بحسب ما تصفه المراجعات المنشورة. وقد لا يكون الخيار الأنسب لمن يفضل إيقاعاً مختلفاً أو عناصر أخرى. القرار هنا مبني على مقارنة مصادر نقدية منشورة، وليس على ادعاء مشاهدة أو لعب شخصية.",
  body:[
    "## ما الذي يقدمه العمل؟",
    "يعرض العمل فكرته الأساسية ضمن سياق إنتاجي واضح، وتساعد المعلومات الرسمية ومراجعات الناشرين على فهم نوع التجربة التي يقدمها دون اختلاق تفاصيل غير منشورة.",
    "## ما الذي يميزه؟",
    "تشير مراجعات مستقلة إلى جوانب محددة في طريقة تقديم العمل، مع اختلاف النقاد في وزن بعض العناصر؛ لذلك ننسب كل ملاحظة إلى مصدرها ولا نقدمها كإجماع شامل.",
    "## لمن يناسب؟",
    "يناسب محبي هذا النوع ممن يبحثون عن عمل بهذه السمات، بينما قد لا يلائم من يفضل إيقاعاً أسرع أو معالجة مختلفة للموضوع.",
    "## هل يستحق وقتك؟",
    "توصيتنا أن يضعه المهتمون بهذا النوع ضمن خياراتهم، مع قراءة نقاط الاختلاف النقدي قبل اتخاذ القرار النهائي."
  ].join("\n\n")
};

for (const fixture of fixtures) {
  const sources = [
    { name:"IGN", url:"https://www.ign.com/articles/example-review", extract:"Independent review evidence ".repeat(30), kind:"independent-review" },
    { name:"GameSpot", url:"https://www.gamespot.com/reviews/example-review", extract:"Second independent review evidence ".repeat(30), kind:"independent-review" }
  ];
  const evidence = {
    title:fixture.title, type:fixture.type, reviewReadiness:"review",
    releaseDate:"2024-01-01", rating:8, ratingScale:10, votes:1000,
    overview:"A verified description of the work and its creative premise, grounded in the official catalog record. ".repeat(3),
    genres:["Drama","Science fiction"],
    platforms:fixture.type === "game" ? ["PC","PlayStation 5"] : [],
    cast:fixture.type === "game" ? [] : ["Actor One","Actor Two","Actor Three"],
    runtime:fixture.type === "movie" ? 125 : null,
    seasons:fixture.type === "series" ? 2 : null,
    episodes:fixture.type === "series" ? 16 : null,
    sourceName:"TMDB", sources, wikipedia:{ extract:"Secondary reception context" },
    youtubeVideoId:"abcdefghijk", youtubeVideoTitle:"Official Trailer"
  };
  const prompt = buildPrompt(evidence);
  assert.ok(prompt.includes(fixture.title), fixture.title + ": title missing from prompt");
  assert.ok(prompt.includes("لا تدّع"), fixture.title + ": firsthand-experience safeguard missing");
  assert.ok(prompt.includes("هل يستحق"), fixture.title + ": reader-decision requirement missing");
  assert.ok(prompt.includes("IGN") && prompt.includes("GameSpot"), fixture.title + ": independent sources missing");
  assert.ok(prompt.includes("المهارات التخصصية V1"), fixture.title + ": specialist editorial context missing");
  const specialist = buildSpecialistEditorialContext(evidence);
  assert.ok(specialist.includes("حدود الحكم"), fixture.title + ": specialist limits missing");
  assert.ok(!buildSpecialistEditorialContext({ ...evidence, reviewReadiness:"preview" }), fixture.title + ": previews must not receive final-review skills");

  const feeds = buildReviewSearchFeeds(fixture.title, fixture.type);
  assert.ok(feeds.length >= 5, fixture.title + ": insufficient discovery feeds");
  assert.ok(feeds.some(feed => feed.query.includes(fixture.expected)), fixture.title + ": type-specific search label missing");
  assert.equal(hasIndependentReviewEvidence(sources, 2), true, fixture.title + ": two-source evidence threshold failed");
  assert.equal(isTrustedReviewUrl(sources[0].url), true, fixture.title + ": trusted publisher validation failed");
  validateEditorialCopy(sampleCopy);
}

assert.equal(hasIndependentReviewEvidence([{ kind:"independent-review", url:"https://example.com/review", extract:"x".repeat(700) }], 2), false);
console.log("Offline editorial simulations passed for movie, series, and game. No network or publishing actions were performed.");
