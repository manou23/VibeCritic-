const TRUSTED_OFFICIAL_CHANNELS = new Set([
  "netflix", "netflix india", "netflix anime", "netflix uk ireland",
  "prime video", "prime video india", "apple tv", "hbo", "max", "disney",
  "marvel entertainment", "warner bros pictures", "universal pictures",
  "sony pictures entertainment", "paramount pictures", "lionsgate movies", "a24",
  "playstation", "xbox", "nintendo", "nintendo of america", "rockstar games",
  "ubisoft", "electronic arts", "ea", "bethesda softworks",
  "bandai namco entertainment", "capcom", "sega", "cd projekt red",
  "riot games", "blizzard entertainment", "fromsoftware", "square enix"
]);

const normalize = value => String(value || "").toLowerCase().normalize("NFKD")
  .replace(/\\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/\\s+/g, " ");

export function isTrustedOfficialTrailerChannel(channelTitle) {
  return TRUSTED_OFFICIAL_CHANNELS.has(normalize(channelTitle));
}
