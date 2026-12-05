'use strict';

const fs = require('node:fs');
const { parse } = require('csv-parse/sync');
const { transaction } = require('./db');

const INCLUDED_STATUS = 'Submitted';

function normalize(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Stable identity of a submission: title + speakers (abstract may be edited). */
function sourceKey(row) {
  return `${normalize(row['Title'])}|${normalize(row['Speakers'])}`;
}

/** Parse the call-for-speakers CSV and return the de-duplicated, submitted talks. */
function readTalks(csvPath) {
  const rows = parse(fs.readFileSync(csvPath), {
    columns: true,
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: false,
  });

  const talks = new Map();
  for (const row of rows) {
    if (String(row['Status'] ?? '').trim() !== INCLUDED_STATUS) continue;
    const title = String(row['Title'] ?? '').trim();
    if (!title) continue;
    const key = sourceKey(row);
    if (talks.has(key)) continue; // duplicate submission
    const duration = parseInt(row['Duration (min)'], 10);
    talks.set(key, {
      source_key: key,
      title,
      speakers: String(row['Speakers'] ?? '').trim(),
      session_type: String(row['Session type'] ?? '').trim() || 'Talk',
      duration_min: Number.isFinite(duration) ? duration : null,
      abstract: String(row['Abstract'] ?? '').trim(),
    });
  }
  return [...talks.values()];
}

/**
 * Sync the talks table with the CSV: add new talks, update changed ones,
 * deactivate talks that are no longer submitted. Ratings are never deleted.
 */
function syncTalks(db, csvPath) {
  const talks = readTalks(csvPath);

  return transaction(db, () => {
    const findStmt = db.prepare('SELECT * FROM talks WHERE source_key = ?');
    const insertStmt = db.prepare(`
      INSERT INTO talks (source_key, title, speakers, session_type, duration_min, abstract, active)
      VALUES (?, ?, ?, ?, ?, ?, 1)`);
    const updateStmt = db.prepare(`
      UPDATE talks SET title = ?, speakers = ?, session_type = ?, duration_min = ?, abstract = ?, active = 1
      WHERE id = ?`);

    let added = 0;
    let updated = 0;
    const keep = new Set();

    for (const t of talks) {
      keep.add(t.source_key);
      const existing = findStmt.get(t.source_key);
      if (!existing) {
        insertStmt.run(t.source_key, t.title, t.speakers, t.session_type, t.duration_min, t.abstract);
        added++;
      } else if (
        existing.title !== t.title ||
        existing.speakers !== t.speakers ||
        existing.session_type !== t.session_type ||
        existing.duration_min !== t.duration_min ||
        existing.abstract !== t.abstract ||
        existing.active !== 1
      ) {
        updateStmt.run(t.title, t.speakers, t.session_type, t.duration_min, t.abstract, existing.id);
        updated++;
      }
    }

    let deactivated = 0;
    const deactivateStmt = db.prepare('UPDATE talks SET active = 0 WHERE id = ?');
    for (const row of db.prepare('SELECT id, source_key FROM talks WHERE active = 1').all()) {
      if (!keep.has(row.source_key)) {
        deactivateStmt.run(row.id);
        deactivated++;
      }
    }

    return { added, updated, deactivated, active: talks.length };
  });
}

module.exports = { readTalks, syncTalks, sourceKey };
