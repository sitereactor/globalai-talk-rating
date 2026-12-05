'use strict';

function isValidScore(score) {
  return Number.isInteger(score) && score >= 1 && score <= 5;
}

function upsertRating(db, reviewerId, talkId, score) {
  if (!isValidScore(score)) throw new RangeError('Score must be an integer from 1 to 5');
  db.prepare(`
    INSERT INTO ratings (reviewer_id, talk_id, score) VALUES (?, ?, ?)
    ON CONFLICT (reviewer_id, talk_id)
    DO UPDATE SET score = excluded.score, updated_at = datetime('now')`).run(reviewerId, talkId, score);
}

/**
 * Position of the next unrated talk after `fromPos`, wrapping around.
 * With `includeCurrent`, `fromPos` itself is checked last. Returns null if none.
 */
function nextUnrated(talks, fromPos, { includeCurrent = false } = {}) {
  const n = talks.length;
  if (n === 0) return null;
  const start = Math.min(Math.max(fromPos, 0), n);
  const steps = includeCurrent ? n : n - 1;
  for (let k = 1; k <= steps; k++) {
    const idx = (start - 1 + k) % n; // index of position start + k
    if (talks[idx].score == null) return talks[idx].pos;
  }
  return null;
}

/** Position of the first unrated talk, or null when everything is rated. */
function firstUnrated(talks) {
  const t = talks.find((x) => x.score == null);
  return t ? t.pos : null;
}

module.exports = { isValidScore, upsertRating, nextUnrated, firstUnrated };
