const STOP = new Set(["the","a","an","of","and","for","to"]);
const normalize = value => String(value || "").toLocaleLowerCase("en")
  .normalize("NFKD").replace(/\\p{M}/gu,"")
  .replace(/[^\\p{L}\\p{N}]+/gu," ").trim().replace(/\\s+/g," ");
const tokens = value => normalize(value).split(" ").filter(Boolean);

export function isRelevantReviewCandidate(item, workTitle, workType) {
  const expected = tokens(workTitle);
  const headline = tokens(item?.title);
  if (!expected.length || !headline.length) return false;

  // Require the complete title as a contiguous phrase in the RSS headline.
  // A token appearing only in the description is not sufficient evidence.
  let phraseIndex = -1;
  for (let i = 0; i <= headline.length - expected.length; i++) {
    if (expected.every((token,j) => headline[i+j] === token)) {
      phraseIndex = i;
      break;
    }
  }
  if (phraseIndex < 0) return false;

  // A one-word title is highly collision-prone ("Trinity" vs "Blade: Trinity").
  // Only accept a title-led headline, optionally preceded by a generic review
  // prefix, and reject another named work/person immediately before or after it.
  if (expected.length === 1) {
    const prefix = headline.slice(0,phraseIndex);
    const suffix = headline.slice(phraseIndex+1);
    if (prefix.some(word => !["review","reviews","critique","critic"].includes(word))) return false;
    const allowedSuffix = new Set(["review","reviews","critique","critic","tv","series","film","movie","game","video","season","premiere","2024","2025","2026","2027"]);
    if (suffix.length && !allowedSuffix.has(suffix[0]) && !["review","reviews","critique","critic"].includes(suffix[0])) return false;
  }

  const typeWords = {
    game:["game","games","gaming","video","videogame"],
    movie:["film","movie","cinema"],
    series:["series","show","tv","television"]
  }[workType] || [];
  const headlineText = headline.join(" ");
  const typeSignal = typeWords.some(word => headline.includes(word));
  // Multi-word titles are sufficiently discriminative; single-word titles
  // must also carry a matching medium signal to avoid unrelated homonyms.
  return expected.length > 1 || typeSignal;
}
