import assert from "node:assert/strict";
import { createState, enqueue, transition, chooseJob, deferEvidenceCandidate, requeueHistoricalEvidenceJobs, deferBuildFailure, validateEvidence, validateArticle, isDuplicate, redirectedToDifferentPath } from "./core.mjs";
import { withRunLock } from "./lock.mjs";
import { publishArticle, articleFilePath, renderMarkdown } from "./publisher.mjs";
import { loadState, saveState } from "./store.mjs";
import { normalizeFinalRating, normalizeBodyFinalRating, assemble, buildPrompt, buildQualityRetryPrompt, writeArticle, requireEditorialApproval } from "./writer.mjs";
import { publishedIdentityKeys, hasPublishedIdentity, readFrontmatterField, isEligibleReleaseDate, selectEligibleCandidate, isTrustedReviewUrl, hasIndependentReviewEvidence, determineReviewReadiness, extractAmpHtmlUrl, articleStructuredText, selectArticleExtract, buildReviewSearchFeeds, compactEvidenceForPrompt, matchesReviewIdentity } from "./sources.mjs";
import { DAILY_ARTICLE_LIMIT } from "./policy.mjs";
import { validateEditorialCopy } from "./editorial-quality.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

assert.deepEqual(requireEditorialApproval({skipped:false,review:{approved:true,score:8,factualRisk:"low",repetition:"low",exaggeration:"low"}}),{approved:true,score:8,factualRisk:"low",repetition:"low",exaggeration:"low"});
assert.throws(()=>requireEditorialApproval({skipped:true,reason:"Gemini editorial review timed out"}),/Editorial AI review unavailable; publishing deferred/);
assert.throws(()=>requireEditorialApproval({skipped:false,review:{approved:false,score:8,factualRisk:"low",repetition:"low",exaggeration:"low"}}),/did not return an explicit approval/);
assert.throws(()=>requireEditorialApproval({skipped:false,review:{approved:true,score:6.9,factualRisk:"low",repetition:"low",exaggeration:"low"}}),/did not return an explicit approval/);
assert.throws(()=>requireEditorialApproval({skipped:false,review:{approved:true,score:8,factualRisk:"high",repetition:"low",exaggeration:"low"}}),/did not return an explicit approval/);
assert.throws(()=>requireEditorialApproval({skipped:false,review:{approved:true,score:10.1,factualRisk:"low",repetition:"low",exaggeration:"low"}}),/did not return an explicit approval/);
assert.throws(()=>requireEditorialApproval({skipped:false,review:{approved:true,score:8,repetition:"low",exaggeration:"low"}}),/did not return an explicit approval/);
assert.throws(()=>requireEditorialApproval({skipped:false,review:{approved:true,score:8,factualRisk:"medium",repetition:"unknown",exaggeration:"low"}}),/did not return an explicit approval/);


const qualifiedLongCopy = {
  headline:"مراجعة اختبارية",
  summary:"هذا ملخص عربي واضح يقدم للقارئ معلومات مفيدة عن العمل ويشرح طبيعة التجربة ومجالات الاهتمام دون مبالغة.",
  verdict:"يناسب هذا العمل محبي هذا النوع ممن يبحثون عن تجربة تستحق وقتهم، مع مراعاة اختلاف التفضيلات الفردية.",
  body:[
    "## الفكرة والسياق",
    "يعرض هذا القسم معلومات موثقة عن الفكرة والسياق، ويشرح للقارئ العناصر الأساسية التي تساعده على فهم العمل وموقعه ضمن نوعه الفني. لا يمكن الجزم بكل تفاصيل التجربة من المعلومات المتاحة وحدها، لذلك يظل التحليل مرتبطاً بما تثبته المصادر المنشورة.",
    "## البناء والتقديم",
    "يتناول هذا القسم طريقة تقديم العمل والعناصر التي تميزه، مع الفصل بين الوقائع المنشورة والاستنتاجات التحريرية. لا تسمح المعلومات المتاحة بحسم جميع الجوانب التقنية، لكن يمكن توضيح ما أعلنته الجهات المنتجة وما ناقشته المصادر المستقلة.",
    "## الجمهور المناسب",
    "تساعد المقارنة بين المعلومات المنشورة وآراء المصادر على تحديد الجمهور الذي قد يجد قيمة في العمل. لا توجد أدلة كافية لتعميم حكم واحد على جميع المشاهدين، ولذلك ينبغي ربط التوصية بالاهتمامات والتوقعات الفردية."
    ,...Array.from({length:45},(_,index)=>"يقدم هذا المقطع قراءة إضافية لسياق العمل ومكوناته وتفاصيله المنشورة، ويربط المعلومات المتاحة باهتمامات الجمهور وتوقعاته دون إضافة وقائع غير موثقة رقم "+index)] .join("\\n\\n")
};
assert.equal(validateEditorialCopy(qualifiedLongCopy).uncertaintyCount,3,
  "three well-spaced caveats in a long review must not trigger an expensive full rewrite");
const denseQualifiedCopy = {...qualifiedLongCopy,body:"## قسم أول\\n"+"لا يمكن حسم ذلك. لا تثبت البيانات ذلك. لا تسمح المعلومات بذلك. لا توجد تفاصيل كافية. ".repeat(12)};
assert.throws(()=>validateEditorialCopy(denseQualifiedCopy),/Uncertainty language density too high/);

const deferredState=createState();
const deferredJob=enqueue(deferredState,{type:"movie",id:"evidence-retry-test",name:"Evidence Retry Test"},Date.UTC(2026,11,17)).job;
transition(deferredJob,"researching",{},Date.UTC(2026,11,17));
const evidenceRetryAt=deferEvidenceCandidate(deferredJob,"insufficient reviews at this time",{now:Date.UTC(2026,11,17),retryDelayMs:72*60*60*1000});
assert.equal(deferredJob.status,"waiting");
assert.equal(deferredJob.resumeStatus,"queued");
assert.equal(deferredJob.attempts,1);
assert.equal(Date.parse(evidenceRetryAt),Date.UTC(2026,11,20));
assert.equal(chooseJob(deferredState,Date.UTC(2026,11,19,23,59)),null);
assert.equal(chooseJob(deferredState,Date.UTC(2026,11,20)).key,deferredJob.key);
const backoffState=createState();
const backoffJob=enqueue(backoffState,{type:"series",id:"evidence-backoff-test",name:"Evidence Backoff Test"},Date.UTC(2026,11,17)).job;
transition(backoffJob,"researching",{},Date.UTC(2026,11,17));
assert.equal(Date.parse(deferEvidenceCandidate(backoffJob,"not enough evidence",{now:Date.UTC(2026,11,17)})),Date.UTC(2026,11,20));
assert.equal(Date.parse(deferEvidenceCandidate(backoffJob,"still not enough evidence",{now:Date.UTC(2026,11,20)})),Date.UTC(2026,11,26));
const historicalState=createState();
const oldWiki=enqueue(historicalState,{type:"movie",id:"old-wiki",name:"Old Wiki"},Date.UTC(2026,10,1)).job;
transition(oldWiki,"researching",{},Date.UTC(2026,10,1));
transition(oldWiki,"rejected",{lastError:"No exact independent encyclopedia match for Old Wiki"},Date.UTC(2026,10,1));
const oldLimited=enqueue(historicalState,{type:"movie",id:"old-limited",name:"Old Limited"},Date.UTC(2026,10,2)).job;
transition(oldLimited,"researching",{},Date.UTC(2026,10,2));
transition(oldLimited,"rejected",{lastError:"Publishing blocked: evidence supports neither a scored review nor an explicit pre-release preview"},Date.UTC(2026,10,2));
const oldTrailer=enqueue(historicalState,{type:"series",id:"old-trailer",name:"Old Trailer"},Date.UTC(2026,10,3)).job;
transition(oldTrailer,"researching",{},Date.UTC(2026,10,3));
transition(oldTrailer,"rejected",{lastError:"No verified official YouTube trailer found for Old Trailer"},Date.UTC(2026,10,3));
const oldQuality=enqueue(historicalState,{type:"game",id:"old-quality",name:"Old Quality"},Date.UTC(2026,10,3)).job;
transition(oldQuality,"researching",{},Date.UTC(2026,10,3));
transition(oldQuality,"writing",{},Date.UTC(2026,10,3));
transition(oldQuality,"rejected",{lastError:"Editorial copy validation failed: weak analysis"},Date.UTC(2026,10,3));
const migrationNow=Date.UTC(2026,11,17,14,0);
const migration=requeueHistoricalEvidenceJobs(historicalState,{now:migrationNow,intervalMs:3*60*60*1000,maxJobs:2});
assert.equal(migration.count,2);
assert.equal(migration.eligibleCount,3);
assert.equal(oldWiki.status,"waiting");
assert.equal(oldLimited.status,"waiting");
assert.equal(oldTrailer.status,"rejected","migration must reopen only the bounded first batch");
assert.equal(oldQuality.status,"rejected","editorial failures must never be reopened by the evidence migration");
assert.equal(Date.parse(oldWiki.nextAttemptAt),migrationNow);
assert.equal(Date.parse(oldLimited.nextAttemptAt),migrationNow+3*60*60*1000);
assert.equal(oldWiki.resumeStatus,"queued");
assert.equal(requeueHistoricalEvidenceJobs(historicalState,{now:migrationNow}).count,0,"migration must be idempotent");
const followupMigration=requeueHistoricalEvidenceJobs(historicalState,{
  now:migrationNow+1,intervalMs:6*60*60*1000,maxJobs:1,migrationKey:"v3-evidence-refresh-followup-test"
});
assert.equal(followupMigration.count,1,"a separately keyed follow-up migration can reopen another bounded evidence batch");
assert.equal(oldTrailer.status,"waiting");
assert.equal(Date.parse(oldTrailer.nextAttemptAt),migrationNow+1);

