const CATEGORY_PATHS = [
  { category: 'games', pattern: /\/(?:gaming|games)\//i },
  { category: 'movies', pattern: /\/(?:movies?|films?|film|box-office)\//i },
  { category: 'series', pattern: /\/(?:tv|television|streaming)\//i },
];

export function resolveNewsCategory(rawUrl, fallback = 'industry') {
  try {
    const pathname = new URL(rawUrl).pathname;
    return CATEGORY_PATHS.find(({ pattern }) => pattern.test(pathname))?.category ?? fallback;
  } catch {
    return fallback;
  }
}
