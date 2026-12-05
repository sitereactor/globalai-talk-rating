'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');

if (fs.existsSync(path.join(__dirname, '.env'))) process.loadEnvFile(path.join(__dirname, '.env'));

const { openDb } = require('./src/db');
const { syncTalks } = require('./src/importCsv');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'ratings.db');
const CSV_PATH = process.env.CSV_PATH || path.join(__dirname, 'call-for-speakers.csv');

let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET is not set: using a random secret (reviewers are signed out on restart).');
}

const db = openDb(DB_PATH);
const result = syncTalks(db, CSV_PATH);
console.log(
  `Talks synced from ${path.basename(CSV_PATH)}: ${result.active} active ` +
    `(${result.added} added, ${result.updated} updated, ${result.deactivated} deactivated)`
);

const app = createApp(db, {
  sessionSecret,
  adminPassword: process.env.ADMIN_PASSWORD || '',
  inviteCode: (process.env.INVITE_CODE || '').trim(),
  secureCookies: process.env.SECURE_COOKIES === 'true',
});

app.listen(PORT, () => {
  console.log(`Talk rating site running at http://localhost:${PORT}`);
  if (!process.env.ADMIN_PASSWORD) console.log('ADMIN_PASSWORD not set: /admin is disabled.');
  if (!process.env.INVITE_CODE?.trim()) console.warn('INVITE_CODE not set: anyone can sign up as a reviewer.');
});