const buildRecoveryState=createState();
const buildRecoveryJob=enqueue(buildRecoveryState,{type:"movie",id:"build-recovery-test",name:"Build Recovery Test"},migrationNow).job;
transition(buildRecoveryJob,"researching",{},migrationNow);
transition(buildRecoveryJob,"writing",{},migrationNow+1);
transition(buildRecoveryJob,"reviewing",{},migrationNow+2);
transition(buildRecoveryJob,"ready",{},migrationNow+3);
transition(buildRecoveryJob,"publishing",{},migrationNow+4);
transition(buildRecoveryJob,"verifying",{article:{title:"Saved draft"},articlePath:"src/content/reviews/build-recovery-test.md"},migrationNow+5);
const firstBuildFailure=deferBuildFailure(buildRecoveryJob,{now:migrationNow+6,retryDelayMs:6*60*60*1000,maxAttempts:3});
assert.equal(firstBuildFailure.status,"waiting");
assert.equal(buildRecoveryJob.resumeStatus,"ready");
assert.equal(buildRecoveryJob.buildFailures,1);
assert.equal(buildRecoveryJob.article.title,"Saved draft","build recovery must preserve the validated draft for a retry");
assert.equal(chooseJob(buildRecoveryState,migrationNow+6+5*60*60*1000),null);
assert.equal(chooseJob(buildRecoveryState,migrationNow+6+6*60*60*1000).key,buildRecoveryJob.key);
transition(buildRecoveryJob,"ready",{},migrationNow+6+6*60*60*1000);
transition(buildRecoveryJob,"publishing",{},migrationNow+7+6*60*60*1000);
transition(buildRecoveryJob,"verifying",{},migrationNow+8+6*60*60*1000);
const secondBuildFailure=deferBuildFailure(buildRecoveryJob,{now:migrationNow+9+6*60*60*1000,retryDelayMs:6*60*60*1000,maxAttempts:3});
assert.equal(secondBuildFailure.status,"waiting");
transition(buildRecoveryJob,"ready",{},Date.parse(secondBuildFailure.nextAttemptAt));
transition(buildRecoveryJob,"publishing",{},Date.parse(secondBuildFailure.nextAttemptAt)+1);
transition(buildRecoveryJob,"verifying",{},Date.parse(secondBuildFailure.nextAttemptAt)+2);
const finalBuildFailure=deferBuildFailure(buildRecoveryJob,{now:Date.parse(secondBuildFailure.nextAttemptAt)+3,maxAttempts:3});
assert.equal(finalBuildFailure.status,"rejected");
assert.equal(buildRecoveryJob.status,"rejected");
assert.equal(buildRecoveryJob.article,null,"a repeatedly unbuildable draft must not remain in the active queue");

const expandedRetry = buildQualityRetryPrompt("base evidence prompt", {body:"first draft"}, new Error("Article is too short: 902 words"), 1000, "list repair", "generic retry");
assert.ok(expandedRetry.includes('"body":"first draft"'));
assert.ok(expandedRetry.includes("902 كلمة"));
assert.ok(expandedRetry.includes("لا تكرر الفقرات"));
const genericRetry = buildQualityRetryPrompt("base", {body:"draft"}, new Error("Quality lint failed"), 1000, "lists", "rewrite");
assert.ok(genericRetry.includes("rewrite"));
const qualityOnlyRetry = buildQualityRetryPrompt("base", {body:"draft"}, new Error("Quality lint failed"), 0, "repair", "improve");
assert.match(qualityOnlyRetry,/لا يوجد حد أدنى للكلمات/);
assert.doesNotMatch(qualityOnlyRetry,/الحد الأدنى الإلزامي للمتن هو 0/);
const state = createState();
const a = enqueue(state, { type: "game", id: "42", name: "Test Game" }, 1000);
assert.equal(a.created, true);
assert.equal(enqueue(state, { type: "game", id: "42", name: "Test Game" }, 2000).created, false);

assert.equal(chooseJob(state, 3000).key, "game:42");

// Fair queue: an older job that was just retried must not starve a less-recently-touched job.
const fairState = createState();
const oldButRecentlyRetried = enqueue(fairState, { type:"movie", id:"101", name:"Old retry" }, 1000).job;
const newerButStale = enqueue(fairState, { type:"movie", id:"102", name:"Stale job" }, 2000).job;
transition(oldButRecentlyRetried, "researching", {}, 8000);
transition(oldButRecentlyRetried, "waiting", { resumeStatus:"queued", nextAttemptAt:new Date(0).toISOString() }, 9000);
transition(newerButStale, "researching", {}, 2500);
transition(newerButStale, "waiting", { resumeStatus:"queued", nextAttemptAt:new Date(0).toISOString() }, 3000);
assert.equal(chooseJob(fairState, 10000).key, "movie:102");
transition(newerButStale, "queued", {}, 11000);
transition(newerButStale, "researching", {}, 12000);
transition(newerButStale, "waiting", { resumeStatus:"queued", nextAttemptAt:new Date(0).toISOString() }, 13000);
assert.equal(chooseJob(fairState, 14000).key, "movie:101");
transition(a.job, "researching", {}, 4000);
assert.throws(() => transition(a.job, "published"), /Illegal transition/);
transition(a.job, "writing", { stage: 1 }, 5000);
transition(a.job, "reviewing", {}, 6000);
transition(a.job, "ready", {}, 7000);
transition(a.job, "publishing", {}, 8000);
transition(a.job, "verifying", {}, 9000);
transition(a.job, "published", {}, 10000);
assert.equal(chooseJob(state, 11000), null);
assert.throws(() => validateEvidence({ title:"x", type:"game", overview:"short", sources:[] }), /two independent/);
const evidence = { title:"x", type:"game", overview:"A".repeat(100), sources:[{url:"https://one.example/a"},{url:"https://two.example/b"}] };
assert.equal(validateEvidence(evidence), true);
const evidenceWithoutEncyclopedia = {...evidence, researchSummary:{encyclopediaSource:null,encyclopediaUnavailableReason:"No exact English encyclopedia entry"}};
assert.equal(validateEvidence(evidenceWithoutEncyclopedia), true, "a missing optional encyclopedia entry must not invalidate otherwise sufficient independent evidence");
assert.equal(compactEvidenceForPrompt(evidenceWithoutEncyclopedia).researchSummary.encyclopediaUnavailableReason, "No exact English encyclopedia entry");
assert.equal(isTrustedReviewUrl("https://www.ign.com/articles/example-review"),true);
assert.equal(isTrustedReviewUrl("https://unknown-review-blog.example/review"),false);
assert.equal(matchesReviewIdentity({title:"The Walking Dead: Omega Review",description:"TV episode review"}, "Omega", "movie", "2026-03-01"),false);
assert.equal(matchesReviewIdentity({title:"Omega Review (2026)",description:"A film review of Omega"}, "Omega", "movie", "2026-03-01"),true);
assert.equal(matchesReviewIdentity({title:"Omega Review (2025)",description:"A film review of Omega"}, "Omega", "movie", "2026-03-01"),false);
assert.equal(matchesReviewIdentity({title:"Omega video game review",description:"Gameplay review"}, "Omega", "movie", "2026-03-01"),false);
// Ambiguous short titles must be tied to the release year, not merely title overlap.
assert.equal(matchesReviewIdentity({title:"Snow White review — a new Disney film",description:"A film review",publishedAt:"2012-03-01"}, "Snow White", "movie", "2025-03-01"),false);
assert.equal(matchesReviewIdentity({title:"Snow White review — a new Disney film",description:"A film review",publishedAt:"2025-03-01"}, "Snow White", "movie", "2025-03-01"),true);
assert.equal(matchesReviewIdentity({title:"Snow White (2025) review",description:"A film review"}, "Snow White", "movie", "2025-03-01"),true);
assert.equal(matchesReviewIdentity({title:"Super Monkey Ball Banana Rumble Review",description:"A review of Banana Rumble released in 2024",publishedAt:"2024-06-25"}, "Banana", "game", "2024-06-25"),false,"a one-word catalog title must not match a different work that merely contains the word");
assert.equal(matchesReviewIdentity({title:"Banana Review (2024)",description:"A review of the game Banana",publishedAt:"2024-06-25"}, "Banana", "game", "2024-06-25"),true,"a standalone one-word work title remains eligible");
assert.equal(matchesReviewIdentity({title:"The Example Film Review",description:"A detailed review"}, "Example Film", "movie", "2025-01-01"),false);
assert.equal(matchesReviewIdentity({title:"The Example Film Review",description:"A detailed review",publishedAt:"2025-01-02"}, "Example Film", "movie", "2025-01-01"),true);
assert.equal(matchesReviewIdentity({title:"El ejemplo — crítica y reseña",description:"Análisis de la película",publishedAt:"2025-01-02"}, "El ejemplo", "movie", "2025-01-01"),true);
assert.equal(matchesReviewIdentity({title:"Beispiel Film — Kritik Rezension",description:"Eine ausführliche Filmbesprechung",publishedAt:"2025-01-02"}, "Beispiel Film", "movie", "2025-01-01"),true);
assert.equal(matchesReviewIdentity({title:"Le film exemple — critique",description:"Une critique détaillée",publishedAt:"2025-01-02"}, "Le film exemple", "movie", "2025-01-01"),true);
assert.equal(matchesReviewIdentity({title:"فيلم النور — مراجعة نقدية",description:"تحليل سينمائي",publishedAt:"2025-01-02"}, "فيلم النور", "movie", "2025-01-01"),true);
assert.equal(matchesReviewIdentity({title:"फिल्म उदाहरण समीक्षा",description:"विश्लेषण",publishedAt:"2025-01-02"}, "फिल्म उदाहरण", "movie", "2025-01-01"),true);

