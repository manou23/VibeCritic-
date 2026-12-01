import { scoreBandFor, calculateWeightedReviewScore } from './scoring-rubric.mjs';

import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('src/content/reviews');
const files = (await fs.readdir(root)).filter(name => name.endsWith('.md')).sort();
const failures = [];
const seenWorks = new Map();
const normalizeWorkTitle = value => String(value || '')
  .toLocaleLowerCase('ar')
  .normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .replace(/[أإآٱ]/g, 'ا')
  .replace(/ة/g, 'ه')
  .replace(/ى/g, 'ي')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .replace(/\s+/g, ' ');

for (const file of files) {
  const fullPath = path.join(root, file);
  const content = await fs.readFile(fullPath, 'utf8');
  const match = content.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/);
  if (!match) {
    failures.push(file + ': YAML frontmatter is missing or malformed');
    continue;
  }

  const frontmatter = match[1];
  const body = match[2] || '';
  const readField = key => {
    const line = frontmatter.split(/\r?\n/).find(item => item.startsWith(key + ':'));
    return line ? line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '') : '';
  };
  const workTitle = normalizeWorkTitle(readField('originalTitle') || readField('title'));
  const workType = readField('type').toLowerCase();
  const releaseDate = readField('releaseDate');
  if (workTitle && workType && releaseDate) {
    const workKey = [workType, workTitle, releaseDate].join('|');
    const previous = seenWorks.get(workKey);
    if (previous) {
      failures.push(file + ': duplicate review for the same work (' + previous + '); keep one canonical article and redirect the other URL');
    } else {
      seenWorks.set(workKey, file);
    }
  }
  const sourceIds = ['sourceId','rawgSourceId','tmdbSourceId','tmdbId']
    .map(key => readField(key))
    .filter(Boolean)
    .map(id => /^(game|movie|series):/.test(id) ? id : (['game','movie','series'].includes(workType) ? workType + ':' + id : id));
  for (const sourceId of sourceIds) {
    const sourceKey = 'source:' + sourceId;
    const previous = seenWorks.get(sourceKey);
    if (previous && previous !== file) failures.push(file + ': duplicate catalog identity (' + previous + '); keep one canonical article and redirect the other URL');
    else seenWorks.set(sourceKey,file);
  }
  const modeMatch = frontmatter.match(/^reviewMode:\s*(["']?)(review|audience|preview|limited)\1\s*$/m);
  const reviewMode = modeMatch?.[2] || 'review';
  if (frontmatter.match(/^reviewMode:/m) && !modeMatch) {
    failures.push(file + ': reviewMode must be review, audience, preview or limited');
    continue;
  }
  const allScoreFields = ['score', 'storyScore', 'visualsScore', 'soundScore', 'pacingScore'];
  if (reviewMode === 'audience') {
    const readField = key => {
      const line = frontmatter.split(/\r?\n/).find(item => item.startsWith(key + ':'));
      return line ? line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '') : '';
    };
    const sourceRating = Number(readField('sourceRating'));
    const sourceRatingScale = Number(readField('sourceRatingScale'));
    const sourceVoteCount = Number(readField('sourceVoteCount'));
    const sourceName = readField('sourceName');
    const retainedScores = allScoreFields.filter(field => frontmatter.split(/\r?\n/).some(line => line.startsWith(field + ':')));
    if (retainedScores.length) failures.push(file + ': audience review must not store VibeCritic editorial score metadata (' + retainedScores.join(', ') + ')');
    if (!Number.isFinite(sourceRating) || sourceRating <= 0 || !Number.isFinite(sourceRatingScale) || sourceRatingScale <= 0 || sourceRatingScale > 10 || sourceRating > sourceRatingScale) failures.push(file + ': audience review requires a valid sourceRating within sourceRatingScale (maximum scale 10)');
    if (!Number.isInteger(sourceVoteCount) || sourceVoteCount < 100) failures.push(file + ': audience review requires at least 100 verified source votes');
    if (!sourceName) failures.push(file + ': audience review requires a named rating source');
    if (!body.includes('ليست درجة تحريرية صادرة عن VibeCritic')) failures.push(file + ': audience review must clearly attribute its rating to the source, not VibeCritic');
    continue;
  }
  if (reviewMode !== 'review') {
    // URLs can contain date-like path segments such as /2026/10; they are not published ratings.
    const publicText = (frontmatter + '\n' + body).replace(/https?:\/\/\S+/gi, '');
    const prematureRating = /(?:^|[^0-9])[0-9]+(?:[.,][0-9]+)?\s*(?:\/\s*10|من\s*10)(?![0-9])/i;
    if (prematureRating.test(publicText)) failures.push(file + ': preview/limited page must not publish a numeric final rating');
    const retainedScores = allScoreFields.filter(field => new RegExp('^' + field + ':\\s*', 'm').test(frontmatter));
    if (retainedScores.length) failures.push(file + ': preview/limited page must not store numeric score metadata (' + retainedScores.join(', ') + ')');
    continue;
  }
  const scoreMatch = frontmatter.match(/^score:\s*(.*?)\s*$/m);
  if (!scoreMatch || !scoreMatch[1]) {
    failures.push(file + ': score is missing');
    continue;
  }

  const score = Number(scoreMatch[1].replace(/^['"]|['"]$/g, ''));
  if (!Number.isFinite(score) || score <= 0 || score > 10) {
    failures.push(file + ': score must be a number greater than 0 and at most 10 (found ' + scoreMatch[1] + ')');
    continue;
  }

  const scoreFields = ['storyScore', 'visualsScore', 'soundScore', 'pacingScore'];
  const presentFields = scoreFields.filter(field => new RegExp('^' + field + ':\\s*', 'm').test(frontmatter));
  if (presentFields.length !== scoreFields.length) {
    failures.push(file + ': every scored review must contain story, visuals, sound and pacing breakdowns');
  } else {
    const values = Object.fromEntries(scoreFields.map(field => {
      const value = Number(frontmatter.match(new RegExp('^' + field + ':\\s*([0-9]+(?:\\.[0-9]+)?)', 'm'))?.[1]);
      return [field, value];
    }));
    if (Object.values(values).some(value => !Number.isFinite(value) || value < 0 || value > 10)) {
      failures.push(file + ': score breakdown values must be between 0 and 10');
    } else {
      // Integer-scaled weights avoid floating-point half-step errors (for example 8.55 rounding down to 8.5).
      const calculated = calculateWeightedReviewScore({ story:values.storyScore, visuals:values.visualsScore, sound:values.soundScore, pacing:values.pacingScore });
      if (Math.abs(calculated - score) > 0.05) failures.push(file + ': final score does not match the fixed weighted breakdown (' + calculated + ' vs ' + score + ')');
      if (score >= 9 && Math.min(...Object.values(values)) < 8.5) failures.push(file + ': exceptional overall scores (9+) require every review dimension to reach at least 8.5');
      if (score >= 9.5 && (Object.values(values).filter(value => value >= 9.5).length < 3 || Math.min(...Object.values(values)) < 9)) failures.push(file + ': near-perfect overall scores (9.5+) require at least three dimensions at 9.5 and no dimension below 9');
    }
  }

  if (!scoreBandFor(score)) failures.push(file + ': score has no VibeCritic calibration band');

  const verdictMatch = frontmatter.match(/^verdict:\s*"(.*)"\s*$/m);
  if (verdictMatch) {
    const statedScores = [...verdictMatch[1].matchAll(/(\d+(?:[.,]\d+)?)\s*(?:\/\s*10|من\s*10)/g)]
      .map(item => Number(item[1].replace(',', '.')));
    if (statedScores.some(value => Math.abs(value - score) > 0.05)) {
      failures.push(file + ': verdict score (' + statedScores.join(', ') + ') does not match frontmatter score (' + score + ')');
    }
  }
}

if (failures.length) {
  console.error('Review score validation failed:');
  for (const failure of failures) console.error(' - ' + failure);
  process.exitCode = 1;
} else {
  console.log('Review score validation passed for ' + files.length + ' review files: all scores are present, greater than zero, at most 10, and consistent with verdict scores and fixed weighted sub-score calculations.');
}
