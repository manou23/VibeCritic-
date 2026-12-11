const WORK_SIGNALS = [
  /\bvideo games?\b/i, /\bgames?\b/i, /\bgaming\b/i, /\bgameplay\b/i,
  /\bplaystation\b/i, /\bxbox\b/i, /\bnintendo\b/i, /\bswitch\s*2?\b/i,
  /\bsteam\b/i, /\bdlc\b/i, /\bexpansion\b/i, /\bconsole\b/i,
  /\bmovies?\b/i, /\bfilms?\b/i, /\bcinema\b/i, /\bbox office\b/i,
  /\bactors?\b/i, /\bactresses\b/i, /\bcast\b/i, /\bdirectors?\b/i,
  /\bfilmmakers?\b/i, /\bstars?\b/i, /\bcasting\b/i, /\bproduction\b/i, /\bpremiere\b/i,
  /\bseries\b/i, /\bseasons?\b/i, /\bepisodes?\b/i, /\btelevision\b/i,
  /\btv show\b/i, /\bstreaming series\b/i, /\btrailer\b/i,
  /\bsoundtracks?\b/i, /\bfilm score\b/i, /\bcomposer\b/i,
  /\banime\b/i, /\bmanga\b/i, /\bsequel\b/i, /\bremake\b/i,
  /\badaptation\b/i, /\bshowrunner\b/i, /\bscript\b/i, /\bscreenplay\b/i,
  /\bstudio\b/i, /\bdistributor\b/i,
];

const SPORTS_ONLY = /\b(fifa|world cup|football|soccer|sports? rights|nfl|nba|olympics)\b/i;
const NON_ENTERTAINMENT = /\b(election|campaign|parliament|congress|presidential|political|politics|government|tech billionaire|technology ceo|anthropic ceo)\b/i;

export function isRelevantNews(item) {
  const text = [item?.title, item?.summary].filter(Boolean).join(' ');
  if (!text.trim()) return false;

  const hasWorkSignal = WORK_SIGNALS.some((pattern) => pattern.test(text));
  if (!hasWorkSignal) return false;

  // Sports-rights and political/technology personality stories are not
  // entertainment coverage unless the article also concerns a specific work.
  const hasSpecificWork = /\b(video game|gameplay|movie|film|series|season|episode|trailer|soundtrack|box office|premiere|sequel|remake|adaptation|anime|manga)\b/i.test(text);
  if (SPORTS_ONLY.test(text) && !hasSpecificWork) return false;
  if (NON_ENTERTAINMENT.test(text) && !hasSpecificWork) return false;

  return true;
}
