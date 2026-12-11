import assert from 'node:assert/strict';
import { findMatchingReview, normalizeReviewTitle } from './news-review-match.mjs';

const review = (id, title, type = 'movie', originalTitle) => ({
  id,
  data: { title, originalTitle, type, reviewMode: 'review' },
});

const dune = review('dune-part-two', 'Dune: Part Two', 'movie', 'Dune: Part Two');
const game = review('gta-vi', 'Grand Theft Auto VI', 'game');
const preview = { ...review('the-odyssey-preview', 'The Odyssey', 'movie'), data: { ...review('x', 'The Odyssey').data, reviewMode: 'preview' } };

assert.equal(normalizeReviewTitle('  DUNE:—Part Two! '), 'dune part two');
assert.equal(findMatchingReview({ title: 'Dune: Part Two', category: 'movies' }, [dune]), dune);
assert.equal(findMatchingReview({ title: 'Dune Part Two: The Film', category: 'movies' }, [dune]), null);
assert.equal(findMatchingReview({ title: 'Grand Theft Auto VI', category: 'games' }, [game]), game);
assert.equal(findMatchingReview({ title: 'Grand Theft Auto VI', category: 'movies' }, [game]), null);
assert.equal(findMatchingReview({ title: 'The Odyssey', category: 'movies' }, [preview]), null);
assert.equal(findMatchingReview({ title: 'Dune: Part Two', category: 'movies' }, [dune, review('duplicate', 'Dune: Part Two')]), null);
assert.equal(findMatchingReview({ title: 'Dune: Part Two', category: 'industry' }, [dune]), null);
assert.equal(findMatchingReview({ title: 'Dune: Part Two' }, [dune]), null);

console.log('[news] Exact review-link matching tests passed.');
