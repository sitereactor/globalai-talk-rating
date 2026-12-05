'use strict';

const { rankingsByType, typeLabel, FINISHED_CTE } = require('./rankings');
const reviewers = require('./reviewers');

/** Map<session_type, { slots, open }>. Types without settings are not in the map. */
function getSettings(db) {
  const map = new Map();
  for (const row of db.prepare('SELECT session_type, slots, voting_open FROM type_settings').all()) {
    map.set(row.session_type, { slots: row.slots, open: row.voting_open === 1 });
  }
  return map;
}

function settingsFor(settings, type) {
  return settings.get(type) ?? { slots: 0, open: false };
}

/**
 * Set how many sessions of a type are selected and whether voting is open.
 * Defining a number (going from 0 to > 0) opens voting; 0 turns voting off.
 */
function saveSettings(db, type, { slots, open }) {
  if (!Number.isInteger(slots) || slots < 0) throw new RangeError('slots must be a non-negative integer');
  const previous = settingsFor(getSettings(db), type);
  let isOpen = Boolean(open);
  if (slots === 0) isOpen = false;
  else if (previous.slots === 0) isOpen = true;
  db.prepare(`
    INSERT INTO type_settings (session_type, slots, voting_open) VALUES (?, ?, ?)
    ON CONFLICT (session_type)
    DO UPDATE SET slots = excluded.slots, voting_open = excluded.voting_open, updated_at = datetime('now')`)
    .run(type, slots, isOpen ? 1 : 0);
  return { slots, open: isOpen };
}

/** Map<session_type, { used, talkIds: Set<number> }> of a reviewer's votes on active talks. */
function votesUsed(db, reviewerId) {
  const map = new Map();
  const rows = db
    .prepare(`
      SELECT t.session_type, v.talk_id FROM votes v
      JOIN talks t ON t.id = v.talk_id AND t.active = 1
      WHERE v.reviewer_id = ?`)
    .all(reviewerId);
  for (const row of rows) {
    if (!map.has(row.session_type)) map.set(row.session_type, { used: 0, talkIds: new Set() });
    const entry = map.get(row.session_type);
    entry.used++;
    entry.talkIds.add(row.talk_id);
  }
  return map;
}

/**
 * Map<talk_id, votes>. Counts votes from finished reviewers only, and per reviewer
 * only their newest N votes for each type (N = the type's number of sessions).
 */
function voteCounts(db) {
  const rows = db
    .prepare(`
      WITH ${FINISHED_CTE},
      ranked AS (
        SELECT v.talk_id, t.session_type,
               ROW_NUMBER() OVER (
                 PARTITION BY v.reviewer_id, t.session_type
                 ORDER BY v.created_at DESC, v.id DESC
               ) AS rn
        FROM votes v
        JOIN talks t ON t.id = v.talk_id AND t.active = 1
        WHERE v.reviewer_id IN (SELECT reviewer_id FROM finished)
      )
      SELECT ranked.talk_id, COUNT(*) AS n
      FROM ranked
      JOIN type_settings s ON s.session_type = ranked.session_type
      WHERE s.slots > 0 AND ranked.rn <= s.slots
      GROUP BY ranked.talk_id`)
    .all();
  return new Map(rows.map((r) => [r.talk_id, r.n]));
}

/** Selection order: votes desc, average desc (unrated last), ratings desc, title asc. */
function bySelectionOrder(a, b) {
  return (
    b.voteCount - a.voteCount ||
    (b.average ?? -1) - (a.average ?? -1) ||
    b.ratingCount - a.ratingCount ||
    a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  );
}

/**
 * Rankings per type, enriched with voting state. For types with a number of
 * sessions set, talks are re-ordered by votes and the first N are `selected`.
 * Pass reviewerId to include that reviewer's own votes (`myVote`, `used`, ...).
 */
function dashboardData(db, reviewerId = null) {
  const settings = getSettings(db);
  const counts = voteCounts(db);
  const mine = reviewerId ? votesUsed(db, reviewerId) : new Map();

  return rankingsByType(db).map((group) => {
    const { slots, open } = settingsFor(settings, group.type);
    const my = mine.get(group.type) ?? { used: 0, talkIds: new Set() };
    let talks = group.talks.map((t) => ({
      ...t,
      voteCount: counts.get(t.id) ?? 0,
      myVote: my.talkIds.has(t.id),
      selected: false,
    }));

    if (slots > 0) {
      talks = talks
        .sort(bySelectionOrder)
        .map((t, i) => ({ ...t, rank: i + 1, selected: i < slots }));
    }

    const votingEnabled = slots > 0;
    return {
      ...group,
      talks,
      slots,
      open: votingEnabled && open,
      votingEnabled,
      final: votingEnabled && !open,
      used: votingEnabled ? my.used : 0,
      remaining: votingEnabled ? Math.max(0, slots - my.used) : 0,
      overBy: votingEnabled ? Math.max(0, my.used - slots) : 0,
      selection: talks.filter((t) => t.selected),
    };
  });
}

function loadVotingContext(db, reviewerId, talkId) {
  const talk = db.prepare('SELECT id, title, session_type, active FROM talks WHERE id = ?').get(talkId);
  if (!talk || talk.active !== 1) return { error: 'That talk could not be found.' };
  const { slots, open } = settingsFor(getSettings(db), talk.session_type);
  const label = typeLabel(talk.session_type);
  if (slots <= 0) return { error: `Voting is not open for ${label}.` };
  if (!open) return { error: `Voting for ${label} is closed. The selection is final.` };
  if (!reviewers.progress(db, reviewerId).finished) return { error: 'Rate all talks before voting.' };
  const my = votesUsed(db, reviewerId).get(talk.session_type) ?? { used: 0, talkIds: new Set() };
  return { talk, slots, label, my };
}

/** Cast a vote. Returns { ok: true } or { ok: false, error }. */
function castVote(db, reviewerId, talkId) {
  const ctx = loadVotingContext(db, reviewerId, talkId);
  if (ctx.error) return { ok: false, error: ctx.error };
  const { talk, slots, label, my } = ctx;
  if (my.talkIds.has(talk.id)) return { ok: true };
  if (my.used >= slots) {
    const extra = my.used - slots;
    return {
      ok: false,
      error: extra > 0
        ? `You have ${my.used} votes for ${label} but only ${slots} are allowed now. Remove ${extra} first.`
        : `You've used all ${slots} votes for ${label}. Remove a vote to vote for another talk.`,
    };
  }
  db.prepare('INSERT OR IGNORE INTO votes (reviewer_id, talk_id) VALUES (?, ?)').run(reviewerId, talk.id);
  return { ok: true };
}

/** Remove a vote (allowed while voting is open, also when over the limit). */
function removeVote(db, reviewerId, talkId) {
  const ctx = loadVotingContext(db, reviewerId, talkId);
  if (ctx.error) return { ok: false, error: ctx.error };
  db.prepare('DELETE FROM votes WHERE reviewer_id = ? AND talk_id = ?').run(reviewerId, ctx.talk.id);
  return { ok: true };
}

module.exports = {
  getSettings,
  saveSettings,
  votesUsed,
  voteCounts,
  dashboardData,
  castVote,
  removeVote,
};
