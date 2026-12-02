const normalize = value => String(value || "").toLocaleLowerCase("en")
  .normalize("NFKD").replace(/\p{M}/gu, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
const tokens = value => normalize(value).split(" ").filter(Boolean);

export function isRelevantReviewCandidate(item, workTitle, workType) {
  const expected = tokens(workTitle);
  const headline = tokens(item?.title);
  if (!expected.length || !headline.length) return false;

  // Require the complete work title as a contiguous phrase in the RSS headline.
  let phraseIndex = -1;
  for (let i = 0; i <= headline.length - expected.length; i++) {
    if (expected.every((token, j) => headline[i + j] === token)) {
      phraseIndex = i;
      break;
    }
  }
  if (phraseIndex < 0) return false;

  // One-word titles are collision-prone (for example, "Trinity" and "Blade: Trinity").
  if (expected.length === 1) {
    const prefix = headline.slice(0, phraseIndex);
    const suffix = headline.slice(phraseIndex + 1);
    const reviewPrefixes = new Set(["review", "reviews", "critique", "critic"]);
    const allowedSuffix = new Set([
      "review", "reviews", "critique", "critic", "tv", "series",
      "film", "movie", "game", "video", "season", "premiere",
      "2024", "2025", "2026", "2027"
    ]);
    if (prefix.some(word => !reviewPrefixes.has(word))) return false;
    if (suffix.length && !allowedSuffix.has(suffix[0])) return false;
  }

  const typeWords = {
    game: ["game", "games", "gaming", "video", "videogame"],
    movie: ["film", "movie", "cinema"],
    series: ["series", "show", "tv", "television"]
  }[workType] || [];
  const hasMatchingMedium = typeWords.some(word => headline.includes(word));

  // Multi-word titles are more discriminative; one-word titles also need a medium signal.
  return expected.length > 1 || hasMatchingMedium;
}
