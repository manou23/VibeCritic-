import assert from 'node:assert/strict';
import { resolveNewsCategory } from './news-category.mjs';

assert.equal(resolveNewsCategory('https://www.hollywoodreporter.com/movies/movie-features/example/'), 'movies');
assert.equal(resolveNewsCategory('https://www.hollywoodreporter.com/tv/tv-news/example/'), 'series');
assert.equal(resolveNewsCategory('https://variety.com/v/gaming/example/'), 'games');
assert.equal(resolveNewsCategory('https://deadline.com/2026/12/example/'), 'industry');
assert.equal(resolveNewsCategory('https://example.com/unknown/'), 'industry');
assert.equal(resolveNewsCategory('not-a-url', 'games'), 'games');

console.log('[news] Category classification tests passed.');