const editorialEvidence = [
  {kind:"independent-review",url:"https://www.ign.com/articles/a-review",extract:"A".repeat(600)},
  {kind:"independent-review",url:"https://www.gamespot.com/reviews/a-review",extract:"B".repeat(600)}
];
assert.equal(hasIndependentReviewEvidence(editorialEvidence),true);
assert.equal(determineReviewReadiness({preview:true,releaseDate:"2027-01-01",today:"2026-12-17"}).reviewReadiness,"preview");
assert.equal(determineReviewReadiness({releaseDate:"2026-01-01",today:"2026-12-17",editorialReviews:editorialEvidence}).reviewReadiness,"review");
assert.equal(determineReviewReadiness({votes:100,rating:7.2}).reviewReadiness,"audience");
assert.equal(determineReviewReadiness({votes:99,rating:7.2}).reviewReadiness,"limited");
assert.equal(determineReviewReadiness({preview:true,releaseDate:"2026-01-01",today:"2026-12-17"}).reviewReadiness,"limited");
const reviewPageUrl="https://www.example.com/reviews/sample-review";
assert.equal(extractAmpHtmlUrl('<link rel="amphtml" href="/amp/sample-review">',reviewPageUrl),"https://www.example.com/amp/sample-review");
assert.equal(extractAmpHtmlUrl('<link rel="amphtml" href="https://attacker.example/amp">',reviewPageUrl),null,"AMP fallback must remain on the publisher host");
assert.equal(extractAmpHtmlUrl('<link rel="canonical" href="/amp/sample-review">',reviewPageUrl),null);
const shortReviewHtml="<article><p>Short teaser only.</p></article>";
const longReviewText=("The review examines combat design, pacing, level structure, and the consequences of the game's central choices. ").repeat(9);
const ampReviewHtml="<article><p>"+longReviewText+"</p></article>";
const ampSelection=selectArticleExtract(shortReviewHtml,ampReviewHtml);
assert.equal(ampSelection.usedAmp,true);
assert.ok(ampSelection.extract.length>=500,"same-publisher AMP content should recover full review text");
assert.equal(selectArticleExtract(ampReviewHtml,"").usedAmp,false);
assert.ok(articleStructuredText(ampReviewHtml).length>=500);
assert.equal(hasIndependentReviewEvidence([editorialEvidence[0],{...editorialEvidence[1],url:"https://ign.com/another-review"}]),false);
assert.equal(hasIndependentReviewEvidence([{...editorialEvidence[0],extract:"too short"}]),false);
const oversizedEvidence = {
  ...evidence,
  overview:"O".repeat(12000),
  researchSummary:{feedsSearched:20,feedItems:50,candidatesFound:20,articlesFetched:8,independentReviewCount:8,distinctReviewPublishers:["ign.com","gamespot.com","eurogamer.net","pcgamer.com","polygon.com","extra.com"],fetchDiagnostics:{raw:"x".repeat(5000)}},
  sources:[
    {kind:"catalog-metadata",name:"Catalog",url:"https://example.com/catalog",extract:"C".repeat(10000)},
    {kind:"encyclopedia",name:"Wikipedia",url:"https://en.wikipedia.org/wiki/Test",extract:"W".repeat(10000)},
    {kind:"encyclopedia-reception",name:"Wikipedia reception",url:"https://en.wikipedia.org/wiki/Test#Reception",extract:"R".repeat(10000)},
    ...Array.from({length:8},(_,index)=>({kind:"independent-review",name:"Review "+index,url:"https://review"+index+".example/review",extract:"I".repeat(10000)}))
  ]
};
const compactedEvidence = compactEvidenceForPrompt(oversizedEvidence);
assert.ok(JSON.stringify(compactedEvidence).length < 14000);
assert.equal(compactedEvidence.sources.filter(source=>source.kind==="independent-review").length,3);
const datedReview = compactEvidenceForPrompt({...evidence,sources:[{kind:"independent-review",name:"Review",title:"Snow White review",publishedAt:"2012-03-01",url:"https://www.ign.com/review",extract:"A".repeat(600)}]});
assert.equal(datedReview.sources[0].title,"Snow White review");
assert.equal(datedReview.sources[0].publishedAt,"2012-03-01");
assert.ok(compactedEvidence.sources.filter(source=>source.kind==="independent-review").every(source=>source.extract.length===1100));
assert.equal(compactedEvidence.overview.length,800);
assert.equal(compactedEvidence.researchSummary.fetchDiagnostics,undefined);
assert.equal(compactedEvidence.sources.length,6);
const videoLeadEvidence = compactEvidenceForPrompt({
  ...evidence,
  researchSummary:{videoReviewLeads:1},
  sources:[{kind:"video-review-lead",name:"YouTube — Critic Channel",title:"Example Game Review",url:"https://www.youtube.com/watch?v=abcdefghijk",extract:"Metadata only, not a transcript.",transcriptStatus:"not-accessed"}]
});
assert.equal(videoLeadEvidence.sources[0].kind,"video-review-lead");
assert.equal(videoLeadEvidence.sources[0].transcriptStatus,"not-accessed");
assert.equal(videoLeadEvidence.researchSummary.videoReviewLeads,1);
assert.equal(compactedEvidence.fetchDiagnostics,undefined);

const gameFeeds = buildReviewSearchFeeds("Example Game","game");
const movieFeeds = buildReviewSearchFeeds("Example Film","movie");
const seriesFeeds = buildReviewSearchFeeds("Example Series","series");
assert.equal(gameFeeds.length,31);
assert.equal(movieFeeds.length,43);
assert.equal(seriesFeeds.length,43);
assert.equal(new Set(gameFeeds.map(feed=>feed.provider)).size,28);
assert.ok(gameFeeds.slice(0,5).filter(feed=>feed.provider==="Google News").length===3);
assert.ok(gameFeeds.slice(0,5).filter(feed=>feed.provider==="Bing News").length===2);
assert.ok([...gameFeeds,...movieFeeds,...seriesFeeds].every(feed=>feed.url.startsWith("https://")));
assert.ok([...gameFeeds,...movieFeeds,...seriesFeeds].some(feed=>feed.provider==="Google News — es-ES"));
assert.ok([...gameFeeds,...movieFeeds,...seriesFeeds].some(feed=>feed.provider==="Google News — fr-FR"));
assert.ok([...gameFeeds,...movieFeeds,...seriesFeeds].some(feed=>feed.provider==="Google News — de-DE"));
assert.ok([...gameFeeds,...movieFeeds,...seriesFeeds].some(feed=>feed.provider==="Google News — ar"));
assert.ok([...gameFeeds,...movieFeeds,...seriesFeeds].some(feed=>feed.provider==="Google News — hi"));
assert.equal(hasIndependentReviewEvidence([
  ...editorialEvidence,
  {kind:"video-review-lead",url:"https://www.youtube.com/watch?v=abc",extract:"C".repeat(1200)}
]),true,"YouTube metadata leads must not be counted as verified transcript-based critical reviews");
assert.ok(gameFeeds.slice(0,5).some(feed=>feed.query.includes("video game critic review")));
assert.ok(movieFeeds.slice(0,5).every(feed=>feed.query.includes("film")));
assert.ok(seriesFeeds.slice(0,5).every(feed=>feed.query.includes("TV series")));

assert.throws(() => validateEvidence({...evidence,reviewReadiness:"review",overview:"A".repeat(100),sources:[{url:"https://rawg.io"},{url:"https://wikipedia.org"},{...editorialEvidence[0]}]}),/at least two independent critical publishers/);
assert.equal(validateEvidence({...evidence,reviewReadiness:"review",overview:"A".repeat(100),sources:[{url:"https://rawg.io"},{url:"https://wikipedia.org"},{...editorialEvidence[0]},{...editorialEvidence[1]}]}),true);
assert.equal(isDuplicate({type:"game",id:"42",name:"Test Game"}, new Set(["game:42"])), true);
assert.equal(redirectedToDifferentPath({redirected:true,url:"https://vibecritic.pages.dev/reviews/old/"}, "https://vibecritic.pages.dev/reviews/new/"), true);
assert.equal(redirectedToDifferentPath({redirected:true,url:"https://vibecritic.pages.dev/reviews/new/"}, "https://vibecritic.pages.dev/reviews/new/"), false);
assert.equal(redirectedToDifferentPath({redirected:false,url:"https://vibecritic.pages.dev/reviews/old/"}, "https://vibecritic.pages.dev/reviews/new/"), false);
assert.equal(isEligibleReleaseDate("2023-12-31","2026-11-22"),false);
assert.equal(isEligibleReleaseDate("2024-01-01","2026-11-22"),true);
assert.equal(isEligibleReleaseDate("2026-11-22","2026-11-22"),true);
assert.equal(isEligibleReleaseDate("2026-11-23","2026-11-22",false),false);
assert.equal(isEligibleReleaseDate("2026-11-23","2026-11-22",true),true);
assert.equal(isEligibleReleaseDate("2013-09-17","2026-11-22"),false);
assert.equal(isEligibleReleaseDate("","2026-11-22"),false);
assert.equal(isEligibleReleaseDate("unknown","2026-11-22"),false);
assert.equal(isEligibleReleaseDate("2024-02-30","2026-11-22"),false);
assert.equal(DAILY_ARTICLE_LIMIT,13);
// Candidate discovery moves past rejected/used candidates without relaxing release-date rules.
const discoveryCandidates = [
  {type:"movie",id:"791523",name:"Rejected title",date:"2026-10-19",popularity:100},
  {type:"movie",id:"2024",name:"Already published",date:"2026-05-01",popularity:90},
  {type:"movie",id:"2025",name:"Too old",date:"2023-12-31",popularity:80},
  {type:"movie",id:"3030",name:"Alternative title",date:"2026-09-10",popularity:70},
  {type:"series",id:"4040",name:"Series alternative",date:"2026-08-10",popularity:60}
];
const fallbackCandidate = selectEligibleCandidate(discoveryCandidates,{
  used:new Set(["movie:2024"]),
  jobs:{"movie:791523":{status:"rejected"}},
  counts:{movie:0,series:1,game:0},
  today:"2026-11-22"
});
assert.equal(fallbackCandidate.id,"3030");
// Candidates repeated across trending, popular and paginated discovery results are deduplicated,
// while the strongest catalog popularity signal is retained.
const paginatedCandidate = selectEligibleCandidate([
  {type:"movie",id:"5050",name:"Paged Release",date:"2025-06-01",popularity:12,source:"TMDB"},
  {type:"movie",id:"5050",name:"Paged Release",date:"2025-06-01",popularity:42,source:"TMDB"},
  {type:"series",id:"6060",name:"Series Page Two",date:"2024-09-01",popularity:30,source:"TMDB"}
],{today:"2026-11-24"});
assert.equal(paginatedCandidate.id,"5050");
assert.equal(paginatedCandidate.popularity,42);

