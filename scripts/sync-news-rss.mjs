import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolveNewsCategory } from './news-category.mjs';
import { extractArticleMetadata } from './news-metadata.mjs';
import { isRelevantNews } from './news-relevance.mjs';

const SOURCES = [
  { name: 'PlayStation Blog', url: 'https://blog.playstation.com/feed/', category: 'games', kind: 'official' },
  { name: 'Xbox Wire', url: 'https://news.xbox.com/en-us/feed/', category: 'games', kind: 'official' },
  { name: 'Nintendo Life', url: 'https://www.nintendolife.com/feeds/latest', category: 'games', kind: 'publisher' },
  { name: 'IGN', url: 'https://feeds.ign.com/ign/all', category: 'games', kind: 'publisher' },
  { name: 'Variety — Gaming', url: 'https://variety.com/v/gaming/feed/', category: 'games', kind: 'publisher' },
  { name: 'Variety — Film', url: 'https://variety.com/v/film/feed/', category: 'movies', kind: 'publisher' },
  { name: 'Variety — TV', url: 'https://variety.com/v/tv/feed/', category: 'series', kind: 'publisher' },
  { name: 'The Hollywood Reporter', url: 'https://www.hollywoodreporter.com/feed/', category: 'industry', kind: 'publisher' },
  { name: 'Deadline', url: 'https://deadline.com/feed/', category: 'industry', kind: 'publisher' },
];

const OUT = 'src/data/news.json';
const MAX_AGE_DAYS = 14;
const MAX_ITEMS = 120;
const decode = (s = '') => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
const plainText = (s = '') => decode(s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
const tag = (xml, name) => {
  const re = new RegExp('<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?' + name + '\\s*>', 'i');
  return re.exec(xml)?.[1] ?? '';
};
const attr = (xml, name) => { const double = new RegExp(name + '="([^"]+)"', 'i').exec(xml)?.[1]; const single = new RegExp(name + "='([^']+)'", 'i').exec(xml)?.[1]; return double ?? single ?? ''; };
const imageFrom = (item) => {
  const enclosure = /<(?:[\w.-]+:)?enclosure\b([^>]*)>/i.exec(item)?.[1] ?? '';
  const media = /<(?:media|itunes):(?:content|thumbnail)\b([^>]*)>/i.exec(item)?.[1] ?? '';
  const htmlImage = /<img\b[^>]*src=["']([^"']+)["']/i.exec(tag(item, 'description') + tag(item, 'encoded'))?.[1];
  const candidate = attr(enclosure, 'url') || attr(media, 'url') || htmlImage || '';
  try {
    const u = new URL(decode(candidate));
    return u.protocol === 'https:' ? u.href : '';
  } catch { return ''; }
};
const itemsFrom = (xml) => {
  const rss = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map(m => m[1]);
  if (rss.length) return rss;
  return [...xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].map(m => m[1]);
};
const canonical = (raw) => {
  try {
    const u = new URL(decode(raw));
    if (u.protocol !== 'https:' || !u.hostname.includes('.')) return '';
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(key)) u.searchParams.delete(key);
    return u.href;
  } catch { return ''; }
};
const cleanTitle = (s) => plainText(s).replace(/\s*[|—-]\s*(PlayStation\.Blog|Xbox Wire)$/i, '').slice(0, 220);
const now = Date.now();
const cutoff = now - MAX_AGE_DAYS * 86400000;
const collected = [];
const previousByUrl = new Map();
try {
  const previous = JSON.parse(await readFile(OUT, 'utf8'));
  if (Array.isArray(previous)) {
    for (const item of previous) {
      if (item?.url) previousByUrl.set(item.url.toLowerCase().replace(/\/$/, ''), item);
    }
  }
} catch {}

