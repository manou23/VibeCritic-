import assert from "node:assert/strict";
import { isRelevantReviewCandidate } from "./review-source-relevance.mjs";

const candidate = title => ({title,description:"Review and critic verdict",publisher:"Example"});
assert.equal(isRelevantReviewCandidate(candidate("Trinity review: Netflix series examined"),"Trinity","series"),true);
assert.equal(isRelevantReviewCandidate(candidate("Review: Trinity — a new TV series"),"Trinity","series"),true);
assert.equal(isRelevantReviewCandidate(candidate("Blade: Trinity review"),"Trinity","series"),false);
assert.equal(isRelevantReviewCandidate(candidate("Trinity Mirror review of its annual results"),"Trinity","series"),false);
assert.equal(isRelevantReviewCandidate(candidate("A review of Trinity Mirror"),"Trinity","series"),false);
assert.equal(isRelevantReviewCandidate(candidate("Final Fantasy VII Rebirth review"),"Final Fantasy VII Rebirth","game"),true);
assert.equal(isRelevantReviewCandidate(candidate("Review: The Last of Us season 2"),"The Last of Us","series"),true);
assert.equal(isRelevantReviewCandidate(candidate("Review: Last of Us — unrelated phrase"),"The Last of Us","series"),false);
assert.equal(isRelevantReviewCandidate(candidate("Trinity review"),"Trinity","series"),false);
console.log("Review source title-matching tests passed.");