// Fresh-release policy: 2026 takes priority over 2025 and 2024,
// while category balancing remains active inside the same release-year tier.
const freshPriority = selectEligibleCandidate([
  {type:"movie",id:"7001",name:"2026 lower popularity",date:"2026-02-01",popularity:2},
  {type:"game",id:"7002",name:"2025 higher popularity",date:"2025-11-01",popularity:999},
  {type:"series",id:"7003",name:"2024 higher popularity",date:"2024-12-01",popularity:9999}
],{today:"2026-11-24"});
assert.equal(freshPriority.id,"7001");
const balancedFresh = selectEligibleCandidate([
  {type:"movie",id:"7101",name:"Movie 2026",date:"2026-10-01",popularity:100},
  {type:"game",id:"7102",name:"Game 2026",date:"2026-09-01",popularity:10},
  {type:"series",id:"7103",name:"Series 2025",date:"2025-12-01",popularity:1000}
],{counts:{movie:4,game:0,series:0},today:"2026-11-24"});
assert.equal(balancedFresh.id,"7101");
const previewDoesNotDisplaceRelease = selectEligibleCandidate([
  {type:"movie",id:"7201",name:"Upcoming preview",date:"2027-01-15",preview:true,popularity:1000},
  {type:"movie",id:"7202",name:"Released 2026",date:"2026-11-01",popularity:1}
],{today:"2026-11-24"});
assert.equal(previewDoesNotDisplaceRelease.id,"7202");
assert.equal(selectEligibleCandidate(discoveryCandidates,{
  used:new Set(["movie:2024","movie:3030","series:4040"]),
  jobs:{"movie:791523":{status:"rejected"}},
  counts:{movie:0,series:0,game:0},
  today:"2026-11-22"
}),null);

// Regression: double-quoted YAML titles may contain apostrophes; preserve the entire title
// so the pre-generation duplicate guard catches Marvel's Wolverine before spending AI requests.
const wolverineFrontmatter = `type: game
originalTitle: "Marvel's Wolverine"
releaseDate: "2026-09-15"`;
const wolverineTitle = readFrontmatterField(wolverineFrontmatter,"originalTitle");
assert.equal(wolverineTitle,"Marvel's Wolverine");
const wolverineKeys = publishedIdentityKeys("game","",wolverineTitle,readFrontmatterField(wolverineFrontmatter,"releaseDate"));
assert.ok(wolverineKeys.includes("title:marvelswolverine"));
assert.equal(hasPublishedIdentity({type:"game",id:"662318",name:"Marvel's Wolverine",date:"2026-09-15"},new Set(wolverineKeys)),true);
// Catalog discovery may return the same identity under title/releaseDate rather than name/date.
assert.equal(hasPublishedIdentity({type:"game",id:"662318",title:"Marvel's Wolverine",releaseDate:"2026-09-15"},new Set(wolverineKeys)),true);
assert.equal(hasPublishedIdentity({type:"game",id:"different-catalog-id",title:"Marvel’s Wolverine",releaseDate:"2027-01-01"},new Set(wolverineKeys)),true);

assert.ok(publishedIdentityKeys("series","279246","الإمبراطورة المتزوجة مجدداً").includes("series:279246"));
assert.ok(publishedIdentityKeys("series","series:279246","The Remarried Empress").includes("series:279246"));
assert.ok(publishedIdentityKeys("game","manual-assisted-game-death-stranding-2-2025-manual-assisted","Death Stranding 2: On the Beach","2025-06-26",["891532"]).includes("game:891532"));
assert.ok(publishedIdentityKeys("game","manual-assisted-game-death-stranding-2-2025-manual-assisted","Death Stranding 2: On the Beach","2025-06-26").includes("work:game:deathstranding2onthebeach:2025-06-26"));
const publishedTitleKeys = new Set(["title:bladerunner2099هلتستطيعالسلسلهإحياءمستقبل"]);
assert.equal(hasPublishedIdentity({type:"series",id:"171802",name:"Blade Runner 2099"},publishedTitleKeys),true);
assert.equal(hasPublishedIdentity({type:"series",id:"171803",name:"Dune"},new Set(["title:duneparttwo"])),false);
assert.equal(hasPublishedIdentity({type:"series",id:"171803",name:"Blade Runner 2099: New Chapter"},new Set(["title:bladerunner2099"])),true);
const body = ["## تحليل السرد والبناء\n\nيعرض IGN وGameSpot قراءتين نقديتين مستقلتين لهذا العمل. "+("يشرح هذا التحليل البناء الفني والسردي، ويوازن بين نقاط القوة والقيود، ويربط كل ملاحظة بأثرها في تجربة الجمهور. ").repeat(45),"## قراءة العناصر الفنية\n\n"+("يتناول هذا القسم الخيارات الفنية ضمن سياقها، ويفصل بين ما تؤكده المراجعات وما لا تسمح الأدلة المتاحة بحسمه. ").repeat(45),"## الإيقاع والحكم النهائي\n\n"+("تقدم هذه القراءة تقييماً متوازناً يوضح عناصر النجاح ومواطن القصور، دون تكرار أو ادعاء تجربة مباشرة. ").repeat(45)].join("\n\n");
const criticalSources = [
  {kind:"independent-review",name:"IGN",url:"https://www.ign.com/articles/a-review",extract:"A".repeat(600)},
  {kind:"independent-review",name:"GameSpot",url:"https://www.gamespot.com/reviews/a-review",extract:"B".repeat(600)}
];
const article = { title:"x", sourceId:"game:42", type:"game", body, verdict:"حكم نقدي", pros:["a","b","c"], cons:["a","b"], scores:{story:7,visuals:7,sound:7,pacing:7}, score:7, sources:[...evidence.sources,...criticalSources], youtubeVideoId:"AbCdEfGhI_1", youtubeVideoTitle:"Official Test Trailer" };
assert.ok(validateArticle(article).words >= 650);

// www and apex URLs from the same publisher must not count as two independent critics.
const duplicatePublisherArticle = {
  ...article,
  body: body + "\n\nIGN Reviews is the second page from the same publisher, not an independent critic.",
  sources: [
    {kind:"independent-review",name:"IGN",url:"https://www.ign.com/articles/a-review",extract:"A".repeat(600)},
    {kind:"independent-review",name:"IGN Reviews",url:"https://ign.com/articles/another-review",extract:"B".repeat(600)}
  ]
};
assert.throws(
  () => validateArticle(duplicatePublisherArticle),
  /Scored review must retain two full-text independent critical sources/
);

// A scored review can pass below 650 words when it is structurally complete;
// editorial depth and evidence review, not a word-count threshold, decide acceptance.
const conciseReviewBody = [
  "## قراءة نقدية للسرد والبناء\n\nيقدم IGN وGameSpot قراءتين مستقلتين تساعدان على فهم اختيارات العمل. " +
    Array.from({length:10},(_,i)=>`يشرح هذا التحليل النقطة النقدية رقم ${i+1} وأثرها في البناء العام دون تكرار.`).join(" "),
  "## العناصر الفنية وأثرها\n\n" +
    Array.from({length:10},(_,i)=>`يربط التحليل الفني رقم ${i+1} بين القرار الإبداعي وأثره الملموس في التجربة.`).join(" "),
  "## لمن يناسب العمل؟\n\n" +
    Array.from({length:10},(_,i)=>`توضح التوصية رقم ${i+1} الجمهور الأنسب وحدود الاختيار وأسبابه بصورة مباشرة.`).join(" ")
].join("\n\n");
const conciseReviewEvidence = {
  ...evidence,
  sourceId:"game:42",
  reviewReadiness:"review",
  sources:[...evidence.sources,...criticalSources],
  youtubeVideoId:"AbCdEfGhI_1",
  youtubeVideoTitle:"Official Test Trailer"
};
const conciseReview = assemble({
  ...article,
  body:conciseReviewBody,
  summary:"تقدم هذه المراجعة قراءة نقدية مستقلة تشرح أبرز اختيارات العمل الفنية والسردية، وتقارن بين آراء مصادر نقدية موثوقة، وتوضح الجمهور الذي قد يجد فيه قيمة فعلية.",
  verdict:"يستحق العمل اهتمام الجمهور الذي يبحث عن تجربة تحمل اختيارات فنية واضحة، لكن القرار يعتمد على مدى تقبل القارئ لهذه الاختيارات. تستند هذه الخلاصة إلى تحليل المصادر النقدية ولا تدعي تجربة شخصية مباشرة."
},conciseReviewEvidence);
assert.ok(conciseReview.quality.words < 650);
assert.equal(conciseReview.article.reviewMode,"review");
assert.match(buildPrompt(conciseReviewEvidence),/اكتب مراجعة مكتملة ومتماسكة/);
const targetedGameFeeds = buildReviewSearchFeeds("Dispatch","game");
assert.ok(targetedGameFeeds.some(feed=>feed.query.includes("site:ign.com")));
assert.ok(targetedGameFeeds.some(feed=>feed.query.includes("site:gamespot.com")));
assert.ok(targetedGameFeeds.some(feed=>feed.query.includes("site:eurogamer.net")));
assert.ok(targetedGameFeeds.some(feed=>feed.query.includes("site:pcgamer.com")));
const targetedFilmFeeds = buildReviewSearchFeeds("Example Film","movie");
assert.ok(targetedFilmFeeds.some(feed=>feed.query.includes("site:variety.com")));
assert.ok(targetedFilmFeeds.some(feed=>feed.query.includes("site:rogerebert.com")));
const targetedSeriesFeeds = buildReviewSearchFeeds("Example Series","series");
assert.ok(targetedSeriesFeeds.some(feed=>feed.query.includes("site:theguardian.com")));
assert.throws(() => validateArticle({...article,body:body.replace("IGN","Unknown")}),/identify at least two independent critical publishers/);