for (const source of SOURCES) {
  try {
    const response = await fetch(source.url, {
      headers: { 'user-agent': 'VibeCriticNewsBot/1.0 (+https://vibecritic.pages.dev/news/)', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const xml = await response.text();
    if (!/<(?:rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error('Response is not an RSS/Atom feed');
    let accepted = 0;
    for (const item of itemsFrom(xml)) {
      const title = cleanTitle(tag(item, 'title'));
      const linkNode = /<(?:[\w.-]+:)?link\b([^>]*)\/?>/i.exec(item);
      const link = canonical(attr(linkNode?.[1] ?? '', 'href') || plainText(tag(item, 'link')) || plainText(tag(item, 'guid')));
      const dateRaw = tag(item, 'pubDate') || tag(item, 'published') || tag(item, 'updated') || tag(item, 'date');
      const publishedAt = new Date(plainText(dateRaw));
      const rssSummary = plainText(tag(item, 'description') || tag(item, 'summary') || tag(item, 'encoded')).slice(0, 360);
      if (!isRelevantNews({ title, summary: rssSummary, category: source.category })) continue;
      if (!title || !link || !Number.isFinite(publishedAt.valueOf()) || publishedAt.valueOf() > now + 86400000 || publishedAt.valueOf() < cutoff) continue;
      const previous = previousByUrl.get(link.toLowerCase().replace(/\/$/, ''));
      collected.push({
        id: link, title, url: link, publishedAt: publishedAt.toISOString(),
        summary: rssSummary || previous?.summary || '',
        image: imageFrom(item) || previous?.image || '',
        source: source.name, category: resolveNewsCategory(link, source.category), sourceType: source.kind,
      });
      accepted++;
    }
    console.log('[news] ' + source.name + ': ' + accepted + ' items');
  } catch (error) {
    console.warn('[news] Source skipped: ' + source.name + ' — ' + error.message);
  }
}

// Fill missing excerpts and artwork only from publisher-authored page metadata.
const needsMetadata = collected
  .filter(item => !item.summary || !item.image)
  .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  .slice(0, 18);
let metadataCursor = 0;
const enrichWorker = async () => {
  while (metadataCursor < needsMetadata.length) {
    const item = needsMetadata[metadataCursor++];
    try {
      const page = await fetch(item.url, {
        headers: { 'user-agent': 'VibeCriticNewsBot/1.0 (+https://vibecritic.pages.dev/news/)', accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(7000),
        redirect: 'manual',
      });
      if (!page.ok || !/text\/html|application\/xhtml\+xml/i.test(page.headers.get('content-type') ?? '')) continue;
      const finalUrl = new URL(page.url);
      const originalUrl = new URL(item.url);
      if (finalUrl.hostname !== originalUrl.hostname && !finalUrl.hostname.endsWith('.' + originalUrl.hostname)) continue;
      const html = (await page.text()).slice(0, 500_000);
      const metadata = extractArticleMetadata(html, page.url || item.url);
      if (!item.summary && metadata.summary) item.summary = metadata.summary;
      if (!item.image && metadata.image) item.image = metadata.image;
    } catch (error) {
      console.warn('[news] Metadata unavailable for ' + item.url + ' — ' + error.message);
    }
  }
};
await Promise.all(Array.from({ length: Math.min(4, needsMetadata.length) }, enrichWorker));
console.log('[news] Enriched metadata for up to ' + needsMetadata.length + ' recent articles.');

const unique = new Map();
for (const item of collected.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))) {
  const key = item.url.toLowerCase().replace(/\/$/, '');
  if (!unique.has(key)) unique.set(key, item);
}
const result = [...unique.values()].slice(0, MAX_ITEMS);
if (!result.length) {
  try {
    const previous = JSON.parse(await readFile(OUT, 'utf8'));
    if (Array.isArray(previous) && previous.length) {
      console.error('[news] No feeds returned usable recent items; preserving existing news file.');
      process.exit(0);
    }
  } catch {}
}
await mkdir('src/data', { recursive: true });
await writeFile(OUT, JSON.stringify(result, null, 2) + '\n');
console.log('[news] Wrote ' + result.length + ' unique items to ' + OUT);
