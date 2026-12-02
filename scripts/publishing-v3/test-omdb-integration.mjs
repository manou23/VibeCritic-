import assert from "node:assert/strict";
import { fetchOmdbSupplement } from "./sources.mjs";
import { assemble } from "./writer.mjs";

const fixture = {
  Response:"True",
  Ratings:[
    {Source:"Internet Movie Database",Value:"8.1/10"},
    {Source:"Rotten Tomatoes",Value:"92%"},
    {Source:"Metacritic",Value:"78/100"},
    {Source:"Unrelated source",Value:"5/10"}
  ],
  Awards:"Won 2 Oscars. 15 wins & 30 nominations total.",
  BoxOffice:"$120,000,000",
  Rated:"PG-13"
};

const skippedWithoutKey = await fetchOmdbSupplement("tt1234567", "");
assert.equal(skippedWithoutKey, null, "OMDb must be skipped without a key");

const skippedWithoutImdb = await fetchOmdbSupplement("", "test-key");
assert.equal(skippedWithoutImdb, null, "OMDb must be skipped without an IMDb ID");

let requestedUrl = "";
const success = await fetchOmdbSupplement("tt1234567", "test-key", async url => {
  requestedUrl = url;
  return { ok:true, json:async()=>fixture };
});
assert.ok(requestedUrl.startsWith("https://www.omdbapi.com/"));
assert.ok(requestedUrl.includes("i=tt1234567"));
assert.equal(success.metadata.externalRatings.length, 3);
assert.deepEqual(success.metadata.externalRatings[0], {source:"Internet Movie Database",value:"8.1/10"});
assert.equal(success.metadata.omdbAwards, fixture.Awards);
assert.equal(success.metadata.omdbBoxOffice, fixture.BoxOffice);
assert.equal(success.metadata.omdbRated, fixture.Rated);
assert.equal(Object.hasOwn(success.metadata,"rating"), false, "OMDb ratings must not overwrite the VibeCritic score");
assert.equal(success.source.kind, "catalog-metadata");

// Verify OMDb fields survive assembly into the article data without replacing its primary score.
const longBody = [
  "يعرض هذا المقال تقييم الجمهور من TMDB استناداً إلى 1200 صوت موثق.",
  "## ما الذي نعرفه عن العمل؟",
  "## ما الذي تقوله المؤشرات الجماهيرية؟",
  "## هل تستحق هذه البيانات ثقتك؟",
  Array.from({length:700}, () => "معلومة موثقة تساعد القارئ على فهم العمل ومقارنته بالمصادر المنشورة").join(" ")
].join("\n\n");
const evidence = {
  title:"Fixture Film", type:"movie", sourceId:"movie:1", sourceName:"TMDB",
  sourceUrl:"https://www.themoviedb.org/movie/1", rating:8.2, ratingScale:10, votes:1200,
  collectedAt:"2026-12-02T00:00:00.000Z", releaseDate:"2020-01-01",
  poster:"", backdrop:"", genres:[], platforms:[], cast:[], crew:[],
  sources:[success.source,{kind:"audience-rating",name:"TMDB",url:"https://www.themoviedb.org/movie/1"}], youtubeVideoId:"abcdefghijk", youtubeVideoTitle:"Official trailer",
  reviewReadiness:"audience", externalRatings:success.metadata.externalRatings,
  omdbAwards:success.metadata.omdbAwards, omdbBoxOffice:success.metadata.omdbBoxOffice,
  omdbRated:success.metadata.omdbRated
};
const assembled = assemble({
  headline:"تحليل العمل",
  summary:"هذا ملخص تحليلي طويل يوضح للقارئ طبيعة العمل وسياقه والمعلومات المتاحة عنه مع الفصل بين البيانات الموثقة والاستنتاجات التحريرية وعدم الادعاء بتجربة شخصية مباشرة.",
  verdict:"يعرض هذا المقال متوسط تقييم الجمهور من المصدر المحدد، ويساعد القارئ على فهم المؤشرات المتاحة وحدودها قبل اتخاذ قرار المشاهدة، دون تقديمها باعتبارها حكماً نقدياً مستقلاً من VibeCritic.",
  body:longBody,
  pros:["معلومة مؤكدة","مصدر موثق","بيانات إنتاجية"],
  cons:["حدود البيانات","غياب تجربة مباشرة"]
}, evidence).article;
assert.deepEqual(assembled.externalRatings, success.metadata.externalRatings);
assert.equal(assembled.externalAwards, fixture.Awards);
assert.equal(assembled.externalBoxOffice, fixture.BoxOffice);
assert.equal(assembled.externalContentRating, fixture.Rated);
assert.equal(assembled.externalRatingsSource, "OMDb");
assert.equal(assembled.sourceRating, 8.2, "Primary TMDB audience score must remain unchanged");
assert.equal(assembled.score, undefined, "External ratings must not create a VibeCritic editorial score");

const apiRejected = await fetchOmdbSupplement("tt1234567", "test-key", async()=>({
  ok:true, json:async()=>({Response:"False",Error:"Invalid API key!"})
}));
assert.equal(apiRejected, null, "OMDb API-level errors must be ignored");

const networkFailure = await fetchOmdbSupplement("tt1234567", "test-key", async()=> {
  throw new Error("simulated network failure");
});
assert.equal(networkFailure, null, "OMDb network failures must not escape the helper");

const httpFailure = await fetchOmdbSupplement("tt1234567", "test-key", async()=>({ok:false,status:503}));
assert.equal(httpFailure, null, "OMDb HTTP failures must be ignored");

console.log("OMDb integration tests passed (mocked; no API key or network request used).");
