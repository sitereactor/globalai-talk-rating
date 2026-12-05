'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const { syncTalks } = require('../src/importCsv');
const { createApp } = require('../src/app');

const CSV_PATH = path.join(__dirname, '..', 'call-for-speakers.csv');

const HEADER = 'Title,Session type,Duration (min),Status,Marked decision,Speakers,Speaker emails,Abstract,Submitted (UTC),Where are you traveling from';

/** Write a small CSV to a temp file. rows: [{title, type, status, speaker, abstract}] */
function writeCsv(rows) {
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [r.title, r.type ?? 'Talk', r.duration ?? 25, r.status ?? 'Submitted', '', r.speaker ?? 'Speaker', 'x@example.com', r.abstract ?? 'Abstract', '2026-12-01 10:00', 'Somewhere']
      .map(esc)
      .join(',')
  );
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cfs-')), 'cfs.csv');
  fs.writeFileSync(file, '\uFEFF' + [HEADER, ...lines].join('\n'));
  return file;
}

const INVITE_CODE = 'GlobalAI-2027';

function setup(csvPath = CSV_PATH, config = {}) {
  const db = openDb(':memory:');
  syncTalks(db, csvPath);
  const app = createApp(db, { sessionSecret: 'test-secret', adminPassword: 'admin-pw', inviteCode: INVITE_CODE, ...config });
  return { db, app };
}

module.exports = { CSV_PATH, INVITE_CODE, writeCsv, setup };
