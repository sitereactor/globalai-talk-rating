'use strict';

const TYPE_ORDER = ['Talk', 'Lightning talk', 'Workshop'];
const TYPE_LABELS = { Talk: 'Talks', 'Lightning talk': 'Lightning talks', Workshop: 'Workshops' };

/**
 * Rankings per session type. Only ratings from reviewers who have rated every
 * active talk are counted. Sorted by average desc, number of ratings desc, title asc.
 */
function rankingsByType(db) {
  const rows = db
    .prepare(`
      WITH active AS (SELECT id FROM talks WHERE active = 1),
      finished AS (
        SELECT r.reviewer_id
        FROM ratings r JOIN active a ON a.id = r.talk_id
        GROUP BY r.reviewer_id
        HAVING COUNT(*) = (SELECT COUNT(*) FROM active)
      )
      SELECT t.id, t.title, t.speakers, t.session_type, t.duration_min,
             AVG(r.score) AS average, COUNT(r.score) AS votes
      FROM talks t
      LEFT JOIN ratings r ON r.talk_id = t.id AND r.reviewer_id IN (SELECT reviewer_id FROM finished)
      WHERE t.active = 1
      GROUP BY t.id
      ORDER BY (average IS NULL), average DESC, votes DESC, t.title COLLATE NOCASE ASC`)
    .all();

  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.session_type)) groups.set(row.session_type, []);
    const list = groups.get(row.session_type);
    list.push({ ...row, rank: list.length + 1 });
  }

  const types = [...groups.keys()].sort((a, b) => {
    const ia = TYPE_ORDER.indexOf(a);
    const ib = TYPE_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
  });

  return types.map((type) => ({
    type,
    label: TYPE_LABELS[type] ?? type,
    talks: groups.get(type),
  }));
}

function finishedReviewerCount(db) {
  return db
    .prepare(`
      WITH active AS (SELECT id FROM talks WHERE active = 1)
      SELECT COUNT(*) AS n FROM (
        SELECT r.reviewer_id FROM ratings r JOIN active a ON a.id = r.talk_id
        GROUP BY r.reviewer_id HAVING COUNT(*) = (SELECT COUNT(*) FROM active)
      )`)
    .get().n;
}

module.exports = { rankingsByType, finishedReviewerCount };
