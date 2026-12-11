import assert from 'node:assert/strict';
import { parseNewsFeed, getVerifiedNews } from './news-feeds.mjs';

const now = Date.parse('2026-12-11T12:00:00Z');
const source = { name: 'Example', hosts: ['example.com'], category: 'ألعاب' };
const rss = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[خبر تجريبي &amp; جديد]]></title><link>https://www.example.com/news/1</link><pubDate>Fri, 11 Dec 2026 10:00:00 GMT</pubDate><description>ملخص الخبر</description></item>
<item><title>رابط غير موثوق</title><link>https://not-example.com/story</link><pubDate>Fri, 11 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>قديم</title><link>https://example.com/old</link><pubDate>Fri, 01 Jan 2020 10:00:00 GMT</pubDate></item>
</channel></rss>`;
const parsed = parseNewsFeed(rss, source, now);
assert.equal(parsed.length, 1);
assert.match(parsed[0].title, /خبر تجريبي/);
assert.equal(parsed[0].source, 'Example');

const atom = `<feed><entry><title>Atom headline</title><link href="https://example.com/atom"/><updated>2026-12-11T09:00:00Z</updated><summary>Atom summary</summary></entry></feed>`;
assert.equal(parseNewsFeed(atom, source, now).length, 1);

const mockFetch = async () => ({ ok: true, text: async () => rss });
const news = await getVerifiedNews({ fetchImpl: mockFetch, now });
assert.equal(news.length, 1);
assert.equal(news[0].url, 'https://www.example.com/news/1');
console.log('Verified news feed tests passed.');
