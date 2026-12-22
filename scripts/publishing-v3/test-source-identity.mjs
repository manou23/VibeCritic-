import assert from "node:assert/strict";
import { matchesReviewIdentity, matchesShortTitleHeadline } from "./sources.mjs";

const releaseDate = "2024-01-01";
const unrelatedFranchiseReview = {
  title: "Banana Rumble Review: A Bright but Uneven Adventure",
  description: "A review of Super Monkey Ball Banana Rumble, released in 2024.",
  publishedAt: "2024-06-01"
};
const exactWorkReview = {
  title: "Banana Review: A Minimalist Idle Game",
  description: "A critical review of Banana, the 2024 incremental game.",
  publishedAt: "2024-06-01"
};

assert.equal(matchesReviewIdentity(unrelatedFranchiseReview,"Banana","game",releaseDate),false,
  "A longer franchise title must not be treated as the one-word work title");
assert.equal(matchesReviewIdentity(exactWorkReview,"Banana","game",releaseDate),true,
  "An exact short-title review headline should remain eligible");
assert.equal(matchesShortTitleHeadline("Banana Rumble Official Trailer","Banana",{kind:"trailer"}),false,
  "An unrelated sequel trailer must not match a one-word title");
assert.equal(matchesShortTitleHeadline("Banana Official Trailer","Banana",{kind:"trailer"}),true,
  "An exact official trailer headline should remain eligible");
assert.equal(matchesShortTitleHeadline("Banana Rumble Review","Banana",{kind:"review"}),false,
  "A franchise subtitle must not pass the short-title review guard");

console.log("V3 short-title identity tests passed.");
