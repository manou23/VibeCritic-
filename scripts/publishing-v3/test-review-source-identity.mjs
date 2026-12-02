import assert from "node:assert/strict";
import { isReviewTextAboutWork } from "./review-source-identity.mjs";

assert.equal(isReviewTextAboutWork("Netflix's Trinity is a seven-episode thriller series. This review examines its characters and story.", "Trinity", "series"), true);
assert.equal(isReviewTextAboutWork("Blade: Trinity is a 2004 superhero film starring Wesley Snipes. This film review discusses the action.", "Trinity", "series"), false);
assert.equal(isReviewTextAboutWork("Trinity Mirror reported its annual financial results. The company review covers revenue and strategy.", "Trinity", "series"), false);
assert.equal(isReviewTextAboutWork("Final Fantasy VII Rebirth is a role-playing game. This review discusses combat, exploration and character writing.", "Final Fantasy VII Rebirth", "game"), true);
assert.equal(isReviewTextAboutWork("A review of an unrelated role-playing game with no mention of the target title.", "Final Fantasy VII Rebirth", "game"), false);
import { isEncyclopediaTextAboutWork } from "./review-source-identity.mjs";


assert.equal(isEncyclopediaTextAboutWork(
  "Trinity is a television series starring Gugu Mbatha-Raw. The series follows a naval officer.",
  "Trinity", "series", ["Gugu Mbatha-Raw"]
), true);
assert.equal(isEncyclopediaTextAboutWork(
  "The Trinity is the Christian doctrine concerning the Father, Son and Holy Spirit.",
  "Trinity", "series", ["Gugu Mbatha-Raw"]
), false);
assert.equal(isEncyclopediaTextAboutWork(
  "Trinity is a television series about a naval officer.",
  "Trinity", "series", ["Gugu Mbatha-Raw"]
), false);

console.log("V3 review source identity tests passed.");
