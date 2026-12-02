const normalize = value => String(value || "").toLocaleLowerCase("en")
  .normalize("NFKD").replace(/\p{M}/gu, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
const tokens = value => normalize(value).split(" ").filter(Boolean);

const MEDIUM_TERMS = {
  game: ["game", "games", "gameplay", "video game", "gaming", "player", "players", "playstation", "xbox", "steam", "nintendo"],
  movie: ["film", "movie", "cinema", "feature", "theatrical", "director", "cinematography"],
  series: ["series", "television", "tv", "episode", "episodes", "season", "seasons", "netflix", "streaming", "show", "miniseries"]
};

function containsPhrase(textTokens, phraseTokens) {
  if (!phraseTokens.length) return false;
  for (let i = 0; i <= textTokens.length - phraseTokens.length; i++) {
    if (phraseTokens.every((token, offset) => textTokens[i + offset] === token)) return true;
  }
  return false;
}

export function isReviewTextAboutWork(extract, workTitle, workType) {
  const body = normalize(extract);
  const title = tokens(workTitle);
  const text = tokens(body);
  if (!body || !title.length || !containsPhrase(text, title)) return false;
  if (title.length === 1) {
    if (title[0] === "trinity" && /\bblade\s+trinity\b/.test(body)) return false;
    const terms = MEDIUM_TERMS[workType] || [];
    if (!terms.some(term => containsPhrase(text, tokens(term)))) return false;
  }
  return true;
}
