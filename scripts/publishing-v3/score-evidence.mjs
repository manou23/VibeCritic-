const AXIS_TERMS = {
  story: ["story", "narrative", "writing", "script", "character", "plot", "screenplay", "dialogue", "storytelling"],
  visuals: ["visual", "cinematography", "animation", "graphics", "art direction", "camera", "effects", "production design"],
  sound: ["sound", "audio", "soundtrack", "score", "music", "mix", "sound design", "composer"],
  pacing: ["pacing", "pace", "rhythm", "runtime", "episode length", "editing", "tempo"]
};
const normalize = value => String(value || "").toLocaleLowerCase("en").normalize("NFKD")
  .replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
export function validateScoreEvidence(scoreEvidence, sources = []) {
  const issues = [];
  for (const axis of Object.keys(AXIS_TERMS)) {
    const entries = scoreEvidence?.[axis];
    if (!Array.isArray(entries) || !entries.length) { issues.push(axis + ": missing direct critical quotation"); continue; }
    const valid = entries.some(entry => {
      const quote = String(entry?.quote || "").trim(), sourceUrl = String(entry?.sourceUrl || "").trim();
      if (quote.length < 60 || quote.length > 350) return false;
      const source = sources.find(item => item?.kind === "independent-review" && item.url === sourceUrl);
      if (!source || !String(source.extract || "").trim()) return false;
      const nq = normalize(quote).replace(/\s/g, ""), ne = normalize(source.extract).replace(/\s/g, "");
      if (!nq || !ne.includes(nq)) return false;
      return AXIS_TERMS[axis].some(term => normalize(quote).includes(normalize(term)));
    });
    if (!valid) issues.push(axis + ": no verifiable source quotation about this axis");
  }
  return { ok: issues.length === 0, issues };
}
