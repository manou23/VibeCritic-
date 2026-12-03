import { buildSpecialistSkillContext } from "../specialist-skills.mjs";

/**
 * Reuse VibeCritic's existing type-specific editorial skills inside V3.
 * Only catalog facts already collected by V3 are passed through; unavailable
 * skills remain deferred and must never be presented as evidence.
 */
export function buildSpecialistEditorialContext(evidence) {
  if (!evidence || evidence.reviewReadiness !== "review") return "";
  const context = buildSpecialistSkillContext({
    type: evidence.type,
    description: evidence.overview || "",
    genres: evidence.genres || [],
    platforms: evidence.platforms || [],
    metadata: {
      cast: evidence.cast || [],
      runtime: evidence.runtime || null,
      seasons: evidence.seasons || null,
      episodes: evidence.episodes || null,
      episodeRuntime: evidence.episodeRuntime || []
    }
  }, { limit: 3 });
  return context.context || "";
}
