'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { syncTalks } = require('../src/importCsv');
const reviewers = require('../src/reviewers');
const { upsertRating, nextUnrated, firstUnrated } = require('../src/ratings');
const { rankingsByType, finishedReviewerCount } = require('../src/rankings');
const { formatAbstract } = require('../src/format');
const { writeCsv } = require('./helpers');

function smallDb() {
  const db = openDb(':memory:');
  syncTalks(db, writeCsv([
    { title: 'Alpha', speaker: 'Ann' },
    { title: 'Beta', speaker: 'Bob' },
    { title: 'Gamma', speaker: 'Gil' },
    { title: 'Lightning', speaker: 'Liv', type: 'Lightning talk', duration: 10 },
  ]));
  const id = (title) => db.prepare('SELECT id FROM talks WHERE title = ?').get(title).id;
  return { db, id };
}

function rateAll(db, reviewerId, scores) {
  for (const [talkId, score] of Object.entries(scores)) upsertRating(db, reviewerId, Number(talkId), score);
}

test('findOrCreate keeps the stored name for an existing email', () => {
  const { db } = smallDb();
  const a = reviewers.findOrCreate(db, { name: 'Jane', email: ' Jane@Example.com ' });
  assert.equal(a.created, true);
  assert.equal(a.reviewer.email, 'jane@example.com');
  const b = reviewers.findOrCreate(db, { name: 'Somebody else', email: 'JANE@example.com' });
  assert.equal(b.created, false);
  assert.equal(b.reviewer.id, a.reviewer.id);
  assert.equal(b.reviewer.name, 'Jane');
});

test('each reviewer gets every active talk exactly once, and new talks are appended', () => {
  const { db } = smallDb();
  const { reviewer } = reviewers.findOrCreate(db, { name: 'R', email: 'r@example.com' });
  const first = reviewers.orderedTalks(db, reviewer.id);
  assert.equal(first.length, 4);
  assert.deepEqual(first.map((t) => t.pos), [1, 2, 3, 4]);
  assert.equal(new Set(first.map((t) => t.id)).size, 4);

  syncTalks(db, writeCsv([
    { title: 'Alpha', speaker: 'Ann' }, { title: 'Beta', speaker: 'Bob' }, { title: 'Gamma', speaker: 'Gil' },
    { title: 'Lightning', speaker: 'Liv', type: 'Lightning talk' }, { title: 'Delta', speaker: 'Dee' },
  ]));
  const second = reviewers.orderedTalks(db, reviewer.id);
  assert.equal(second.length, 5);
  assert.deepEqual(second.slice(0, 4).map((t) => t.id), first.map((t) => t.id), 'existing order kept');
  assert.equal(second[4].title, 'Delta');
});

test('nextUnrated wraps around and skips the current talk', () => {
  const talks = [1, 2, 3, 4].map((pos) => ({ pos, score: null }));
  talks[1].score = 5; // pos 2 rated
  assert.equal(nextUnrated(talks, 1), 3);
  assert.equal(nextUnrated(talks, 4), 1);
  assert.equal(firstUnrated(talks), 1);
  const onlyOne = [{ pos: 1, score: 3 }, { pos: 2, score: null }];
  assert.equal(nextUnrated(onlyOne, 2), null, 'no other unrated talk');
  assert.equal(nextUnrated(onlyOne, 2, { includeCurrent: true }), 2);
  assert.equal(firstUnrated([{ pos: 1, score: 1 }]), null);
});

test('progress and finished state', () => {
  const { db, id } = smallDb();
  const { reviewer } = reviewers.findOrCreate(db, { name: 'R', email: 'r@example.com' });
  assert.deepEqual(reviewers.progress(db, reviewer.id), { rated: 0, total: 4, finished: false });
  rateAll(db, reviewer.id, { [id('Alpha')]: 3, [id('Beta')]: 4, [id('Gamma')]: 5 });
  assert.deepEqual(reviewers.progress(db, reviewer.id), { rated: 3, total: 4, finished: false });
  upsertRating(db, reviewer.id, id('Lightning'), 1);
  assert.deepEqual(reviewers.progress(db, reviewer.id), { rated: 4, total: 4, finished: true });
  assert.throws(() => upsertRating(db, reviewer.id, id('Alpha'), 6), RangeError);
});

test('rankings: averages from finished reviewers only, grouped by type, with tie-breaks', () => {
  const { db, id } = smallDb();
  const r1 = reviewers.findOrCreate(db, { name: 'One', email: 'one@example.com' }).reviewer;
  const r2 = reviewers.findOrCreate(db, { name: 'Two', email: 'two@example.com' }).reviewer;
  const partial = reviewers.findOrCreate(db, { name: 'Partial', email: 'p@example.com' }).reviewer;

  rateAll(db, r1.id, { [id('Alpha')]: 4, [id('Beta')]: 5, [id('Gamma')]: 4, [id('Lightning')]: 2 });
  rateAll(db, r2.id, { [id('Alpha')]: 4, [id('Beta')]: 2, [id('Gamma')]: 4, [id('Lightning')]: 3 });
  rateAll(db, partial.id, { [id('Gamma')]: 1, [id('Beta')]: 5 }); // must be ignored

  assert.equal(finishedReviewerCount(db), 2);
  const rankings = rankingsByType(db);
  assert.deepEqual(rankings.map((g) => g.label), ['Talks', 'Lightning talks']);

  const talks = rankings[0].talks;
  // Alpha and Gamma tie at 4.0 with equal votes → alphabetical; Beta 3.5
  assert.deepEqual(talks.map((t) => [t.rank, t.title, t.average, t.ratingCount]), [
    [1, 'Alpha', 4, 2],
    [2, 'Gamma', 4, 2],
    [3, 'Beta', 3.5, 2],
  ]);
  assert.deepEqual(rankings[1].talks.map((t) => [t.title, t.average]), [['Lightning', 2.5]]);
});

test('formatAbstract turns flattened CSV whitespace into paragraphs and lists', () => {
  const blocks = formatAbstract('Intro line.    Takeaways:  - First point  - Second point    Level: Intermediate.  Second line.');
  assert.deepEqual(blocks, [
    { type: 'p', lines: ['Intro line.'] },
    { type: 'p', lines: ['Takeaways:'] },
    { type: 'ul', items: ['First point', 'Second point'] },
    { type: 'p', lines: ['Level: Intermediate.', 'Second line.'] },
  ]);
  assert.deepEqual(formatAbstract('A - dash in text'), [{ type: 'p', lines: ['A - dash in text'] }]);
});
