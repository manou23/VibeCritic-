const FEEDS = [
  { name: 'IGN', url: 'https://feeds.feedburner.com/ign/news', hosts: ['ign.com'], category: 'متنوع' },
  { name: 'Variety — أفلام', url: 'https://variety.com/v/film/feed/', hosts: ['variety.com'], category: 'أفلام' },
  { name: 'Variety — تلفزيون', url: 'https://variety.com/v/tv/feed/', hosts: ['variety.com'], category: 'مسلسلات' },
  { name: 'GameSpot', url: 'https://www.gamespot.com/feeds/news/', hosts: ['gamespot.com'], category: 'ألعاب' },
  { name: 'PC Gamer', url: 'https://www.pcgamer.com/feeds.xml', hosts: ['pcgamer.com'], category: 'ألعاب' },
  { name: 'Rock Paper Shotgun', url: 'https://www.rockpapershotgun.com/feed', hosts: ['rockpapershotgun.com'], category: 'ألعاب' },
];

function decodeXml(value = '') {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function tagValue(xml, names) {
  for (const name of names) {
    const escaped = name.replace(':', '\\:');
    const match = xml.match(new RegExp('<' + escaped + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + escaped + '\\s*>', 'i'));
    if (match) return decodeXml(match[1].replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim());
  }
  return '';
}

function safeArticleUrl(raw, hosts) {
  try {
    const parsed = new URL(decodeXml(raw.trim()));
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    return hosts.some((domain) => host === domain || host.endsWith('.' + domain)) ? parsed.href : '';
  } catch { return ''; }
}

export function parseNewsFeed(xml, source, now = Date.now()) {
  const blocks = [...xml.matchAll(/<(item|entry)\\b[^>]*>([\\s\\S]*?)<\\/\\1>/gi)].map((match) => match[2]);
  const cutoff = now - 21 * 24 * 60 * 60 * 1000;
  return blocks.map((block) => {
    const title = tagValue(block, ['title']);
    const rawLink = tagValue(block, ['link']);
    const atomLink = block.match(/<link\\b[^>]*href=["']([^"']+)["'][^>]*\\/?\\s*>/i)?.[1] || '';
    const link = safeArticleUrl(rawLink || atomLink, source.hosts);
    const dateText = tagValue(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const publishedAt = Date.parse(dateText);
    const description = tagValue(block, ['description', 'summary', 'content:encoded']);
    const summary = description.replace(/<[^>]*>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 220);
    if (!title || !link || !Number.isFinite(publishedAt) || publishedAt > now + 5 * 60 * 1000 || publishedAt < cutoff) return null;
    return { title: title.slice(0, 180), url: link, publishedAt: new Date(publishedAt).toISOString(), summary, source: source.name, category: source.category };
  }).filter(Boolean);
}

export async function getVerifiedNews({ fetchImpl = fetch, now = Date.now(), timeoutMs = 4500 } = {}) {
  const results = await Promise.all(FEEDS.map(async (source) => {
    try {
      const response = await fetchImpl(source.url, {
        headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return [];
      const xml = await response.text();
      return parseNewsFeed(xml, source, now);
    } catch { return []; }
  }));
  const seen = new Set();
  return results.flat().filter((item) => {
    const key = item.url.split('#')[0].replace(/\\/$/, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 40);
}

export const NEWS_FEED_SOURCES = FEEDS.map(({ name, url }) => ({ name, url }));
