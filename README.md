# Global AI Conference – Talk review

A small Node.js website for rating the call-for-speakers submissions of the
**Global AI Conference – Copenhagen** (26 January 2027). Reviewers rate every talk from 1 (lowest)
to 5 (highest). Organisers then set how many sessions of each type to select, and reviewers vote on the
dashboard to decide the final selection.

## Getting started

Requires Node.js 24 or newer. It uses the built-in `node:sqlite`, so there are no native modules.

```bash
npm install
cp .env.example .env    # then set SESSION_SECRET and ADMIN_PASSWORD
npm start               # http://localhost:3000
```

`npm run dev` restarts the server whenever a file changes. `npm test` runs the test suite.

## Configuration (`.env`)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `SESSION_SECRET` | random at startup | Secret used to sign cookies. Set it, otherwise reviewers are signed out on every restart |
| `ADMIN_PASSWORD` | *(empty)* | Password for `/admin`. If empty, the admin page is disabled |
| `INVITE_CODE` | *(empty)* | Code reviewers must enter to sign up. It isn't case-sensitive and surrounding spaces are ignored. If empty, anyone can sign up |
| `DB_PATH` | `data/ratings.db` | SQLite database file |
| `CSV_PATH` | `call-for-speakers.csv` | Call-for-speakers export |
| `SECURE_COOKIES` | `false` | Set to `true` when the site is served over HTTPS |

## How it works

- **Talks come from the CSV.** On every startup, `call-for-speakers.csv` is synced into the database:
  - Only rows with status `Submitted` are included.
  - Duplicate submissions (same title and speaker) are merged.
  - New rows are added and changed rows are updated.
  - Rows that are no longer submitted are hidden. Their ratings are kept.

  If new talks appear, reviewers who had already finished have to rate those too.
- **Reviewers** sign up with their name, email and the **invite code** (`INVITE_CODE`). After that they
  come back with only their email. Nobody can get in without having signed up with the code, and there are
  no passwords. This is a trust-based tool for the organising team. Each reviewer sees the talks in
  their own random order. They can go back, skip a talk (it still has to be rated) and change ratings at
  any time from **My ratings**.
- **Dashboard.** It unlocks once a reviewer has rated every talk. Talks are ranked by **average
  rating**. Only ratings from reviewers who rated every talk count, so every talk is scored by the same
  people. Ties are broken by number of ratings, then by title.
- **Selection & voting.** On `/admin` the organisers set **how many sessions to select** for each session
  type (for example 6 Talks).
  - Setting a number opens voting for that type. Every finished reviewer gets that many votes for the
    type and uses them with the **Vote** buttons on the dashboard: 1 vote per talk, and a vote can be
    taken back.
  - The selection is the talks with the most votes, with ties going to the higher average rating. When few
    votes have been cast, the remaining places are filled by rating.
  - The dashboard shows the current selection live, so reviewers can follow along.
  - If the number is lowered after people have voted, reviewers who are over the new limit are asked to
    remove votes. Until they do, only their most recent votes count.
  - Setting a type to **Closed** freezes voting and marks the selection **Final**. Reopening it unfreezes
    voting. An empty number or 0 turns the feature off for that type.
- **Admin.** `/admin` (password protected) holds the selection settings with the current selection per
  type, plus each reviewer's progress.

## Reset

Stop the server and delete `data/ratings.db*` to start over with no ratings.

## Project structure

```
server.js            startup: env, DB, CSV sync, HTTP server
src/app.js           Express app (cookies, flash messages, routes)
src/db.js            SQLite schema
src/importCsv.js     CSV → talks sync
src/reviewers.js     reviewers, per-reviewer order, progress
src/ratings.js       saving ratings, next/first unrated talk
src/rankings.js      dashboard rankings (average ratings)
src/selection.js     sessions to select per type, votes, live/final selection
src/format.js        abstract formatting (paragraphs/bullets from the CSV export)
src/routes/          public, rating and admin routes
views/               EJS templates
public/              CSS, JS, logo
test/                node:test + supertest
```

The visual style follows [globalai.community](https://globalai.community/): Space Grotesk and
Instrument Sans, cream/ink/orange palette, rounded cards and pill buttons.
