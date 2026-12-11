import assert from 'node:assert/strict';
import { extractArticleMetadata } from './news-metadata.mjs';

const html = `
<meta name="description" content="A publisher-written summary &amp; details.">
<meta property="og:image" content="/images/story.jpg">
`;
assert.deepEqual(extractArticleMetadata(html, 'https://example.com/story/'), {
  summary: 'A publisher-written summary & details.',
  image: 'https://example.com/images/story.jpg',
});
assert.equal(extractArticleMetadata('<meta property="og:description" content="A &quot;quoted&quot; summary">').summary, 'A "quoted" summary');
assert.equal(extractArticleMetadata('<meta property="og:image" content="http://insecure.test/image.jpg">', 'https://example.com/').image, '');
assert.equal(extractArticleMetadata('<html></html>', 'https://example.com/').summary, '');
assert.equal(extractArticleMetadata('<html></html>', 'https://example.com/story/').image, '');
assert.equal(extractArticleMetadata('<meta property="og:image" content="https://cdn.example.com/a.jpg">').image, 'https://cdn.example.com/a.jpg');

console.log('[news] Publisher metadata extraction tests passed.');
