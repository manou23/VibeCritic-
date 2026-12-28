import fs from "node:fs/promises";
import { withRunLock } from "./lock.mjs";
import { loadState, saveState } from "./store.mjs";
import { enqueue, transition, chooseJob, validateEvidence, redirectedToDifferentPath, deferEvidenceCandidate, requeueHistoricalEvidenceJobs } from "./core.mjs";
import { discoverCandidate, collectEvidence, isPublishedCandidate } from "./sources.mjs";
import { DAILY_ARTICLE_LIMIT } from "./policy.mjs";
import { writeArticle, requireEditorialApproval } from "./writer.mjs";
import { reviewArticle } from "./editorial-reviewer.mjs";
import { publishArticle, articleFilePath } from "./publisher.mjs";
import { classifyPublishingFailure } from "./failure-policy.mjs";

const result = await withRunLock(async () => {
  const state = await loadState();
  const historicalEvidenceMigration = requeueHistoricalEvidenceJobs(state);
  // Revisit a bounded second batch of older evidence-only rejections. This
  // migration is one-time and staggered to avoid a burst of free API requests.
  const backlogEvidenceMigration = requeueHistoricalEvidenceJobs(state,{
    maxJobs:20,
    intervalMs:6*60*60*1000,
    migrationKey:"v3-evidence-refresh-batch-2026-12b"
  });
  if(historicalEvidenceMigration.count || backlogEvidenceMigration.count) {
    await saveState(state);
    const notes=[];
    if(historicalEvidenceMigration.count)notes.push("- Historical evidence candidates reopened: "+historicalEvidenceMigration.count+" of "+historicalEvidenceMigration.eligibleCount+"; staggered every 3 hours.");
    if(backlogEvidenceMigration.count)notes.push("- Additional historical evidence candidates reopened: "+backlogEvidenceMigration.count+" of "+backlogEvidenceMigration.eligibleCount+"; staggered every 6 hours.");
    const note=notes.join("\n")+"\n";
    console.log("[V3 migration] "+note.trim());
    if(process.env.GITHUB_STEP_SUMMARY)await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,note);
  }
  state.usage ||= {};
  const day = new Date().toISOString().slice(0,10);
  const daily = state.usage[day] ||= { articles:0, requests:0, tokens:0 };
  const dailyLimit = DAILY_ARTICLE_LIMIT; // Hard ceiling: thirteen AI-generated articles per UTC day; manual articles are not counted.
  const tomorrow = () => new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),new Date().getUTCDate()+1,0,5)).toISOString();
  let job = null;
  try {
    job = chooseJob(state);
    if (job && await isPublishedCandidate(job.item,{excludeFile:job.articlePath || ""})) {
      transition(job,"rejected",{lastError:"Candidate already has a published review (matched by catalog ID, original title or release date); skipped without another AI attempt.",article:null,evidence:null,sections:[]});
      await saveState(state);
      job = null;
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
    if (job.status === "verifying" && (!job.article || job.article.sourceId !== job.key || job.article.title !== job.title)) {
      transition(job,"rejected",{lastError:"Live verification blocked: the saved generated article payload is missing or does not match this publishing job. An existing URL alone cannot prove that this job created and published a new article."});
      await saveState(state);
      return { action:"verification-rejected-missing-article", key:job.key, url:job.verifiedUrl || null };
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
        transition(job,"published",{publishedAt:new Date().toISOString(),article:null,evidence:null,lastError:null,nextAttemptAt:null,resumeStatus:null});
        await saveState(state);
        // This path verifies an article generated in an earlier cycle; it does not
        // create a new Markdown file in the current workflow run.
        return { action:"deployment-verified", newArticleCreated:false, key:completedKey, articlePath:completedPath, url:completedUrl, provider:completedProvider };
      }
    }
    if (job.status === "queued") {
      if (daily.articles >= dailyLimit) {
        transition(job,"waiting",{resumeStatus:"queued",nextAttemptAt:tomorrow()});
        await saveState(state);
        return { action:"daily-free-budget-reached", key:job.key, ...daily };
      }
      let evidenceReady = false;
      const maxCandidateAttempts = Math.max(1,Math.min(10,Number(process.env.PUBLISHER_V3_MAX_CANDIDATE_ATTEMPTS)||8));
      for (let candidateAttempt = 0; candidateAttempt < maxCandidateAttempts; candidateAttempt++) {
        transition(job,"researching");
        try {
          job.evidence = await collectEvidence(job.item);
          validateEvidence(job.evidence);
          const allowedReadiness = ["review","preview",...(process.env.PUBLISHER_V3_ALLOW_AUDIENCE === "1" ? ["audience"] : [])];
          if (!allowedReadiness.includes(job.evidence.reviewReadiness)) throw new Error("Publishing blocked: limited-evidence article is not publishable; V3 requires a scored review or a verified pre-release preview");
          if (job.evidence.reviewReadiness === "preview" && (!job.evidence.releaseDate || !(job.evidence.releaseDate > new Date().toISOString().slice(0,10)))) throw new Error("Publishing blocked: preview requires a verified future release date");
          if (job.evidence.reviewReadiness === "audience" && (!Number.isFinite(Number(job.evidence.rating)) || !Number.isFinite(Number(job.evidence.ratingScale)) || Number(job.evidence.ratingScale) <= 0 || !Number.isInteger(Number(job.evidence.votes)) || Number(job.evidence.votes) < 100)) throw new Error("Publishing blocked: audience rating requires a verified source average and at least 100 votes");
          evidenceReady = true;
          break;
        } catch (error) {
          const message = String(error?.message || error);
          const candidateSpecific = /(Candidate release date is still in the future|Primary catalog description is too thin|Independent source is too thin|No exact independent encyclopedia match|Independent source title mismatch|At least two independent HTTPS source domains (?:are )?required|A scored editorial review requires full-text evidence from at least two independent critical publishers|Evidence overview is too thin|No verified official YouTube trailer found|Publishing blocked: evidence supports neither|Publishing blocked: limited-evidence article is not publishable|Publishing blocked: preview requires|Publishing blocked: audience rating requires)/.test(message);
          if (!candidateSpecific) throw error;
          // Evidence coverage can improve (new reviews, a verified trailer, or
          // richer catalog metadata). Do not permanently blacklist a work for a
          // temporary evidence gap; defer it and keep the queue moving.
          const retryAt = deferEvidenceCandidate(job,message);
          await saveState(state);
          const next = await discoverCandidate(state);
          if (!next) return { action:"candidate-evidence-deferred-no-alternative", key:job.key, reason:message, retryAt };
          job = enqueue(state,next).job;
          await saveState(state);
        }
      }
      if (!evidenceReady) return { action:"candidate-scan-limit-reached", attempts:maxCandidateAttempts };
      transition(job,"writing");
      await saveState(state);
      const generated = await writeArticle(job.evidence);
      daily.articles += 1;
      daily.requests += Number(generated.requests)||1;
      daily.tokens += Number(generated.tokens)||0;
      job.article = generated.article;
      job.provider = generated.provider;
      job.tokens = generated.tokens;
      job.editorialReview = generated.editorialReview || null;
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
      // Every saved draft must carry an explicit editorial approval before publication.
      // If the previous review was unavailable, re-audit this saved draft without
      // spending another writing request or regenerating its content.
      let savedApprovalIsValid = true;
      try {
        requireEditorialApproval({ skipped:false, review:job.editorialReview });
      } catch {
        savedApprovalIsValid = false;
      }
      if (!savedApprovalIsValid) {
        if (!job.evidence) throw new Error("Cannot audit the saved article: evidence is missing");
        const editorial = await reviewArticle(job.article,job.evidence);
        job.editorialReview = editorial.skipped
          ? { skipped:true, reason:editorial.reason }
          : editorial.review;
        daily.requests += Number(editorial.requests)||0;
        daily.tokens += Number(editorial.tokens)||0;
        requireEditorialApproval(editorial);
        await saveState(state);
      }
      // Revalidate persisted approvals on every publishing attempt. A previously
      // saved "approved" flag alone is not sufficient to bypass the full gate.
      requireEditorialApproval({ skipped:false, review:job.editorialReview });
      // Final safety net: never create a second URL if a generated draft resolves
      // to a work already present in the published review library.
      if (await isPublishedCandidate({
        type:job.article.type,
        id:job.article.sourceId || job.item?.id,
        name:job.article.originalTitle || job.article.title || job.title,
        date:job.article.releaseDate || job.item?.date || job.item?.releaseDate,
        aliases:job.article.aliases || []
      })) {
        transition(job,"rejected",{lastError:"Generated draft matches an already published work; duplicate blocked before writing a second article URL.",article:null,evidence:null,sections:[]});
        await saveState(state);
        return {action:"duplicate-candidate-skipped",newArticleCreated:false,key:job.key,reason:job.lastError};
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
      return { action:"article-created-awaiting-deploy", newArticleCreated:true, key:job.key, articlePath:job.articlePath, url:job.verifiedUrl, provider:job.provider, daily };
    }
    await saveState(state);
    return { action:job.status, key:job.key };
  } catch (error) {
    if (Number(error?.requests)>0) daily.requests += Number(error.requests);
    if (Number(error?.tokens)>0) daily.tokens += Number(error.tokens);
    const failure = classifyPublishingFailure(error);
    if (job && !["published","rejected"].includes(job.status)) {
      const message = failure.message;
      if (failure.kind === "candidate-quality" || failure.kind === "candidate-evidence") {
        const failedKey = job.key;
        let retryAt = null;
        if (failure.kind === "candidate-quality") {
          // A draft that failed its editorial repair attempt is retired; do not
          // spend more provider quota repeatedly rewriting the same weak draft.
          transition(job,"rejected",{lastError:message,article:null,evidence:null,sections:[],nextAttemptAt:null,resumeStatus:null});
        } else {
          // Evidence availability changes over time. Recheck this identity in
          // three days instead of permanently blacklisting a work that lacks
          // reviews/trailer coverage today.
          retryAt = deferEvidenceCandidate(job,message);
        }
        await saveState(state);
        const alternative = await discoverCandidate(state);
        if (alternative) {
          const queued = enqueue(state,alternative).job;
          await saveState(state);
          return {
            action: failure.kind === "candidate-quality" ? "candidate-quality-rejected-next-queued" : "candidate-evidence-deferred-next-queued",
            newArticleCreated:false,
            key:failedKey,
            nextKey:queued.key,
            retryAt,
            reason:message
          };
        }
        return {
          action: failure.kind === "candidate-quality" ? "candidate-quality-rejected-no-alternative" : "candidate-evidence-deferred-no-alternative",
          newArticleCreated:false,
          key:failedKey,
          retryAt,
          reason:message
        };
      }
      const hasValidatedDraft = failure.kind === "provider-deferred" && error.article && error.editorialReview?.skipped;
      if (hasValidatedDraft) {
        job.article = error.article;
        job.provider = error.provider || null;
        job.tokens = Number(error.tokens)||0;
        job.editorialReview = error.editorialReview;
      }
      const resumeStatus = hasValidatedDraft ? "ready" : ["researching","writing"].includes(job.status) ? "queued" : job.status === "reviewing" ? "ready" : job.status === "publishing" ? "ready" : job.status;
      job.attempts = (job.attempts||0)+1;
      job.lastError = message;
      const retryDelay = resumeStatus === "verifying" ? 10*60*1000 : Math.min(24,Math.pow(2,job.attempts-1))*60*60*1000;
      const retryAt = new Date(Date.now()+retryDelay).toISOString();
      transition(job,"waiting",{resumeStatus,nextAttemptAt:retryAt,lastError:message});
      await saveState(state);
      if (failure.kind === "provider-deferred") {
        return { action:"provider-deferred", newArticleCreated:false, key:job.key, reason:message, retryAt };
      }
    }
    await saveState(state);
    throw error;
  }
});
console.log("VibeCritic Publishing V3:",JSON.stringify(result));
if (process.env.GITHUB_OUTPUT) {
  await fs.appendFile(process.env.GITHUB_OUTPUT,
    "action=" + String(result.action || "unknown").replace(/[\\r\\n]/g," ") + "\\n" +
    "new_article_created=" + (result.newArticleCreated === true ? "true" : "false") + "\\n" +
    "article_url=" + String(result.url || "").replace(/[\\r\\n]/g," ") + "\\n"
  );
}
if (process.env.GITHUB_STEP_SUMMARY) {
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,"## VibeCritic Publishing V3\n- Result: "+result.action+"\n- New article created in this run: "+(result.newArticleCreated ? "yes" : "no")+"\n- Article: "+(result.url||"—")+"\n- Next candidate: "+(result.nextKey||"—")+"\n- Evidence recheck: "+(result.retryAt||"—")+"\n");
}
