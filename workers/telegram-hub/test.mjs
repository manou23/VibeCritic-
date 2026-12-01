import assert from 'node:assert/strict';
import { parseRssItems, buildReviewMessage, escapeHtml } from './src/index.js';

const xml = `<?xml version="1.0"?>
<rss><channel>
  <item><title>مراجعة GTA VI — مراجعة VibeCritic</title><link>https://vibecritic.pages.dev/reviews/game-gta-vi/</link><description>قصة &amp; عالم مفتوح</description><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate></item>
  <item><title>Movie Test</title><link>https://vibecritic.pages.dev/reviews/movie-test/</link><description><![CDATA[وصف تجريبي]]></description><pubDate>Tue, 01 Dec 2026 11:00:00 GMT</pubDate></item>
</channel></rss>`;

const items = parseRssItems(xml);
assert.equal(items.length, 2);
assert.equal(items[0].description, 'قصة & عالم مفتوح');
assert.equal(items[1].description, 'وصف تجريبي');
assert.ok(items[0].timestamp < items[1].timestamp);
assert.match(buildReviewMessage(items[0]), /GTA VI/);
assert.match(buildReviewMessage(items[0]), /اقرأ المراجعة/);
assert.equal(escapeHtml('<script>'), '&lt;script&gt;');
console.log('Telegram hub tests passed.');
