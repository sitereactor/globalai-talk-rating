'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { syncTalks } = require('../src/importCsv');
const reviewers = require('../src/reviewers');
const { upsertRating } = require('../src/ratings');
const selection = require('../src/selection');
const { writeCsv } = require('./helpers');

const TALKS = [
  { title: 'Alpha', speaker: 'Ann' },
  { title: 'Beta', speaker: 'Bob' },
  { title: 'Gamma', speaker: 'Gil' },
  { title: 'Delta', speaker: 'Dee' },
  { title: 'Workshop One', speaker: 'Wes', type: 'Workshop', duration: 60 },
];

function setupDb() {
  const db = openDb(':memory:');
  syncTalks(db, writeCsv(TALKS));
  const id = (title) => db.prepare('SELECT id FROM talks WHERE title = ?').get(title).id;
  const reviewer = (name, scores = {}) => {
    const r = reviewers.findOrCreate(db, { name, email: `${name.toLowerCase()}@example.com` }).reviewer;
    for (const [title, score] of Object.entries(scores)) upsertRating(db, r.id, id(title), score);
    return r.id;
  };
  // A finished reviewer: rates every talk with the same score unless overridden
  const finished = (name, overrides = {}) =>
    reviewer(name, { Alpha: 3, Beta: 3, Gamma: 3, Delta: 3, 'Workshop One': 3, ...overrides });
  const group = (data, type = 'Talk') => data.find((g) => g.type === type);
  return { db, id, reviewer, finished, group };
}

test('setting a number opens voting; 0 turns it off; admin can close and reopen', () => {
  const { db } = setupDb();
  assert.deepEqual(selection.saveSettings(db, 'Talk', { slots: 2, open: false }), { slots: 2, open: true });
  assert.deepEqual(selection.saveSettings(db, 'Talk', { slots: 2, open: false }), { slots: 2, open: false });
  assert.deepEqual(selection.saveSettings(db, 'Talk', { slots: 3, open: true }), { slots: 3, open: true });
  assert.deepEqual(selection.saveSettings(db, 'Talk', { slots: 0, open: true }), { slots: 0, open: false });
  assert.throws(() => selection.saveSettings(db, 'Talk', { slots: -1, open: true }), RangeError);
});

test('vote rules: limit per type, one vote per talk, can undo', () => {
  const { db, id, finished, group } = setupDb();
  selection.saveSettings(db, 'Talk', { slots: 2, open: true });
  const r = finished('Rita');

  assert.deepEqual(selection.castVote(db, r, id('Alpha')), { ok: true });
  assert.deepEqual(selection.castVote(db, r, id('Alpha')), { ok: true }, 'idempotent');
  assert.deepEqual(selection.castVote(db, r, id('Beta')), { ok: true });
  const third = selection.castVote(db, r, id('Gamma'));
  assert.equal(third.ok, false);
  assert.match(third.error, /used all 2 votes for Talks/);

  assert.equal(selection.votesUsed(db, r).get('Talk').used, 2);
  assert.deepEqual(selection.removeVote(db, r, id('Alpha')), { ok: true });
  assert.deepEqual(selection.castVote(db, r, id('Gamma')), { ok: true });

  const talks = group(selection.dashboardData(db, r)).talks;
  assert.deepEqual(talks.filter((t) => t.myVote).map((t) => t.title).sort(), ['Beta', 'Gamma']);
});

test('votes are rejected when voting is off, closed, for unfinished reviewers and inactive talks', () => {
  const { db, id, reviewer, finished } = setupDb();
  const r = finished('Rita');

  assert.match(selection.castVote(db, r, id('Alpha')).error, /not open for Talks/);
  assert.match(selection.castVote(db, r, id('Workshop One')).error, /not open for Workshops/);

  selection.saveSettings(db, 'Talk', { slots: 2, open: true });
  const unfinished = reviewer('Ursula', { Alpha: 4 });
  assert.match(selection.castVote(db, unfinished, id('Alpha')).error, /Rate all talks/);

  selection.castVote(db, r, id('Alpha'));
  selection.saveSettings(db, 'Talk', { slots: 2, open: false });
  assert.match(selection.castVote(db, r, id('Beta')).error, /closed/);
  assert.match(selection.removeVote(db, r, id('Alpha')).error, /closed/);

  assert.match(selection.castVote(db, r, 9999).error, /could not be found/);
});