// Limited-evidence candidates must be rejected before any AI writing or publication.
const limitedEvidence = {
  ...evidence,
  title:"Limited Evidence Test",
  type:"game",
  sourceId:"game:42",
  sourceName:"RAWG",
  sourceUrl:"https://one.example/a",
  youtubeVideoId:"AbCdEfGhI_1",
  youtubeVideoTitle:"Official Test Trailer",
  reviewReadiness:"limited",
  reviewReadinessReason:"No independently verifiable hands-on evidence was collected."
};
const limitedDraft = {
  ...article,
  headline:"قراءة معلوماتية محدودة لا تمنح حكماً نهائياً على العمل",
  summary:"هذه قراءة تعريفية تجمع المعلومات المتاحة عن العمل ومصادره الأساسية، وتوضح ما يمكن تأكيده وما لا تسمح الأدلة الحالية بالحكم عليه. لا تمثل تجربة لعب مباشرة ولا مراجعة نقدية مكتملة، لذلك لا تتضمن درجة رقمية أو حكماً نهائياً على جودة التنفيذ.",
  verdict:"تظل هذه الصفحة قراءة معلوماتية محدودة لأن المصادر المتاحة تصف العمل وتقدم معلومات عامة ومواد ترويجية، لكنها لا توفر شواهد كافية على تجربة اللعب أو جودة التنفيذ. لذلك نعرض الحقائق المؤكدة ونوضح الأسئلة التي لا تزال مفتوحة، ولا نحول نقص المعلومات إلى عيوب مختلقة أو درجة رقمية قد تضلل القارئ.",
  reviewMode:undefined
};
assert.throws(() => assemble(limitedDraft,limitedEvidence), /limited-evidence article is not publishable/);
await assert.rejects(() => writeArticle(limitedEvidence), /limited-evidence article is not publishable/);
assert.throws(() => renderMarkdown({ ...limitedDraft, reviewMode:"limited" }), /Refusing to render a limited-evidence article/);
await assert.rejects(() => publishArticle({ ...limitedDraft, reviewMode:"limited" }, path.join(os.tmpdir(),"vibecritic-limited-guard")), /Refusing to publish a limited-evidence article/);
const previewEvidence = { ...limitedEvidence, releaseDate:"2099-01-01", reviewReadiness:"preview" };
const previewDraft = { ...limitedDraft, headline:"معاينة استباقية قبل الإصدار", summary:"هذه معاينة استباقية للعمل قبل صدوره، تستعرض المعلومات الرسمية المتاحة وتفصل الحقائق عن التوقعات، ولا تمثل مراجعة نهائية ولا تمنح درجة رقمية أو حكماً على جودة التجربة.", verdict:"هذه معاينة استباقية قبل الإصدار، وليست مراجعة نهائية. نستعرض المعلومات المؤكدة وما يمكن توقعه بحذر، ونترك الحكم على الجودة والتقييم الرقمي إلى ما بعد صدور العمل وتوفر أدلة نقدية كافية.", reviewMode:undefined };
const previewResult = assemble(previewDraft,previewEvidence);
assert.equal(previewResult.article.reviewMode,"preview");
assert.equal(previewResult.article.score,undefined);
assert.equal(previewResult.article.scores,undefined);
assert.ok(validateArticle(previewResult.article,{minWords:650,minCharacters:3200}).words >= 650);
assert.match(renderMarkdown(previewResult.article),/معاينة استباقية قبل الإصدار/);

const audienceEvidence = { ...limitedEvidence, rating:4.2, ratingScale:5, votes:1200, reviewReadiness:"audience", reviewReadinessReason:"RAWG audience average backed by 1200 votes." };
const audienceDraft = { ...limitedDraft, headline:"تحليل العمل وفق تقييم الجمهور ومؤشرات المنصة", summary:"يعرض هذا التحليل متوسط تقييم جمهور RAWG بوصفه مؤشراً جماهيرياً لا حكماً تحريرياً من VibeCritic. نوضح عدد الأصوات ومصدر البيانات ونحلل المعلومات المتاحة عن العمل دون ادعاء تجربة مباشرة أو اختلاق درجات فرعية.", verdict:"يعتمد هذا المقال على متوسط تقييم المستخدمين في RAWG، حيث بلغ التقييم الأصلي 4.2 من 5 استناداً إلى 1200 صوت. هذا المتوسط يعكس آراء المستخدمين المشاركين في المنصة ولا يمثل تقييماً تحريرياً مستقلاً من VibeCritic أو إجماعاً لجميع اللاعبين. يظل التحليل مقيداً بالمعلومات والمصادر المتاحة، ولا يدعي تجربة لعب مباشرة أو يختلق أحكاماً على عناصر فنية لا تدعمها الأدلة.", reviewMode:undefined };
const audienceResult = assemble(audienceDraft,audienceEvidence);
assert.equal(audienceResult.article.reviewMode,"audience");
assert.equal(audienceResult.article.audienceScore,8.4);
assert.equal(audienceResult.article.score,undefined);
assert.equal(audienceResult.article.scores,undefined);
assert.equal(audienceResult.article.sourceVoteCount,1200);
assert.ok(validateArticle(audienceResult.article,{minWords:650,minCharacters:3200}).words>=650);
assert.throws(() => validateArticle({...audienceResult.article,sourceVoteCount:1300}),/state its rating source and verified vote count/);
const audienceMarkdown=renderMarkdown(audienceResult.article);
assert.match(audienceMarkdown,/reviewMode: audience/);
assert.match(audienceMarkdown,/^audienceScore: 8[.]40$/m);
assert.match(audienceMarkdown,/^sourceRating: 4[.]20$/m);
assert.doesNotMatch(audienceMarkdown,/^score:/m);
assert.doesNotMatch(audienceMarkdown,/^storyScore:/m);
assert.match(audienceMarkdown,/ليست درجة تحريرية صادرة عن VibeCritic/);
assert.throws(() => assemble(audienceDraft,{...audienceEvidence,votes:99}),/Audience rating source or vote threshold is invalid/);
const audiencePrompt = buildPrompt(audienceEvidence);
assert.equal(typeof audiencePrompt,"string");
assert.match(audiencePrompt,/4[.]2/);
assert.match(audiencePrompt,/1200/);
assert.match(audiencePrompt,/ليست درجة تحريرية صادرة عن VibeCritic/);
assert.doesNotMatch(audiencePrompt,/scores كائن يحوي story وvisuals وsound وpacing/);

assert.throws(() => validateArticle({ ...article, scores:{...article.scores,story:11} }), /Invalid score/);
assert.equal(normalizeFinalRating("الحكم النهائي: 6/10",5.3),"الحكم النهائي: 5.3/10");
assert.equal(normalizeFinalRating("التقييم النهائي 8 من 10",7.4),"التقييم النهائي 7.4/10");
assert.equal(normalizeBodyFinalRating("**التقييم النهائي: 6/10**\nالقصة: 8.5/10",5.3),"**التقييم النهائي: 5.3/10**\nالقصة: 8.5/10");
assert.equal(normalizeBodyFinalRating("تقييم IGN: 8.5/10، وتقييم VibeCritic: 78/10 ثم ورد خطأ آخر 81 / 10.",7.3),"تقييم IGN: 8.5/10، وتقييم VibeCritic: 7.3/10 ثم ورد خطأ آخر 7.3/10.");
assert.equal(normalizeBodyFinalRating("نتيجة المصدر 10/10.",7.3),"نتيجة المصدر 10/10.");
assert.equal(normalizeBodyFinalRating("Metacritic: 78/100 و81/100؛ Overall score: 78/100.",7.3),"Metacritic: 78/100 و81/100؛ Overall score: 78/100.");
const interrupted = enqueue(state,{type:"movie",id:"77",name:"Interrupted"}).job;
transition(interrupted,"researching");
transition(interrupted,"queued");
transition(interrupted,"researching");
transition(interrupted,"writing");
transition(interrupted,"reviewing");
transition(interrupted,"ready");
transition(interrupted,"publishing");
transition(interrupted,"verifying");
assert.equal(interrupted.status,"verifying");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vibecritic-v3-"));
const lock = path.join(dir, "run.lock");
const reviewRoot = path.join(dir,"reviews");
const createdPath = await publishArticle(article,reviewRoot);
const conciseReviewRoot = path.join(dir,"concise-reviews");
const conciseReviewPath = await publishArticle(conciseReview.article,conciseReviewRoot);
assert.equal(conciseReviewPath,articleFilePath(conciseReview.article,conciseReviewRoot));
assert.match(renderMarkdown(conciseReview.article),/قراءة نقدية للسرد والبناء/);
assert.equal(createdPath,articleFilePath(article,reviewRoot));
assert.throws(() => renderMarkdown({ ...article, body:body.replace(/\p{Script=Arabic}/gu, "x") }), /Arabic-first requirement failed/);
const renderedPreview = renderMarkdown({ ...article, verdict:"The final rating is 6/10.", body:body+"\n\n**التقييم النهائي: 6/10**" });
assert.ok(renderedPreview.includes('verdict: "The final rating is 7.0/10."'));
assert.ok(renderedPreview.includes("**التقييم النهائي: 7.0/10**"));
assert.match(renderedPreview,/reviewMode: review/);
assert.match(renderedPreview,/score: 7.00/);
assert.match(renderedPreview,/youtubeVideoId: "AbCdEfGhI_1"/);
assert.match(renderedPreview,/مراجعة تحريرية نهائية/);
assert.match(renderedPreview,/^storyScore: 7.00$/m);
assert.match(renderedPreview,/^visualsScore: 7.00$/m);
assert.match(renderedPreview,/^soundScore: 7.00$/m);
assert.match(renderedPreview,/^pacingScore: 7.00$/m);
await assert.rejects(publishArticle(article,reviewRoot), error=>error.code==="EEXIST");
const nested = await withRunLock(async () => withRunLock(async () => "should-not-run", lock), lock);
assert.equal(nested.skipped, true);
await fs.writeFile(lock, JSON.stringify({ pid: 1, startedAt: new Date(Date.now()-31*60*1000).toISOString() }));
const staleTime = new Date(Date.now()-31*60*1000);
await fs.utimes(lock, staleTime, staleTime);
const recovered = await withRunLock(async () => "stale-lock-recovered", lock);
assert.equal(recovered, "stale-lock-recovered");
const stateFile = path.join(dir,"state.json");
await saveState(createState(),stateFile);
assert.equal((await loadState(stateFile)).version,3);

