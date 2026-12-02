import assert from "node:assert/strict";
import { buildV3EditorialDesk, formatV3EditorialDeskContext } from "./editorial-desk.mjs";

const game = buildV3EditorialDesk({
  title: "Test Game",
  type: "game",
  sourceId: "game:1",
  releaseDate: "2026-01-01",
  collectedAt: "2026-12-02T00:00:00.000Z",
  reviewReadiness: "review",
  overview: "A sufficiently detailed official description of a fictional game that provides enough context for editorial framing without claiming anything about its actual quality or performance.",
  genres: ["Adventure", "Action"],
  platforms: ["PC", "PlayStation 5"],
  developers: ["Studio One"],
  editorialReviewSources: 2,
  researchSummary: { distinctReviewPublishers: ["reviewer-one.example", "reviewer-two.example"] },
  sources: []
});
assert.equal(game.workType, "game");
assert.ok(game.specialistSkills.selected.some(skill => skill.id === "game-systems"));
assert.ok(game.reasoning.eligible);
assert.equal(game.criticalQuestions.workType, "game");
assert.ok(game.criticalQuestions.questions.some(question => question.id === "technical-performance"));
assert.equal(game.sourceDiscipline.independentReviewCount, 2);
assert.equal(game.sourceDiscipline.distinctReviewPublishers.length, 2);
assert.equal(game.sourceDiscipline.criticalClaimsArePrevalidated, false);

const film = buildV3EditorialDesk({
  title: "Test Film",
  type: "movie",
  releaseDate: "2026-01-01",
  collectedAt: "2026-12-02T00:00:00.000Z",
  reviewReadiness: "review",
  overview: "A sufficiently detailed official description of a fictional film that provides enough context for editorial framing without claiming anything about its actual quality.",
  genres: ["Drama"],
  cast: ["Actor One", "Actor Two", "Actor Three"]
});
assert.equal(film.workType, "movie");
assert.ok(film.specialistSkills.selected.some(skill => skill.id === "acting-character"));
assert.ok(film.criticalQuestions.questions.some(question => question.id === "screenplay"));

const context = formatV3EditorialDeskContext(game);
assert.match(context, /غرفة التحرير المتخصصة/);
assert.match(context, /لا تمنح درجة لمحور فني/);
assert.match(context, /لا تحول الأسئلة غير المجابة/);

const preview = buildV3EditorialDesk({
  title: "Upcoming Series",
  type: "series",
  releaseDate: "2027-01-01",
  collectedAt: "2026-12-02T00:00:00.000Z",
  reviewReadiness: "preview",
  overview: "A sufficiently detailed official announcement for a fictional upcoming television series.",
  genres: ["Drama"],
  cast: ["Actor One", "Actor Two", "Actor Three"],
  seasons: 1,
  episodes: 8
});
assert.equal(preview.criticalQuestions.mode, "preview");
console.log("V3 editorial desk integration tests passed");
