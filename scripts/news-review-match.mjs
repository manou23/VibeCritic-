const CATEGORY_TYPE = {
  games: 'game',
  movies: 'movie',
  series: 'series',
};

export function normalizeReviewTitle(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[‘’“”"'\`]/g, '')
    .replace(/[–—-]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Link only an exact, normalized title match with a compatible content type.
 * Ambiguous matches are intentionally rejected.
 */
export function findMatchingReview(newsItem, reviews) {
  const newsTitle = normalizeReviewTitle(newsItem?.title);
  const expectedType = CATEGORY_TYPE[newsItem?.category];
  if (!newsTitle || !expectedType || !Array.isArray(reviews)) return null;

  const matches = reviews.filter((review) => {
    if (review?.data?.type !== expectedType) return false;
    if (review?.data?.reviewMode !== 'review') return false;
    return [review.data.title, review.data.originalTitle]
      .some((title) => normalizeReviewTitle(title) === newsTitle);
  });

  return matches.length === 1 ? matches[0] : null;
}
