const decodeEntities = (value = '') => value
  .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

const attributesFrom = (tag) => {
  const attributes = {};
  const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of tag.matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
};

const metaContent = (html, key, attribute = 'property') => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes = attributesFrom(tag);
    if ((attributes[attribute] ?? '').toLowerCase() !== key.toLowerCase()) continue;
    const value = decodeEntities(attributes.content ?? '').trim();
    if (value) return value;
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
  if (rawImage) {
    try {
      const parsed = new URL(rawImage, pageUrl || undefined);
      if (parsed.protocol === 'https:') image = parsed.href;
    } catch {}
  }
  return { summary: summary.replace(/\s+/g, ' ').slice(0, 360), image };
}
