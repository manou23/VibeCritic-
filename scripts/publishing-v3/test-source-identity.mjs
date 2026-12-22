import assert from "node:assert/strict";
import { matchesReviewIdentity, matchesShortTitleHeadline, isWikipediaWorkIdentity } from "./sources.mjs";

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
assert.equal(isWikipediaWorkIdentity("game","Banana is an edible fruit produced by several kinds of large herbaceous flowering plants."),false,
  "A generic encyclopedia page about the fruit must not support a game review");
assert.equal(isWikipediaWorkIdentity("game","Banana is a 2024 incremental video game."),true,
  "A matching video game encyclopedia summary remains eligible");
assert.equal(isWikipediaWorkIdentity("movie","Banana is a 2024 comedy film."),true,
  "A film encyclopedia summary remains eligible");
const silentNightRelease = "2025-11-13";
assert.equal(matchesReviewIdentity({
  title:"Silent Night, Deadly Night Review: Killer Santa Reboot",
  description:"A 2025 horror movie review.",
  publishedAt:"2025-12-11"
},"Silent Night","series",silentNightRelease),false,
  "A two-word series title must not match a longer film-franchise review headline");
assert.equal(matchesReviewIdentity({
  title:"Silent Night Review: A Chilling Polish Mystery",
  description:"A review of the 2025 television series Silent Night.",
  publishedAt:"2025-11-20"
},"Silent Night","series",silentNightRelease),true,
  "An exact two-word work review should remain eligible");
assert.equal(matchesShortTitleHeadline("Silent Night, Deadly Night Official Trailer","Silent Night",{kind:"trailer",releaseDate:silentNightRelease}),false,
  "A longer franchise trailer must not match a two-word title");
assert.equal(matchesShortTitleHeadline("Silent Night (2023) Official Trailer","Silent Night",{kind:"trailer",releaseDate:silentNightRelease}),false,
  "A trailer from a different release year must not match the candidate");
assert.equal(matchesShortTitleHeadline("Silent Night (2025) Official Trailer","Silent Night",{kind:"trailer",releaseDate:silentNightRelease}),true,
  "A matching-year official trailer should remain eligible");
assert.equal(matchesShortTitleHeadline("Silent Night Official Trailer","Silent Night",{kind:"trailer",releaseDate:silentNightRelease}),true,
  "An exact official trailer headline should remain eligible");

console.log("V3 short-title identity tests passed.");
