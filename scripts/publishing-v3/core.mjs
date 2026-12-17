export const ENGINE_VERSION = 3;
export const JOB_STATES = Object.freeze(["queued","researching","writing","reviewing","ready","publishing","verifying","published","waiting","rejected"]);
const ACTIVE = new Set(["queued","researching","writing","reviewing","ready","publishing","verifying","waiting"]);
export function createState() {
  return { version: ENGINE_VERSION, updatedAt: new Date(0).toISOString(), jobs: {}, providers: {}, usage: {}, history: [] };
}
export function validateState(state) {
  if (!state || state.version !== ENGINE_VERSION || !state.jobs || typeof state.jobs !== "object" || Array.isArray(state.jobs)) throw new Error("Invalid V3 state schema");
  for (const [key, job] of Object.entries(state.jobs)) {
    if (!job || job.key !== key || !JOB_STATES.includes(job.status) || !["game","movie","series"].includes(job.type) || !String(job.id || "").trim()) throw new Error("Invalid V3 job: " + key);
    if (!Number.isInteger(job.attempts) || job.attempts < 0) throw new Error("Invalid attempts: " + key);
  }
  return state;
}
export function enqueue(state, item, now = Date.now()) {
  const type = String(item?.type || ""), id = String(item?.id || "").trim(), key = type + ":" + id;
  if (!["game","movie","series"].includes(type) || !id) throw new Error("Invalid candidate identity");
  if (state.jobs[key]) return { job: state.jobs[key], created: false };
  const job = { key, type, id, title: String(item.name || item.title || "").trim(), item, status: "queued", stage: 0, attempts: 0, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), nextAttemptAt: null, evidence: null, sections: [], article: null, lastError: null };
  if (!job.title) throw new Error("Candidate title is required");
  state.jobs[key] = job;
  return { job, created: true };
}
const NEXT = Object.freeze({
  queued: new Set(["researching","waiting","rejected"]),
  researching: new Set(["queued","writing","waiting","rejected"]),
  writing: new Set(["queued","reviewing","waiting","rejected"]),
  reviewing: new Set(["ready","writing","waiting","rejected"]),
  ready: new Set(["publishing","waiting","rejected"]),
  publishing: new Set(["ready","verifying","waiting","rejected"]),
  verifying: new Set(["published","ready","waiting","rejected"]),
  waiting: new Set(["queued","researching","writing","reviewing","ready","publishing","verifying","rejected"]),
  rejected: new Set(["waiting"])
});
export function transition(job, status, patch = {}, now = Date.now()) {
  if (!JOB_STATES.includes(status)) throw new Error("Unknown job state: " + status);
  if (job.status !== status && !NEXT[job.status]?.has(status)) throw new Error("Illegal transition " + job.status + " -> " + status);
  Object.assign(job, patch, { status, updatedAt: new Date(now).toISOString() });
  return job;
}
export function requeueHistoricalEvidenceJobs(state,{now=Date.now(),intervalMs=3*60*60*1000,maxJobs=10,migrationKey="v3-evidence-refresh-batch-2026-12"}={}) {
  state.migrations ||= {};
  if(state.migrations[migrationKey])return {count:0,eligibleCount:Number(state.migrations[migrationKey].eligibleCount)||0,alreadyApplied:true,firstRetryAt:null,lastRetryAt:null};
  const priority=error=>{
    const value=String(error||"");
    if(/No exact independent encyclopedia match/.test(value))return 0;
    if(/Independent source is too thin/.test(value))return 1;
    if(/Publishing blocked: evidence supports neither/.test(value))return 2;
    if(/No verified official YouTube trailer found/.test(value))return 3;
    if(/Primary catalog description is too thin|At least two independent HTTPS source domains are required|A scored editorial review requires full-text evidence|Evidence overview is too thin/.test(value))return 4;
    return 99;
  };
  const candidates=Object.values(state?.jobs||{}).filter(job=>job?.status==="rejected"&&priority(job.lastError)<99)
    .sort((a,b)=>priority(a.lastError)-priority(b.lastError)||Date.parse(a.updatedAt||a.createdAt)-Date.parse(b.updatedAt||b.createdAt));
  const selected=candidates.slice(0,Math.max(0,Math.floor(maxJobs)));
  selected.forEach((job,index)=>{
    const previousError=String(job.lastError||"");
    const nextAttemptAt=new Date(now+index*intervalMs).toISOString();
    transition(job,"waiting",{lastError:"Reopened for evidence refresh after V3 source-pipeline improvements: "+previousError,article:null,evidence:null,sections:[],nextAttemptAt,resumeStatus:"queued"},now);
  });
  state.migrations[migrationKey]={appliedAt:new Date(now).toISOString(),reopenedCount:selected.length,eligibleCount:candidates.length,firstRetryAt:selected.length?new Date(now).toISOString():null,lastRetryAt:selected.length?new Date(now+(selected.length-1)*intervalMs).toISOString():null};
  return {count:selected.length,eligibleCount:candidates.length,alreadyApplied:false,firstRetryAt:state.migrations[migrationKey].firstRetryAt,lastRetryAt:state.migrations[migrationKey].lastRetryAt};
}

