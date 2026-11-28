import fs from "node:fs/promises";
import { withRunLock } from "./lock.mjs";
import { loadState, saveState } from "./store.mjs";
import { enqueue, transition, chooseJob, validateEvidence, redirectedToDifferentPath } from "./core.mjs";
import { discoverCandidate, collectEvidence } from "./sources.mjs";
import { DAILY_ARTICLE_LIMIT } from "./policy.mjs";
import { writeArticle } from "./writer.mjs";
import { availableProviders, setProviderCooldowns, getProviderCooldowns } from "./providers.mjs";
import { publishArticle, articleFilePath } from "./publisher.mjs";

function retryAfterFromError(message) {
  const match = String(message || "").match(/try again in\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i);
  if (!match) return null;
  const milliseconds = (Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0)) * 1000;
  return milliseconds > 0 ? milliseconds : null;
}
const result = await withRunLock(async () => {
  const state = await loadState();
  state.usage ||= {};
  const day = new Date().toISOString().slice(0,10);
  const daily = state.usage[day] ||= { articles:0, requests:0, tokens:0 };
  const dailyLimit = DAILY_ARTICLE_LIMIT; // Hard ceiling: thirteen AI-generated articles per UTC day; manual articles are not counted.
  const tomorrow = () => new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),new Date().getUTCDate()+1,0,5)).toISOString();
  // Restore provider cooldowns across GitHub Actions runs. Older OpenAI-only
  // waiting jobs are migrated into the shared OpenAI cooldown automatically.
  state.providerCooldowns ||= {};
  const legacyOpenAICooldowns = Object.values(state.jobs)
    .filter(candidate => candidate.status === "waiting" &&
      /openai HTTP 429|rate_limit_exceeded/i.test(candidate.lastError || "") &&
      candidate.nextAttemptAt && Date.parse(candidate.nextAttemptAt) > Date.now())
    .map(candidate => Date.parse(candidate.nextAttemptAt));
  if (legacyOpenAICooldowns.length) {
    const latest = Math.max(...legacyOpenAICooldowns);
    const saved = Date.parse(state.providerCooldowns.openai || "");
    if (!Number.isFinite(saved) || latest > saved) state.providerCooldowns.openai = new Date(latest).toISOString();
  }
  setProviderCooldowns(state.providerCooldowns);
  let job = null;
  try {
    job = chooseJob(state);
    // A job parked by the previous OpenAI-only implementation can resume
    // immediately through a configured fallback writer while OpenAI cools down.
    if (!job && availableProviders().some(provider => provider.id !== "openai")) {
      const parked = Object.values(state.jobs)
        .filter(candidate => candidate.status === "waiting" &&
          /openai HTTP 429|rate_limit_exceeded/i.test(candidate.lastError || ""))
        .sort((a,b) => Date.parse(a.updatedAt || a.createdAt) - Date.parse(b.updatedAt || b.createdAt))[0];
      if (parked) {
        const resume = parked.resumeStatus || "queued";
        transition(parked,resume,{nextAttemptAt:null,resumeStatus:null});
        job = parked;
      }
    }
    if (!job && (daily.articles >= dailyLimit)) return { action:"daily-free-budget-reached", ...daily };
    if (job?.status === "waiting") {
      const resume = job.resumeStatus || "queued";
      if (["queued","researching","writing"].includes(resume) && (daily.articles >= dailyLimit)) {
        job.nextAttemptAt = tomorrow();
        await saveState(state);
        return { action:"daily-free-budget-reached", key:job.key, ...daily };
      }
      transition(job,resume,{nextAttemptAt:null,resumeStatus:null});
    }
    if (!job) {
      const candidate = await discoverCandidate(state);
      if (!candidate) return { action:"no-candidate" };
      job = enqueue(state,candidate).job;
      await saveState(state);
    }
    if (["researching","writing"].includes(job.status)) transition(job,"queued");
    if (job.status === "reviewing") transition(job,"ready");
    if (job.status === "publishing") {
      job.articlePath ||= articleFilePath(job.article);
      try { await fs.access(job.articlePath); transition(job,"verifying"); }
      catch { transition(job,"ready"); }
    }
    while (job.status === "verifying") {
      const response = await fetch(job.verifiedUrl,{signal:AbortSignal.timeout(15000),headers:{"cache-control":"no-cache"}});
      if (redirectedToDifferentPath(response,job.verifiedUrl)) {
        const canonicalUrl = response.url;
        transition(job,"rejected",{lastError:"The article URL redirects to a different canonical article; this duplicate publishing job was superseded.",article:null,evidence:null,sections:[]});
        await saveState(state);
        return { action:"superseded-by-canonical-redirect", key:job.key, url:job.verifiedUrl, canonicalUrl };
      }
      let articleFileMissing = false;
      if (response.status === 404) {
        try { await fs.access(job.articlePath); }
        catch {
          transition(job,"ready");
          await saveState(state);
          articleFileMissing = true;
        }
        if (!articleFileMissing) {
          job.attempts = (job.attempts || 0) + 1;
          const retryAt = new Date(Date.now() + 60 * 1000).toISOString();
          transition(job,"waiting",{resumeStatus:"verifying",nextAttemptAt:retryAt,lastError:"Article file exists, but the live site still returns HTTP 404; deployment verification will retry."});
          await saveState(state);
          return { action:"deployment-pending", key:job.key, url:job.verifiedUrl, retryAt };
        }
      }
      if (!articleFileMissing) {
        if (!response.ok) throw new Error("Live verification returned HTTP " + response.status);
        const html = await response.text();
        if (!html.includes(job.title)) throw new Error("Live page does not contain the expected article title");
        const completedKey = job.key;
        const completedPath = job.articlePath;
        const completedUrl = job.verifiedUrl;
        const completedProvider = job.provider;
        transition(job,"published",{publishedAt:new Date().toISOString(),article:null,evidence:null});
        await saveState(state);
        job = chooseJob(state);
        if (!job) {
          const candidate = await discoverCandidate(state);
          if (!candidate) return { action:"published", key:completedKey, articlePath:completedPath, url:completedUrl, provider:completedProvider };
          job = enqueue(state,candidate).job;
          await saveState(state);
        }
      }
    }
    if (job.status === "queued") {
      if (daily.articles >= dailyLimit) {
        transition(job,"waiting",{resumeStatus:"queued",nextAttemptAt:tomorrow()});
        await saveState(state);
        return { action:"daily-free-budget-reached", key:job.key, ...daily };
      }
      let evidenceReady = false;
      for (let candidateAttempt = 0; candidateAttempt < 5; candidateAttempt++) {
        transition(job,"researching");
        try {
          job.evidence = await collectEvidence(job.item);
          validateEvidence(job.evidence);
          if (!["review","audience","preview"].includes(job.evidence.reviewReadiness)) throw new Error("Publishing blocked: limited-evidence article is not publishable; V3 requires a scored review or a verified pre-release preview");
          if (job.evidence.reviewReadiness === "preview" && (!job.evidence.releaseDate || !(job.evidence.releaseDate > new Date().toISOString().slice(0,10)))) throw new Error("Publishing blocked: preview requires a verified future release date");
          if (job.evidence.reviewReadiness === "audience" && (!Number.isFinite(Number(job.evidence.rating)) || !Number.isFinite(Number(job.evidence.ratingScale)) || Number(job.evidence.ratingScale) <= 0 || !Number.isInteger(Number(job.evidence.votes)) || Number(job.evidence.votes) < 100)) throw new Error("Publishing blocked: audience rating requires a verified source average and at least 100 votes");
          evidenceReady = true;
          break;
        } catch (error) {
          const message = String(error?.message || error);
          const candidateSpecific = /(Candidate release date is still in the future|Primary catalog description is too thin|Independent source is too thin|No exact independent encyclopedia match|Independent source title mismatch|At least two independent HTTPS source domains (?:are )?required|Evidence overview is too thin|No verified official YouTube trailer found|Publishing blocked: evidence supports neither|Publishing blocked: limited-evidence article is not publishable|Publishing blocked: preview requires|Publishing blocked: audience rating requires)/.test(message);
          if (!candidateSpecific) throw error;
          transition(job,"rejected",{lastError:message});
          await saveState(state);
          const next = await discoverCandidate(state);
          if (!next) return { action:"candidate-rejected-no-alternative", key:job.key, reason:message };
          job = enqueue(state,next).job;
          await saveState(state);
        }
      }
      if (!evidenceReady) return { action:"candidate-scan-limit-reached", attempts:5 };
      transition(job,"writing");
      await saveState(state);
      const generated = await writeArticle(job.evidence);
      state.providerCooldowns = getProviderCooldowns();
      daily.articles += 1;
      daily.requests += Number(generated.requests)||1;
      daily.tokens += Number(generated.tokens)||0;
      job.article = generated.article;
      job.provider = generated.provider;
      job.tokens = generated.tokens;
      transition(job,"reviewing");
      await saveState(state);
      transition(job,"ready");
    }
    if (job.status === "ready") {
      if (job.article?.reviewMode === "limited") {
        transition(job,"rejected",{lastError:"Refusing to publish a previously queued limited-evidence article."});
        await saveState(state);
        return { action:"rejected", key:job.key, reason:job.lastError };
      }
      // Migrate a previously generated audience-only draft to the established VibeCritic editorial review format.
      // Reuse its saved evidence and replace only the draft; do not enqueue or count a second article.
      if (job.article?.reviewMode === "audience") {
        if (!job.evidence) throw new Error("Cannot restore editorial scoring: saved evidence is missing");
        const restored = await writeArticle(job.evidence);
        job.article = restored.article;
        job.provider = restored.provider;
        job.tokens = restored.tokens;
        daily.requests += Number(restored.requests)||1;
        daily.tokens += Number(restored.tokens)||0;
        await saveState(state);
      }
      job.articlePath = articleFilePath(job.article);
      const slug = job.articlePath.split("/").pop().replace(/\.md$/,"");
      job.verifiedUrl = "https://vibecritic.pages.dev/reviews/" + encodeURIComponent(slug) + "/";
      transition(job,"publishing");
      await saveState(state);
      try {
        job.articlePath = await publishArticle(job.article);
      } catch (error) {
        if (error?.code === "EEXIST") {
          transition(job,"rejected",{lastError:"Refusing to overwrite an existing article file."});
          await saveState(state);
          return { action:"rejected", key:job.key, reason:job.lastError };
        }
        throw error;
      }
      transition(job,"verifying");
      await saveState(state);
      return { action:"article-created-awaiting-deploy", key:job.key, articlePath:job.articlePath, url:job.verifiedUrl, provider:job.provider, daily };
    }
    await saveState(state);
    return { action:job.status, key:job.key };
  } catch (error) {
    if (Number(error?.requests)>0) daily.requests += Number(error.requests);
    if (job && !["published","rejected"].includes(job.status)) {
      const message = String(error.message||error).slice(0,800);
      if (/Candidate release date is still in the future|Primary catalog description is too thin|Independent source is too thin|No exact independent encyclopedia match|Independent source title mismatch|At least two independent HTTPS source domains|No verified official YouTube trailer found|Publishing blocked: evidence supports neither|Publishing blocked: limited-evidence article is not publishable|Publishing blocked: preview requires|Publishing blocked: audience rating requires/.test(message)) {
        transition(job,"rejected",{lastError:message});
      } else {
        const resumeStatus = ["researching","writing"].includes(job.status) ? "queued" : job.status === "reviewing" ? "ready" : job.status === "publishing" ? "ready" : job.status;
        job.attempts = (job.attempts||0)+1;
        job.lastError = message;
        const rateLimitDelay = /openai HTTP 429|rate_limit_exceeded/i.test(message) ? retryAfterFromError(message) : null;
        // Respect OpenAI's explicit token-window reset instead of retrying while the bucket is still exhausted.
        const cooldownTimes = Object.values(getProviderCooldowns()).map(value=>Date.parse(value)).filter(value=>Number.isFinite(value)&&value>Date.now());
        const providerCooldownDelay = cooldownTimes.length ? Math.max(...cooldownTimes)-Date.now() : null;
        const retryDelay = providerCooldownDelay != null
          ? providerCooldownDelay + 60*1000
          : rateLimitDelay != null ? rateLimitDelay + 5*60*1000
          : resumeStatus === "verifying" ? 10*60*1000 : Math.min(24,Math.pow(2,job.attempts-1))*60*60*1000;
        transition(job,"waiting",{resumeStatus,nextAttemptAt:new Date(Date.now()+retryDelay).toISOString()});
      }
    }
    state.providerCooldowns = getProviderCooldowns();
    await saveState(state);
    if (/openai HTTP 429|rate_limit_exceeded|All AI writer providers failed|All configured AI writer providers are cooling down/i.test(String(error?.message || error))) {
      const waitingJob = job && state.jobs[job.key];
      return {
        action:"ai-provider-cooldown",
        key:waitingJob?.key || job?.key || null,
        retryAt:waitingJob?.nextAttemptAt || null,
        providers:Object.keys(state.providerCooldowns)
      };
    }
    throw error;
  }
});
console.log("VibeCritic Publishing V3:",JSON.stringify(result));
if (process.env.GITHUB_STEP_SUMMARY) {
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,"## VibeCritic Publishing V3\n- Result: "+result.action+"\n- Article: "+(result.url||"—")+"\n");
}