test('only finished reviewers votes count', () => {
  const { db, id, finished, group } = setupDb();
  selection.saveSettings(db, 'Talk', { slots: 2, open: true });
  const a = finished('Ann');
  const b = finished('Ben');
  selection.castVote(db, a, id('Delta'));
  selection.castVote(db, b, id('Delta'));

  // Ben becomes unfinished when a new talk is added: his vote stops counting
  syncTalks(db, writeCsv([...TALKS, { title: 'Epsilon', speaker: 'Eve' }]));
  upsertRating(db, a, id('Epsilon'), 3);
  const delta = group(selection.dashboardData(db)).talks.find((t) => t.title === 'Delta');
  assert.equal(delta.voteCount, 1);
});

test('selection order: votes, then average rating; empty slots filled by rating', () => {
  const { db, id, finished, group } = setupDb();
  selection.saveSettings(db, 'Talk', { slots: 3, open: true });
  const a = finished('Ann', { Alpha: 5, Beta: 4, Gamma: 2, Delta: 1 });
  const b = finished('Ben', { Alpha: 5, Beta: 4, Gamma: 2, Delta: 1 });

  // No votes yet: selection is by rating
  let g = group(selection.dashboardData(db, a));
  assert.deepEqual(g.selection.map((t) => t.title), ['Alpha', 'Beta', 'Gamma']);

  // Delta (lowest rated) gets 2 votes, Gamma gets 1 → Delta, Gamma, then Alpha by rating
  selection.castVote(db, a, id('Delta'));
  selection.castVote(db, b, id('Delta'));
  selection.castVote(db, b, id('Gamma'));
  g = group(selection.dashboardData(db, a));
  assert.deepEqual(g.talks.map((t) => [t.rank, t.title, t.voteCount, t.selected]), [
    [1, 'Delta', 2, true],
    [2, 'Gamma', 1, true],
    [3, 'Alpha', 0, true],
    [4, 'Beta', 0, false],
  ]);
  assert.equal(g.used, 1);
  assert.equal(g.remaining, 2);

  // Types without a number keep the plain ranking and no selection
  const w = group(selection.dashboardData(db, a), 'Workshop');
  assert.equal(w.votingEnabled, false);
  assert.deepEqual(w.selection, []);
});

test('lowering the number: only newest N votes count and no new votes until within limit', () => {
  const { db, id, finished, group } = setupDb();
  selection.saveSettings(db, 'Talk', { slots: 3, open: true });
  const r = finished('Rita');
  selection.castVote(db, r, id('Alpha')); // oldest
  selection.castVote(db, r, id('Beta'));
  selection.castVote(db, r, id('Gamma')); // newest

  selection.saveSettings(db, 'Talk', { slots: 2, open: true });
  let g = group(selection.dashboardData(db, r));
  assert.equal(g.overBy, 1);
  const count = (title) => g.talks.find((t) => t.title === title).voteCount;
  assert.deepEqual([count('Alpha'), count('Beta'), count('Gamma')], [0, 1, 1], 'oldest vote does not count');

  const blocked = selection.castVote(db, r, id('Delta'));
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /only 2 are allowed now\. Remove 1 first/);

  selection.removeVote(db, r, id('Beta'));
  g = group(selection.dashboardData(db, r));
  assert.equal(g.overBy, 0);
  assert.deepEqual([count('Alpha'), count('Beta'), count('Gamma')], [1, 0, 1], 'back within limit: both votes count');
});
