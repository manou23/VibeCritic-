const decodeEntities = (value = '') => value
  .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

const metaContent = (html, key, attribute = 'property') => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagPattern = /<meta\b[^>]*>/gi;
  for (const tag of html.match(tagPattern) ?? []) {
    const keyMatch = new RegExp('(?:^|\\s)' + attribute + '\\s*=\\s*["\\']' + escaped + '["\\']', 'i').test(tag);
    if (!keyMatch) continue;
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const value = content?.[1] ?? content?.[2] ?? content?.[3] ?? '';
    if (value.trim()) return decodeEntities(value.trim());
  }
  return '';
};

export function extractArticleMetadata(html = '', pageUrl = '') {
  const summary = metaContent(html, 'og:description')
    || metaContent(html, 'description', 'name')
    || metaContent(html, 'twitter:description', 'name')
    || metaContent(html, 'twitter:description');
  const rawImage = metaContent(html, 'og:image')
    || metaContent(html, 'twitter:image', 'name')
    || metaContent(html, 'twitter:image');
  let image = '';
  try {
    const parsed = new URL(rawImage, pageUrl);
    if (parsed.protocol === 'https:') image = parsed.href;
  } catch {}
  return { summary: summary.replace(/\\s+/g, ' ').slice(0, 360), image };
}
