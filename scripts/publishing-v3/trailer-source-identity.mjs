const TRUSTED_RIGHTS_HOLDER_CHANNELS = [
  "netflix", "prime video", "amazon mgm studios", "hbo", "max", "disney",
  "marvel entertainment", "star wars", "warner bros", "sony pictures",
  "universal pictures", "paramount pictures", "lionsgate", "apple tv", "a24",
  "focus features", "bbc", "fx networks", "hulu", "peacock", "crunchyroll",
  "nintendo", "playstation", "xbox", "ubisoft", "electronic arts", "ea games",
  "rockstar games", "bethesda", "square enix", "konami", "sega", "riot games",
  "blizzard entertainment", "activision", "cd projekt red", "fromsoftware", "capcom"
];

const normalize = value => String(value || "").toLocaleLowerCase("en")
  .normalize("NFKD").replace(/\p{M}/gu, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");

export function isTrustedOfficialTrailerChannel(channel) {
  const value = normalize(channel);
  if (!value) return false;
  return TRUSTED_RIGHTS_HOLDER_CHANNELS.some(name => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(^| )" + escaped + "( |$)", "i").test(value);
  });
}