// OpenAI is primary; Gemini remains available for explicitly pinned retries and fallback tests.
// Keep provider-order contract tests independent from persistent quota state.
process.env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED = "false";
process.env.GEMINI_API_KEY = "test-gemini-writer-key";
process.env.PUBLISHER_V3_GEMINI_ENABLED = "true";
delete process.env.PUBLISHER_V3_GEMINI_MODEL;
process.env.OPENAI_API_KEY = "test-openai-key";
process.env.PUBLISHER_V3_OPENAI_ENABLED = "true";
delete process.env.PUBLISHER_V3_OPENAI_MODEL;
const writerProviders = await import("./providers.mjs?openai-primary-writer-test");
assert.deepEqual(writerProviders.availableProviders().map(x=>x.id),["openai","gemini"]);
assert.equal(writerProviders.availableProviders()[0].model,"gpt-6-luna");
assert.equal(writerProviders.availableProviders()[1].model,"gemini-3.8-flash");
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url,"https://api.openai.com/v1/responses");
  assert.equal(options.headers.authorization,"Bearer test-openai-key");
  assert.equal(JSON.parse(options.body).model,"gpt-6-luna");
  return {ok:true,json:async()=>({status:"completed",output:[{type:"message",content:[{type:"output_text",text:'{"writer":"openai-primary"}'}]}],usage:{input_tokens:7,output_tokens:4,total_tokens:11}})};
};
const openAiPrimaryDraft = await writerProviders.generateJson("verify OpenAI primary");
assert.equal(openAiPrimaryDraft.provider,"openai");
assert.deepEqual(openAiPrimaryDraft.value,{writer:"openai-primary"});
let geminiWriterCalls = 0;
globalThis.fetch = async (url, options) => {
  geminiWriterCalls++;
  assert.match(url,/generativelanguage.googleapis.com\/v1beta\/models\/gemini-3\.8-flash:generateContent$/);
  assert.equal(options.headers["x-goog-api-key"],"test-gemini-writer-key");
  const requestBody = JSON.parse(options.body);
  assert.equal(requestBody.generationConfig.responseMimeType,"application/json");
  assert.equal(requestBody.generationConfig.maxOutputTokens,10000);
  assert.equal(typeof requestBody.contents[0].parts[0].text,"string");
  return {ok:true,json:async()=>({
    candidates:[{finishReason:"STOP",content:{parts:[{text:'{"writer":"gemini"}'}]}}],
    usageMetadata:{promptTokenCount:12,candidatesTokenCount:8}
  })};
};
const geminiDraft = await writerProviders.generateJson("write a review",{providerId:"gemini",maxTokens:10000});
assert.deepEqual(geminiDraft.value,{writer:"gemini"});
assert.equal(geminiDraft.provider,"gemini");
assert.equal(geminiDraft.tokens,20);
assert.equal(geminiDraft.requests,1);
assert.equal(geminiWriterCalls,1);

// A quality retry is pinned to Gemini and does not silently switch authors.
const geminiRetry = await writerProviders.generateJson("rewrite the review",{providerId:"gemini"});
assert.equal(geminiRetry.provider,"gemini");
assert.equal(geminiWriterCalls,2);
const thirdGeminiDraft = await writerProviders.generateJson("third Gemini draft",{providerId:"gemini"});
assert.equal(thirdGeminiDraft.provider,"gemini");
assert.equal(geminiWriterCalls,3);
const fourthGeminiDraft = await writerProviders.generateJson("fourth Gemini draft",{providerId:"gemini"});
assert.equal(fourthGeminiDraft.provider,"gemini");
assert.equal(geminiWriterCalls,4);
const fifthGeminiDraft = await writerProviders.generateJson("fifth Gemini draft",{providerId:"gemini"});
assert.equal(fifthGeminiDraft.provider,"gemini");
assert.equal(geminiWriterCalls,5);
// When Gemini's per-run budget is exhausted, keep it first but use OpenAI rather than failing the cycle.
let cappedFallbackCalls = 0;
globalThis.fetch = async (url, options) => {
  assert.equal(url,"https://api.openai.com/v1/responses");
  cappedFallbackCalls++;
  assert.equal(options.headers.authorization,"Bearer test-openai-key");
  return {ok:true,json:async()=>({
    status:"completed",
    output:[{type:"message",content:[{type:"output_text",text:'{"writer":"openai-after-gemini-cap"}'}]}],
    usage:{input_tokens:8,output_tokens:5,total_tokens:13}
  })};
};
const afterGeminiCap = await writerProviders.generateJson("sixth draft",{skipProviderId:"gemini"});
assert.equal(afterGeminiCap.provider,"openai");
assert.deepEqual(afterGeminiCap.value,{writer:"openai-after-gemini-cap"});
assert.equal(afterGeminiCap.requests,1);
assert.equal(geminiWriterCalls,5,"skipProviderId must not spend another Gemini request");
assert.equal(cappedFallbackCalls,1);
assert.equal(geminiWriterCalls,5);

// A quality retry prefers the original writer, but must fail over if that writer becomes unavailable.
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-quality-retry-fallback-test";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = "";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.__vibecriticOpenaiCalls = 0;
let qualityRetryFallbackCalls = 0;
globalThis.fetch = async (url) => {
  if (String(url).includes("generativelanguage.googleapis.com")) return {ok:false,status:429,text:async()=> "Gemini quota exceeded"};
  qualityRetryFallbackCalls++;
  return {ok:true,json:async()=>({status:"completed",output:[{type:"message",content:[{type:"output_text",text:'{"writer":"openai-quality-retry-fallback"}'}]}],usage:{input_tokens:6,output_tokens:4,total_tokens:10}})};
};
const qualityRetryFallback = await writerProviders.generateJson("repair review after Gemini became unavailable",{providerId:"gemini",fallbackOnProviderFailure:true});
assert.equal(qualityRetryFallback.provider,"openai");
assert.deepEqual(qualityRetryFallback.value,{writer:"openai-quality-retry-fallback"});
assert.equal(qualityRetryFallbackCalls,1);
delete process.env.PUBLISHER_V3_GEMINI_MODEL;

// When Gemini fails, OpenAI is the fallback writer. Use isolated model names so
// earlier quota-cache tests cannot change the expected request count.
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-openai-fallback-primary-test";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = "gemini-openai-fallback-one-test,gemini-openai-fallback-two-test";
process.env.PUBLISHER_V3_GEMINI_RETRY_DELAY_MS = "0";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.__vibecriticOpenaiCalls = 0;
let fallbackOpenAICalls = 0;
globalThis.fetch = async (url, options) => {
  if (String(url).includes("generativelanguage.googleapis.com")) {
    return {ok:false,status:429,text:async()=>"Gemini quota exceeded"};
  }
  fallbackOpenAICalls++;
  assert.equal(url,"https://api.openai.com/v1/responses");
  assert.equal(options.headers.authorization,"Bearer test-openai-key");
  const requestBody = JSON.parse(options.body);
  assert.equal(requestBody.model,"gpt-6-luna");
  return {ok:true,json:async()=>({
    status:"completed",
    output:[{type:"message",content:[{type:"output_text",text:'{"writer":"openai-fallback"}'}]}],
    usage:{input_tokens:10,output_tokens:7,total_tokens:17}
  })};
};
const fallbackDraft = await writerProviders.generateJson("fallback draft",{providerId:"gemini",fallbackOnProviderFailure:true});
assert.deepEqual(fallbackDraft.value,{writer:"openai-fallback"});
assert.equal(fallbackDraft.provider,"openai");
assert.equal(fallbackDraft.tokens,17);
assert.equal(fallbackDraft.requests,2);
assert.equal(fallbackOpenAICalls,1);
delete process.env.PUBLISHER_V3_GEMINI_MODEL;
delete process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS;
delete process.env.PUBLISHER_V3_GEMINI_RETRY_DELAY_MS;

// When every Gemini model is temporarily unavailable, the configured OpenAI writer
// must be attempted after the complete Gemini model chain is exhausted.
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-all-down-primary-test";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = "gemini-all-down-fallback-one-test,gemini-all-down-fallback-two-test";
process.env.PUBLISHER_V3_GEMINI_RETRY_DELAY_MS = "0";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.__vibecriticOpenaiCalls = 0;
const allDownGeminiModels = [];
let allDownOpenAICalls = 0;
globalThis.fetch = async (url) => {
  if (String(url).includes("generativelanguage.googleapis.com")) {
    const model = String(url).split("/models/")[1]?.split(":")[0] || "";
    allDownGeminiModels.push(model);
    return {ok:false,status:503,text:async()=>"temporarily unavailable"};
  }
  assert.equal(url,"https://api.openai.com/v1/responses");
  allDownOpenAICalls++;
  return {ok:true,json:async()=>({
    status:"completed",
    output:[{type:"message",content:[{type:"output_text",text:'{"writer":"openai-after-all-gemini-503"}'}]}],
    usage:{input_tokens:11,output_tokens:9,total_tokens:20}
  })};
};
const allDownFallbackDraft = await writerProviders.generateJson("fallback after all Gemini models return 503",{providerId:"gemini",fallbackOnProviderFailure:true});
assert.equal(allDownFallbackDraft.provider,"openai");
assert.deepEqual(allDownFallbackDraft.value,{writer:"openai-after-all-gemini-503"});
assert.deepEqual(allDownGeminiModels,[
  "gemini-all-down-primary-test",
  "gemini-all-down-fallback-one-test",
  "gemini-all-down-fallback-two-test"
]);
assert.equal(allDownOpenAICalls,1);
assert.equal(allDownFallbackDraft.requests,4);
delete process.env.PUBLISHER_V3_GEMINI_MODEL;
delete process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS;

// A temporary Gemini 503 gets one bounded fallback-model attempt, without retrying the same model.
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-transient-primary-test";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = "gemini-transient-fallback-test";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.__vibecriticOpenaiCalls = 0;
process.env.PUBLISHER_V3_GEMINI_RETRY_DELAY_MS = "0";
let transientGeminiCalls = 0;
globalThis.fetch = async (url) => {
  if (String(url).includes("generativelanguage.googleapis.com")) {
    transientGeminiCalls++;
    if (transientGeminiCalls === 1) return {ok:false,status:503,text:async()=>"temporarily unavailable"};
    if (transientGeminiCalls === 2) return {ok:true,json:async()=>({
      candidates:[{finishReason:"STOP",content:{parts:[{text:'{"writer":"gemini-recovered"}'}]}}],
      usageMetadata:{promptTokenCount:9,candidatesTokenCount:6}
    })};
    throw new Error("Unexpected extra Gemini request");
  }
  throw new Error("OpenAI should not be called after Gemini recovers");
};
const recoveredDraft = await writerProviders.generateJson("retry transient Gemini failure",{providerId:"gemini"});
assert.equal(recoveredDraft.provider,"gemini");
assert.deepEqual(recoveredDraft.value,{writer:"gemini-recovered"});
assert.equal(recoveredDraft.requests,2);
assert.equal(transientGeminiCalls,2);
delete process.env.PUBLISHER_V3_GEMINI_MODEL;
delete process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS;