export function deferEvidenceCandidate(job,message,{now=Date.now(),retryDelayMs}={}) {
  job.attempts=(Number(job.attempts)||0)+1;
  const delay=Number.isFinite(retryDelayMs) ? retryDelayMs : Math.min(30,3*Math.pow(2,job.attempts-1))*24*60*60*1000;
  const nextAttemptAt=new Date(now+delay).toISOString();
  transition(job,"waiting",{lastError:String(message||"Insufficient evidence at this time"),article:null,evidence:null,sections:[],nextAttemptAt,resumeStatus:"queued"},now);
  return nextAttemptAt;
}
export function deferBuildFailure(job,{now=Date.now(),retryDelayMs=6*60*60*1000,maxAttempts=5,message="Production build validation failed after article generation"}={}) {
  if(job?.status!=="verifying")throw new Error("Build recovery requires a verifying publishing job");
  const attempts=(Number(job.buildFailures)||0)+1;
  const limit=Math.max(1,Math.floor(Number(maxAttempts)||5));
  const detail=String(message||"Production build validation failed after article generation").slice(0,240);
  if(attempts>=limit) {
    transition(job,"rejected",{
      buildFailures:attempts,
      lastError:detail+"; article was not committed after "+attempts+" failed build attempts.",
      article:null,evidence:null,sections:[],nextAttemptAt:null,resumeStatus:null
    },now);
    return {status:"rejected",attempts,nextAttemptAt:null};
  }
  const nextAttemptAt=new Date(now+Math.max(60*60*1000,Number(retryDelayMs)||6*60*60*1000)).toISOString();
  transition(job,"waiting",{
    buildFailures:attempts,
    lastError:detail+"; the saved draft will be retried without another AI generation.",
    resumeStatus:"ready",
    nextAttemptAt
  },now);
  return {status:"waiting",attempts,nextAttemptAt};
}

export function chooseJob(state, now = Date.now()) {
  return Object.values(state.jobs).filter(j => ACTIVE.has(j.status) && (j.status !== "waiting" || !j.nextAttemptAt || Date.parse(j.nextAttemptAt) <= now))
    // Fairness: choose the least recently updated eligible job, not simply the oldest job.
    // A retrying timeout job therefore moves behind other work after each attempt.
    .sort((a,b) => Date.parse(a.updatedAt || a.createdAt) - Date.parse(b.updatedAt || b.createdAt) || Date.parse(a.createdAt) - Date.parse(b.createdAt))[0] || null;
}
function normalizePublisherDomain(hostname) {
  return String(hostname || "").toLowerCase().replace(/^www\./, "");
}

