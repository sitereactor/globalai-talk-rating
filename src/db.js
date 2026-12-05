'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS talks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key    TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  speakers      TEXT NOT NULL,
  session_type  TEXT NOT NULL,
  duration_min  INTEGER,
  abstract      TEXT NOT NULL DEFAULT '',
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reviewers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reviewer_order (
  reviewer_id   INTEGER NOT NULL REFERENCES reviewers(id) ON DELETE CASCADE,
  talk_id       INTEGER NOT NULL REFERENCES talks(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  PRIMARY KEY (reviewer_id, talk_id)
);

CREATE TABLE IF NOT EXISTS ratings (
  reviewer_id   INTEGER NOT NULL REFERENCES reviewers(id) ON DELETE CASCADE,
  talk_id       INTEGER NOT NULL REFERENCES talks(id) ON DELETE CASCADE,
  score         INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (reviewer_id, talk_id)
);

CREATE INDEX IF NOT EXISTS idx_ratings_talk ON ratings(talk_id);

-- How many sessions of each type are selected, and whether voting is open
CREATE TABLE IF NOT EXISTS type_settings (
  session_type  TEXT PRIMARY KEY,
  slots         INTEGER NOT NULL DEFAULT 0 CHECK (slots >= 0),
  voting_open   INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS votes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  reviewer_id   INTEGER NOT NULL REFERENCES reviewers(id) ON DELETE CASCADE,
  talk_id       INTEGER NOT NULL REFERENCES talks(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (reviewer_id, talk_id)
);

CREATE INDEX IF NOT EXISTS idx_votes_talk ON votes(talk_id);
`;

/**
 * Open (and create if needed) the SQLite database and apply the schema.
 * Pass ':memory:' for an in-memory database (used by tests).
 */
function openDb(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

/** Run fn inside a transaction, rolling back on error. */
function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDb, transaction };