// If the primary Gemini model is overloaded, try each configured fallback once.
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-capacity-primary-test";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.__vibecriticOpenaiCalls = 0;
process.env.PUBLISHER_V3_GEMINI_RETRY_DELAY_MS = "0";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = "gemini-capacity-fallback-one-test,gemini-capacity-fallback-two-test";
const geminiModelsCalled = [];
globalThis.fetch = async (url) => {
  const model = String(url).split("/models/")[1]?.split(":")[0] || "";
  geminiModelsCalled.push(model);
  if (model === "gemini-capacity-primary-test" || model === "gemini-capacity-fallback-one-test") return {ok:false,status:503,text:async()=>"temporarily unavailable"};
  if (model === "gemini-capacity-fallback-two-test") return {ok:true,json:async()=>({
    candidates:[{finishReason:"STOP",content:{parts:[{text:'{"writer":"gemini-fallback-model"}'}]}}],
    usageMetadata:{promptTokenCount:8,candidatesTokenCount:5}
  })};
  throw new Error("Unexpected Gemini model: "+model);
};
const fallbackModelDraft = await writerProviders.generateJson("use Gemini model fallback",{providerId:"gemini"});
assert.equal(fallbackModelDraft.provider,"gemini");
assert.equal(fallbackModelDraft.model,"gemini-capacity-fallback-two-test");
assert.deepEqual(fallbackModelDraft.value,{writer:"gemini-fallback-model"});
assert.deepEqual(geminiModelsCalled,["gemini-capacity-primary-test","gemini-capacity-fallback-one-test","gemini-capacity-fallback-two-test"]);

// Gemini HTTP 429 is treated as a shared project quota failure: do not burn
// requests on sibling models; continue to the next configured free provider.
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-quota-primary-test";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = "gemini-quota-fallback-one-test,gemini-quota-fallback-two-test";
process.env.GROQ_API_KEY = "test-groq-key";
globalThis.__vibecriticGeminiCalls = 0;
const geminiQuotaModelsCalled = [];
globalThis.fetch = async (url) => {
  if (String(url).includes("generativelanguage.googleapis.com")) {
    const model = String(url).split("/models/")[1]?.split(":")[0] || "";
    geminiQuotaModelsCalled.push(model);
    return {ok:false,status:429,text:async()=>"daily project quota exceeded"};
  }
  if (String(url).includes("api.groq.com")) return {
    ok:true,
    headers:{get:()=>null},
    json:async()=>({choices:[{message:{content:'{"writer":"groq-after-gemini-quota"}'}}],usage:{total_tokens:19}})
  };
  throw new Error("Unexpected provider URL after Gemini quota: "+url);
};
process.env.PUBLISHER_V3_OPENAI_ENABLED = "false";
const quotaFallbackDraft = await writerProviders.generateJson("fall back after shared Gemini project quota is exhausted",{providerId:"gemini",fallbackOnProviderFailure:true});
process.env.PUBLISHER_V3_OPENAI_ENABLED = "true";
assert.equal(quotaFallbackDraft.provider,"groq");
assert.deepEqual(quotaFallbackDraft.value,{writer:"groq-after-gemini-quota"});
assert.equal(quotaFallbackDraft.requests,2);
assert.deepEqual(geminiQuotaModelsCalled,["gemini-quota-primary-test"]);
delete process.env.GROQ_API_KEY;

delete process.env.PUBLISHER_V3_GEMINI_RETRY_DELAY_MS;
delete process.env.PUBLISHER_V3_GEMINI_MODEL;
delete process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS;

// Optional provider discovery and bounded Groq request accounting.
process.env.GEMINI_API_KEY = "";
process.env.OPENAI_API_KEY = "";
process.env.GROQ_API_KEY = "test-groq-key";
process.env.CF_WORKERS_AI_API_TOKEN = "";
process.env.CF_AI_GATEWAY_ACCOUNT_ID = "";
process.env.OPENROUTER_API_KEY = "";
process.env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED = "false";
const groqProviders = await import("./providers.mjs?groq-provider-test");
assert.deepEqual(groqProviders.availableProviders().map(x=>x.id),["groq"]);
assert.equal(groqProviders.availableProviders()[0].model,"openai/gpt-oss-120b");
let groqCalls = 0;
globalThis.fetch = async (url,options) => {
  groqCalls++;
  assert.equal(url,"https://api.groq.com/openai/v1/chat/completions");
  assert.equal(options.headers.authorization,"Bearer test-groq-key");
  assert.equal(JSON.parse(options.body).response_format.type,"json_object");
  return {ok:true,headers:{get:(name)=>name==="x-ratelimit-remaining-tokens"?"12000":null},json:async()=>({choices:[{message:{content:'{"writer":"groq"}'}}],usage:{total_tokens:31}})};
};
const groqDraft = await groqProviders.generateJson("a short review prompt",{maxTokens:1200});
assert.equal(groqDraft.provider,"groq");
assert.deepEqual(groqDraft.value,{writer:"groq"});
assert.equal(groqDraft.tokens,31);
assert.equal(groqCalls,1);
assert.ok(groqProviders.estimateRequestTokens("نص عربي للاختبار",100)>100);

// A request larger than the configured run budget is rejected before network access.
process.env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED = "true";
process.env.PUBLISHER_V3_BUDGET_STATE_PATH = path.join(dir,"provider-budget.json");
process.env.PUBLISHER_V3_GROQ_RUN_TOKEN_BUDGET = "100";
process.env.PUBLISHER_V3_GROQ_RUN_REQUEST_BUDGET = "1";
let preventedBudgetCall = false;
globalThis.fetch = async () => { preventedBudgetCall = true; throw new Error("budget should prevent network call"); };
const budgetProviders = await import("./providers.mjs?groq-budget-test");
await assert.rejects(budgetProviders.generateJson("prompt that cannot fit the token reservation",{maxTokens:1000}),/token budget insufficient/);
assert.equal(preventedBudgetCall,false);

// Successful calls persist measured usage for the current UTC day.
process.env.PUBLISHER_V3_GROQ_RUN_TOKEN_BUDGET = "3000";
process.env.PUBLISHER_V3_GROQ_RUN_REQUEST_BUDGET = "2";
globalThis.fetch = async () => ({ok:true,headers:{get:()=>null},json:async()=>({choices:[{message:{content:'{"writer":"groq-budgeted"}'}}],usage:{total_tokens:31}})});
const persistentBudgetProviders = await import("./providers.mjs?groq-budget-persist-test");
const persistentDraft = await persistentBudgetProviders.generateJson("short",{maxTokens:1000});
assert.equal(persistentDraft.provider,"groq");
const persistedBudget = JSON.parse(await fs.readFile(process.env.PUBLISHER_V3_BUDGET_STATE_PATH,"utf8"));
assert.equal(persistedBudget.providers.groq.dailyRequests,1);
assert.equal(persistedBudget.providers.groq.usedTokens,31);

// Rejected provider calls must release reservations instead of poisoning future daily budgets.
process.env.PUBLISHER_V3_BUDGET_STATE_PATH = path.join(dir,"provider-budget-failed-call.json");
process.env.PUBLISHER_V3_GROQ_RUN_TOKEN_BUDGET = "5000";
process.env.PUBLISHER_V3_GROQ_RUN_REQUEST_BUDGET = "2";
globalThis.fetch = async () => ({ok:false,status:413,text:async()=>"Request too large"});
const failedReservationProviders = await import("./providers.mjs?groq-failed-reservation-test");
await assert.rejects(failedReservationProviders.generateJson("short",{maxTokens:1000}),/groq HTTP 413/);
const failedReservationState = JSON.parse(await fs.readFile(process.env.PUBLISHER_V3_BUDGET_STATE_PATH,"utf8"));
assert.equal(failedReservationState.providers.groq.reservedTokens,0);
assert.equal(failedReservationState.providers.groq.usedTokens,0);
assert.equal(failedReservationState.providers.groq.dailyRequests,1);

// Daily historical usage must not consume the next run's independent token budget.
// A 34k-character prompt estimates to 27k tokens; it should fit the 36k per-run
// reservation even when the same provider already used 35k tokens earlier today.
process.env.PUBLISHER_V3_GROQ_RUN_TOKEN_BUDGET = "";
process.env.PUBLISHER_V3_BUDGET_STATE_PATH = path.join(dir,"provider-budget-default.json");
await fs.writeFile(process.env.PUBLISHER_V3_BUDGET_STATE_PATH,JSON.stringify({
  version:1,
  date:new Date().toISOString().slice(0,10),
  providers:{groq:{usedTokens:35000,reservedTokens:0,dailyRequests:10}}
}));
globalThis.fetch = async () => ({ok:true,headers:{get:()=>null},json:async()=>({choices:[{message:{content:'{"writer":"groq-default-budget"}'}}],usage:{total_tokens:31}})});
const defaultBudgetProviders = await import("./providers.mjs?groq-default-budget-test");
const defaultBudgetDraft = await defaultBudgetProviders.generateJson("x".repeat(34000),{maxTokens:10000});
assert.equal(defaultBudgetDraft.provider,"groq");
assert.deepEqual(defaultBudgetDraft.value,{writer:"groq-default-budget"});
const defaultBudgetState = JSON.parse(await fs.readFile(process.env.PUBLISHER_V3_BUDGET_STATE_PATH,"utf8"));
assert.equal(defaultBudgetState.providers.groq.usedTokens,35031);
assert.equal(defaultBudgetState.providers.groq.dailyRequests,11);

process.env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED = "false";
delete process.env.PUBLISHER_V3_BUDGET_STATE_PATH;
delete process.env.PUBLISHER_V3_GROQ_RUN_TOKEN_BUDGET;
delete process.env.PUBLISHER_V3_GROQ_RUN_REQUEST_BUDGET;
process.env.GROQ_API_KEY = "";
globalThis.fetch = originalFetch;