export function validateEvidence(evidence) {
  if (!evidence || !evidence.title || !["game","movie","series"].includes(evidence.type)) throw new Error("Evidence identity missing");
  const sources = Array.isArray(evidence.sources) ? evidence.sources : [];
  const domains = new Set();
  for (const source of sources) {
    try { const u = new URL(source.url); if (u.protocol === "https:") domains.add(normalizePublisherDomain(u.hostname)); } catch {}
  }
  if (domains.size < 2) throw new Error("At least two independent HTTPS source domains are required");
  if (!evidence.overview || String(evidence.overview).trim().length < 80) throw new Error("Evidence overview is too thin");
  if (evidence.reviewReadiness === "review") {
    const reviewSources = sources.filter(source => source?.kind === "independent-review" && String(source.extract || "").trim().length >= 500);
    const reviewDomains = new Set();
    for (const source of reviewSources) {
      try { reviewDomains.add(normalizePublisherDomain(new URL(source.url).hostname)); } catch {}
    }
    if (reviewDomains.size < 2) throw new Error("A scored editorial review requires full-text evidence from at least two independent critical publishers");
  }
  return true;
}
export function validateArticle(article, { minWords = 650, minCharacters = 3200 } = {}) {
  if (!article || !article.title || !article.body || !article.verdict) throw new Error("Article required fields are missing");
  const words = (String(article.body).match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu) || []).length;
  if (words < minWords) throw new Error("Article is too short: " + words + " words");
  if (String(article.body).length < minCharacters) throw new Error("Article is too short in characters");
  if (!Array.isArray(article.pros) || article.pros.filter(x=>String(x||"").trim()).length < 3 || !Array.isArray(article.cons) || article.cons.filter(x=>String(x||"").trim()).length < 2) throw new Error("Article strengths/limitations are incomplete");
  if ((String(article.body).match(/^#{2,3}\s+/gm)||[]).length < 3) throw new Error("Article needs at least three distinct analysis headings");
  const paragraphs = String(article.body).split(/\n\s*\n/).map(x=>x.trim()).filter(x=>x.length>80);
  if (new Set(paragraphs).size < Math.min(3,paragraphs.length)) throw new Error("Article contains repeated paragraphs");
  const reviewMode = article.reviewMode || "review";
  if (!["review","audience","preview","limited"].includes(reviewMode)) throw new Error("Invalid review mode: " + reviewMode);
  if (reviewMode === "review") {
    for (const k of ["story","visuals","sound","pacing"]) if (!Number.isFinite(article.scores?.[k]) || article.scores[k] < 0 || article.scores[k] > 10) throw new Error("Invalid score: " + k);
    if (!Number.isFinite(article.score) || article.score <= 0 || article.score > 10) throw new Error("Invalid weighted score");
    const criticalSources = (article.sources || []).filter(source => source?.kind === "independent-review" && String(source.extract || "").trim().length >= 500);
    const sourceDomains = new Set();
    const sourceLabels = [];
    for (const source of criticalSources) {
      try {
        const host = normalizePublisherDomain(new URL(source.url).hostname);
        sourceDomains.add(host);
        sourceLabels.push(String(source.name || host.split(".")[0]).toLowerCase().replace(/[^a-z0-9]+/g,""));
        sourceLabels.push(host.split(".")[0].replace(/[^a-z0-9]+/g,""));
      } catch {}
    }
    if (sourceDomains.size < 2) throw new Error("Scored review must retain two full-text independent critical sources");
    const normalizedBody = String(article.body || "").toLowerCase().replace(/[^a-z0-9]+/g,"");
    const mentionedPublishers = new Set(sourceLabels.filter(label => label.length >= 3 && normalizedBody.includes(label)));
    if (mentionedPublishers.size < 2) throw new Error("Scored review must identify at least two independent critical publishers in its analysis");
  } else if (reviewMode === "audience") {
    if (article.score != null || article.scores != null) throw new Error("Audience article must not contain an editorial score");
    if (!Number.isFinite(article.audienceScore) || article.audienceScore < 0 || article.audienceScore > 10) throw new Error("Invalid normalized audience score");
    if (!Number.isFinite(article.sourceRating) || article.sourceRating <= 0 || !Number.isFinite(article.sourceRatingScale) || article.sourceRatingScale <= 0 || article.sourceRatingScale > 10 || article.sourceRating > article.sourceRatingScale || !Number.isInteger(article.sourceVoteCount) || article.sourceVoteCount < 100 || !article.sourceName) throw new Error("Audience rating source or vote threshold is invalid");
    const expectedAudienceScore = Math.round(article.sourceRating / article.sourceRatingScale * 100) / 10;
    if (!Number.isFinite(article.audienceScore) || Math.abs(article.audienceScore - expectedAudienceScore) > 0.01) throw new Error("Audience score must match the source average normalized to 10");
    if (!String(article.body || "").includes("ليست درجة تحريرية صادرة عن VibeCritic")) throw new Error("Audience article must clearly attribute its rating to the source, not VibeCritic");
    const audienceText = [article.headline,article.summary,article.verdict,article.body].join(" ");
    if (!audienceText.includes(String(article.sourceName)) || !audienceText.includes(String(article.sourceVoteCount))) throw new Error("Audience article must state its rating source and verified vote count");
  } else if (reviewMode === "preview") {
    if (article.score != null || article.scores != null) throw new Error("Preview article must not contain numeric score metadata");
    if (!article.releaseDate || !(article.releaseDate > new Date().toISOString().slice(0,10))) throw new Error("Unrated preview must have a verified future release date");
    const publicText = [article.headline,article.summary,article.verdict,article.body].join("\n").replace(/https?:\/\/[^\s)\]>]+/gi,"");
    if (/(?<![0-9])\d{1,2}(?:[.,]\d+)?\s*(?:\/\s*10|من\s*10)(?![0-9])/i.test(publicText)) throw new Error("Preview article must not contain a numeric final rating");
  } else {
    if (article.score != null || article.scores != null) throw new Error("Limited article must not contain editorial score metadata");
    const publicText = [article.headline,article.summary,article.verdict,article.body].join("\n").replace(/https?:\/\/[^\s)\]>]+/gi,"");
    if (/(?<![0-9])\d{1,2}(?:[.,]\d+)?\s*(?:\/\s*10|من\s*10)(?![0-9])/i.test(publicText)) throw new Error("Limited article must not contain a numeric rating");
  }
  if (!Array.isArray(article.sources) || article.sources.length < 2) throw new Error("Article sources are missing");
  return { words, characters: String(article.body).length };
}
export function redirectedToDifferentPath(response, requestedUrl) {
  if (!response?.redirected || !response?.url || !requestedUrl) return false;
  try {
    return new URL(response.url).pathname !== new URL(requestedUrl).pathname;
  } catch {
    return false;
  }
}
export function isDuplicate(candidate, published) {
  const key = candidate.type + ":" + candidate.id;
  return published.has(key) || published.has("title:" + String(candidate.name || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu,""));
}
