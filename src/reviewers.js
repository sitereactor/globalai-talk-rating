'use strict';

const crypto = require('node:crypto');
const { transaction } = require('./db');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}

function isValidEmail(email) {
  return email.length <= 254 && EMAIL_RE.test(email);
}

function getById(db, id) {
  return db.prepare('SELECT * FROM reviewers WHERE id = ?').get(id);
}

function getByEmail(db, email) {
  return db.prepare('SELECT * FROM reviewers WHERE email = ?').get(normalizeEmail(email));
}

/**
 * Return the reviewer for this email, creating them if needed.
 * An existing reviewer keeps their originally stored name.
 */
function findOrCreate(db, { name, email }) {
  const normalized = normalizeEmail(email);
  const existing = getByEmail(db, normalized);
  if (existing) return { reviewer: existing, created: false };
  const { lastInsertRowid } = db
    .prepare('INSERT INTO reviewers (name, email) VALUES (?, ?)')
    .run(String(name).trim(), normalized);
  return { reviewer: getById(db, Number(lastInsertRowid)), created: true };
}

function touch(db, id) {
  db.prepare("UPDATE reviewers SET last_seen_at = datetime('now') WHERE id = ?").run(id);
}

function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Make sure the reviewer has a (shuffled) position for every active talk.
 * Talks added later (CSV sync) are shuffled and appended at the end.
 */
function ensureOrder(db, reviewerId) {
  const missing = db
    .prepare(`
      SELECT t.id FROM talks t
      WHERE t.active = 1
        AND NOT EXISTS (SELECT 1 FROM reviewer_order o WHERE o.reviewer_id = ? AND o.talk_id = t.id)`)
    .all(reviewerId)
    .map((r) => r.id);
  if (missing.length === 0) return;

  transaction(db, () => {
    const { maxPos } = db
      .prepare('SELECT COALESCE(MAX(position), 0) AS maxPos FROM reviewer_order WHERE reviewer_id = ?')
      .get(reviewerId);
    const insert = db.prepare('INSERT INTO reviewer_order (reviewer_id, talk_id, position) VALUES (?, ?, ?)');
    shuffle(missing).forEach((talkId, i) => insert.run(reviewerId, talkId, maxPos + i + 1));
  });
}

/**
 * Active talks in this reviewer's order, each with the reviewer's score (or null)
 * and its 1-based position `pos` within the list.
 */
function orderedTalks(db, reviewerId) {
  ensureOrder(db, reviewerId);
  return db
    .prepare(`
      SELECT t.id, t.title, t.speakers, t.session_type, t.duration_min, t.abstract, r.score
      FROM reviewer_order o
      JOIN talks t ON t.id = o.talk_id AND t.active = 1
      LEFT JOIN ratings r ON r.reviewer_id = o.reviewer_id AND r.talk_id = t.id
      WHERE o.reviewer_id = ?
      ORDER BY o.position`)
    .all(reviewerId)
    .map((t, i) => ({ ...t, pos: i + 1 }));
}

function progressOf(talks) {
  const rated = talks.filter((t) => t.score != null).length;
  return { rated, total: talks.length, finished: talks.length > 0 && rated === talks.length };
}

function progress(db, reviewerId) {
  return progressOf(orderedTalks(db, reviewerId));
}

/** All reviewers with their progress (for the admin page). */
function allWithProgress(db) {
  const { total } = db.prepare('SELECT COUNT(*) AS total FROM talks WHERE active = 1').get();
  return db
    .prepare(`
      SELECT rv.id, rv.name, rv.email, rv.created_at, rv.last_seen_at,
        (SELECT COUNT(*) FROM ratings r JOIN talks t ON t.id = r.talk_id AND t.active = 1
         WHERE r.reviewer_id = rv.id) AS rated
      FROM reviewers rv
      ORDER BY rv.created_at, rv.id`)
    .all()
    .map((r) => ({ ...r, total, finished: total > 0 && r.rated === total }));
}

module.exports = {
  normalizeEmail,
  isValidEmail,
  getById,
  getByEmail,
  findOrCreate,
  touch,
  ensureOrder,
  orderedTalks,
  progressOf,
  progress,
  allWithProgress,
};
