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


const ENCYCLOPEDIA_MEDIUM_TERMS = {
  game: ["video game", "video games", "gameplay", "game developer", "gaming"],
  movie: ["film", "movie", "feature film", "motion picture", "cinema"],
  series: ["television series", "tv series", "web series", "television show", "streaming series", "miniseries"]
};

export function isEncyclopediaTextAboutWork(extract, workTitle, workType, identityHints = []) {
  const body = normalize(extract);
  const title = tokens(workTitle);
  const text = tokens(body);
  if (!body || !title.length || !containsPhrase(text, title)) return false;
  const mediumTerms = ENCYCLOPEDIA_MEDIUM_TERMS[workType] || [];
  if (!mediumTerms.some(term => containsPhrase(text, tokens(term)))) return false;

  // Same-title collisions are common for short titles. Require a second,
  // independently supplied identity clue (cast, creator, network or studio).
  if (title.length === 1) {
    const hints = (Array.isArray(identityHints) ? identityHints : [identityHints])
      .map(value => tokens(value)).filter(value => value.length);
    if (!hints.some(hint => containsPhrase(text, hint))) return false;
  }
  return true;
}
