'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { readTalks, syncTalks } = require('../src/importCsv');
const { upsertRating } = require('../src/ratings');
const { findOrCreate } = require('../src/reviewers');
const { CSV_PATH, writeCsv } = require('./helpers');

test('real CSV: only submitted talks, duplicates merged', () => {
  const talks = readTalks(CSV_PATH);
  assert.equal(talks.length, 44);

  const byType = {};
  for (const t of talks) byType[t.session_type] = (byType[t.session_type] ?? 0) + 1;
  assert.deepEqual(byType, { Talk: 39, 'Lightning talk': 3, Workshop: 2 });

  assert.equal(talks.filter((t) => t.title.startsWith('Autonomy Is Earned')).length, 1);
  assert.ok(!talks.some((t) => t.title === 'Test sessoin'), 'declined row excluded');
  assert.ok(!talks.some((t) => t.speakers === 'Mohammed Hamed'), 'withdrawn row excluded');
  assert.ok(talks.every((t) => t.title && t.speakers && t.abstract));
});

test('sync is idempotent', () => {
  const db = openDb(':memory:');
  assert.deepEqual(syncTalks(db, CSV_PATH), { added: 44, updated: 0, deactivated: 0, active: 44 });
  assert.deepEqual(syncTalks(db, CSV_PATH), { added: 0, updated: 0, deactivated: 0, active: 44 });
});

test('re-sync adds new, updates changed, deactivates removed talks and keeps ratings', () => {
  const db = openDb(':memory:');
  syncTalks(db, writeCsv([
    { title: 'A', speaker: 'Ann' },
    { title: 'B', speaker: 'Bob' },
  ]));
  const { reviewer } = findOrCreate(db, { name: 'R', email: 'r@example.com' });
  const b = db.prepare("SELECT id FROM talks WHERE title = 'B'").get();
  upsertRating(db, reviewer.id, b.id, 4);

  const result = syncTalks(db, writeCsv([
    { title: 'A', speaker: 'Ann', abstract: 'Edited abstract' },
    { title: 'B', speaker: 'Bob', status: 'Withdrawn by speaker' },
    { title: 'C', speaker: 'Cy' },
  ]));
  assert.deepEqual(result, { added: 1, updated: 1, deactivated: 1, active: 2 });

  const rows = db.prepare('SELECT title, active, abstract FROM talks ORDER BY title').all();
  assert.deepEqual(rows.map((r) => [r.title, r.active]), [['A', 1], ['B', 0], ['C', 1]]);
  assert.equal(rows[0].abstract, 'Edited abstract');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n, 1, 'rating kept');

  // Talk B comes back: reactivated with its rating intact
  syncTalks(db, writeCsv([{ title: 'A', speaker: 'Ann' }, { title: 'B', speaker: 'Bob' }, { title: 'C', speaker: 'Cy' }]));
  assert.equal(db.prepare("SELECT active FROM talks WHERE title = 'B'").get().active, 1);
});
