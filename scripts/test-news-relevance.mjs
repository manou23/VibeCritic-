import assert from 'node:assert/strict';
import { isRelevantNews } from './news-relevance.mjs';

const cases = [
  [{ title: 'From wraps production on fifth and final season', category: 'series' }, true],
  [{ title: 'Stephan James to star in Molepeople from Blumhouse', category: 'movies' }, true],
  [{ title: 'The Odyssey score built with bronze gongs and an ancient flute', summary: 'Composer Ludwig Göransson discusses the film score' }, true],
  [{ title: 'Post Malone developing strategy video game', category: 'games' }, true],
  [{ title: 'Inside ARK: Survival Ascended and its 2026 update', summary: 'New gameplay features' }, true],
  [{ title: 'J.K. Rowling will not attend HBO Harry Potter series premiere', category: 'series' }, true],
  [{ title: 'Anthropic CEO dislikes SNL impression; tech billionaires and media portrayal' }, false],
  [{ title: 'Alec Baldwin says Donald Trump left Americans spiritually exhausted' }, false],
  [{ title: 'Netflix lands FIFA World Cup streaming rights' }, false],
  [{ title: 'Elevate Entertainment signs filmmaker Gregory Kasunich' }, true],
  [{ title: 'An unrelated article with no entertainment context' }, false],
  [{ title: '', summary: '' }, false],
];

for (const [item, expected] of cases) {
  assert.equal(isRelevantNews(item), expected, item.title || '(empty item)');
}

console.log('[news] Relevance filtering tests passed.');