// If neither provider is configured, generation fails explicitly rather than pretending success.
process.env.GEMINI_API_KEY = "";
process.env.OPENAI_API_KEY = "";
const noWriter = await import("./providers.mjs?no-writing-provider-test");
assert.equal(noWriter.availableProviders().length,0);
await assert.rejects(noWriter.generateJson("test"),/No writing provider is configured/);
globalThis.fetch = originalFetch;

// Gemini editorial reviewer contract: strict approval schema, rejection threshold, and optional-key behavior.
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = " ";
globalThis.__vibecriticGeminiCalls = 0;
const geminiReviewer = await import("./editorial-reviewer.mjs?gemini-review-test");
let geminiCalls = 0;
globalThis.fetch = async (url, options) => {
  geminiCalls++;
  assert.match(url,/generativelanguage.googleapis.com\/v1beta\/models\/gemini-3\.8-flash:generateContent$/);
  assert.equal(options.headers["x-goog-api-key"],"test-gemini-key");
  return {
    ok:true,
    json:async()=>({
      candidates:[{content:{parts:[{text:JSON.stringify({approved:true,score:8.2,factualRisk:"low",repetition:"low",exaggeration:"low",issues:[],notes:"مقبول"})}]}}],
      usageMetadata:{promptTokenCount:100,candidatesTokenCount:20}
    })
  };
};
const acceptedReview = await geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]});
assert.equal(acceptedReview.provider,"gemini");
assert.equal(acceptedReview.requests,1);
assert.equal(acceptedReview.tokens,120);
assert.equal(geminiCalls,1);
let limitedReviewPrompt = "";
globalThis.fetch = async (url, options) => {
  const request = JSON.parse(options.body);
  limitedReviewPrompt = request.contents[0].parts[0].text;
  return {
    ok:true,
    json:async()=>({
      candidates:[{content:{parts:[{text:JSON.stringify({approved:true,score:8.1,factualRisk:"low",repetition:"low",exaggeration:"low",issues:[],notes:"قراءة معلوماتية دقيقة"})}]}}],
      usageMetadata:{promptTokenCount:100,candidatesTokenCount:20}
    })
  };
};
const checkedLimited = await geminiReviewer.reviewArticle({title:"Test",body:"مقال",reviewMode:"limited"}, {title:"Test",sources:[]});
assert.equal(checkedLimited.skipped,false);
assert.match(limitedReviewPrompt,/قراءة معلوماتية محدودة الأدلة/);
assert.match(limitedReviewPrompt,/لا ترفض لمجرد أن الأدلة لا تسمح بتحليل الجودة الفنية/);
let audienceReviewPrompt = "";
globalThis.fetch = async (url, options) => {
  audienceReviewPrompt = JSON.parse(options.body).contents[0].parts[0].text;
  return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify({approved:true,score:8.1,factualRisk:"low",repetition:"low",exaggeration:"low",issues:[],notes:"إسناد الجمهور واضح"})}]}}]})};
};
const checkedAudience = await geminiReviewer.reviewArticle({title:"Test",body:"مقال",reviewMode:"audience"}, {title:"Test",sources:[]});
assert.equal(checkedAudience.skipped,false);
assert.match(audienceReviewPrompt,/تحليل مبني على تقييم الجمهور/);
assert.match(audienceReviewPrompt,/القيمة المضافة للقارئ/);
assert.match(audienceReviewPrompt,/أسماء مصادره النقدية/);
globalThis.fetch = async () => { throw new DOMException("simulated Gemini timeout","TimeoutError"); };
const timeoutReview = await geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]});
assert.equal(timeoutReview.skipped,true);
assert.match(timeoutReview.reason,/timed out|TimeoutError|aborted/i);
assert.equal(timeoutReview.requests,1);
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-review-unavailable-test";
globalThis.fetch = async () => ({ ok:false, status:503, text:async()=>"temporarily unavailable" });
const unavailableReview = await geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]});
assert.equal(unavailableReview.skipped,true);
assert.match(unavailableReview.reason,/HTTP 503/);

assert.equal(unavailableReview.requests,1);
globalThis.__vibecriticGeminiCalls = 0;
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-review-status-test";
for (const status of [404,429]) {
  globalThis.fetch = async () => ({ ok:false, status, text:async()=>status === 404 ? "model not found" : "quota exceeded" });
  const skippedReview = await geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]});
  assert.equal(skippedReview.skipped,true);
  assert.equal(skippedReview.requests,1);
  assert.match(skippedReview.reason,new RegExp("HTTP " + status));
}
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-review-rejection-test";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.fetch = async () => ({
  ok:true,
  json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify({approved:false,score:5,factualRisk:"high",repetition:"low",exaggeration:"medium",issues:["ادعاء غير مدعوم"],notes:"مرفوض"})}]}}],usageMetadata:{promptTokenCount:20,candidatesTokenCount:5}})
});
await assert.rejects(
  geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]}),
  error => /Editorial review rejected article/.test(error.message) && error.requests === 1 && error.tokens === 25
);

// A malformed/truncated Gemini response gets exactly one fresh review attempt; it never bypasses approval.
let repairCalls = 0;
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-review-truncated-test";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.fetch = async () => {
  repairCalls++;
  return { ok:true, json:async()=>({candidates:[{finishReason: repairCalls === 1 ? "MAX_TOKENS" : "STOP",content:{parts:[{text:repairCalls === 1 ? '{"approved":true,"notes":"truncated' : JSON.stringify({approved:true,score:8.1,factualRisk:"low",repetition:"low",exaggeration:"low",issues:[],notes:"مقبول بعد إعادة المحاولة"})}]}}],usageMetadata:{promptTokenCount:10,candidatesTokenCount:5}}) };
};
const repairedReview = await geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]});
assert.equal(repairedReview.skipped,true);
assert.equal(repairedReview.requests,1);
assert.equal(repairCalls,1);

// If both responses are malformed, the quality gate fails closed.
let malformedCalls = 0;
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-review-malformed-test";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.fetch = async () => {
  malformedCalls++;
  return { ok:true, json:async()=>({candidates:[{finishReason:"STOP",content:{parts:[{text:'{"approved":true,"notes":"unfinished'}]}}]}) };
};
const malformedReview = await geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]});
assert.equal(malformedReview.skipped,true);
assert.equal(malformedReview.requests,1);
assert.equal(malformedCalls,1);

// A syntactically valid but structurally invalid response is retried, not approved.
let schemaCalls = 0;
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-review-schema-test";
globalThis.__vibecriticGeminiCalls = 0;
globalThis.fetch = async () => {
  schemaCalls++;
  const review = schemaCalls === 1
    ? {approved:true,score:8,factualRisk:"unknown",repetition:"low",exaggeration:"low",issues:[],notes:""}
    : {approved:true,score:8,factualRisk:"low",repetition:"low",exaggeration:"low",issues:[],notes:"مقبول"};
  return {ok:true,json:async()=>({candidates:[{finishReason:"STOP",content:{parts:[{text:JSON.stringify(review)}]}}]})};
};
const schemaRetry = await geminiReviewer.reviewArticle({title:"Test",body:"مقال"}, {title:"Test",sources:[]});
assert.equal(schemaRetry.skipped,true);
assert.equal(schemaRetry.requests,1);
assert.equal(schemaCalls,1);

process.env.GEMINI_API_KEY = "";
delete process.env.PUBLISHER_V3_GEMINI_MODEL;
delete process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS;
const optionalReviewer = await geminiReviewer.reviewArticle({title:"Test"}, {});
assert.equal(optionalReviewer.skipped,true);
// Long-form fallback hardening: Groq must receive a usable completion budget and a
// truncated JSON response must be rejected so the next provider can take over.
process.env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED = "false";
process.env.PUBLISHER_V3_OPENAI_ENABLED = "false";
process.env.OPENAI_API_KEY = "";
process.env.GEMINI_API_KEY = "";
process.env.GROQ_API_KEY = "test-groq-hardening-key";
process.env.OPENROUTER_API_KEY = "test-openrouter-hardening-key";
process.env.PUBLISHER_V3_OPENROUTER_MIN_DAILY_REQUESTS = "3";
let groqHardeningCalls = 0;
let openRouterHardeningCalls = 0;
globalThis.fetch = async (url, options) => {
  if (String(url).includes("api.groq.com")) {
    groqHardeningCalls++;
    const body = JSON.parse(options.body);
    assert.equal(body.max_completion_tokens,6000);
    return {ok:true,json:async()=>({choices:[{finish_reason:"length",message:{content:'{"unfinished":'}}],usage:{total_tokens:1800}})};
  }
  if (String(url) === "https://openrouter.ai/api/v1/key") {
    return {ok:true,json:async()=>({data:{free_model_daily_requests:{remaining:10,limit:20}}})};
  }
  if (String(url).includes("openrouter.ai/api/v1/chat/completions")) {
    openRouterHardeningCalls++;
    const body = JSON.parse(options.body);
    assert.equal(body.max_tokens,6000);
    return {ok:true,json:async()=>({choices:[{finish_reason:"stop",message:{content:'{"writer":"openrouter-after-truncation"}'}}],usage:{total_tokens:40}})};
  }
  throw new Error("Unexpected provider request: "+url);
};
const hardenedProviders = await import("./providers.mjs?long-form-fallback-hardening");
const hardenedDraft = await hardenedProviders.generateJson("long-form article prompt",{maxTokens:14000});
assert.equal(hardenedDraft.provider,"openrouter");
assert.deepEqual(hardenedDraft.value,{writer:"openrouter-after-truncation"});
assert.equal(hardenedDraft.requests,2);
assert.equal(groqHardeningCalls,1);
assert.equal(openRouterHardeningCalls,1);
process.env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED = "false";
process.env.OPENROUTER_API_KEY = "";
process.env.GROQ_API_KEY = "";

globalThis.fetch = originalFetch;

const after = await withRunLock(async () => "lock-released", lock);
assert.equal(after, "lock-released");
await fs.rm(dir, { recursive:true, force:true });
console.log("Publishing V3 core tests passed (budgeted multi-provider writing and editorial audit).");
