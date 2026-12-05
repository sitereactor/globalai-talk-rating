'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { setup, writeCsv, INVITE_CODE } = require('./helpers');

function smallApp(config) {
  return setup(writeCsv([
    { title: 'Alpha talk', speaker: 'Ann Speaker', abstract: 'About alpha.    Takeaways:  - One  - Two' },
    { title: 'Beta talk', speaker: 'Bob Speaker' },
    { title: 'Gamma lightning', speaker: 'Gil Speaker', type: 'Lightning talk', duration: 10 },
  ]), config);
}

async function start(app, name = 'Jane Reviewer', email = 'jane@example.com') {
  const agent = request.agent(app);
  const res = await agent.post('/start').type('form').send({ name, email, inviteCode: INVITE_CODE });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/rate');
  return agent;
}

async function currentPos(agent) {
  const res = await agent.get('/rate');
  assert.equal(res.status, 303);
  return res.headers.location;
}

test('home page renders the start and continue forms', async () => {
  const { app } = setup();
  const res = await request(app).get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /Start rating/);
  assert.match(res.text, /Continue rating/);
  assert.match(res.text, /44 submitted sessions/);
  assert.match(res.text, /name="inviteCode"/);
});

test('start validates name and email', async () => {
  const { app } = smallApp();
  const res = await request(app).post('/start').type('form').send({ name: '', email: 'nope' });
  assert.equal(res.status, 422);
  assert.match(res.text, /Please enter your name/);
  assert.match(res.text, /valid email/);
});

test('rating pages require a reviewer', async () => {
  const { app } = smallApp();
  for (const url of ['/rate', '/rate/1', '/my-ratings', '/dashboard']) {
    const res = await request(app).get(url);
    assert.equal(res.status, 303, url);
    assert.equal(res.headers.location, '/');
  }
});

test('talk page shows title, speaker, abstract, type and duration but not speaker email', async () => {
  const { app } = smallApp();
  const agent = await start(app);
  const pages = await Promise.all([1, 2, 3].map((p) => agent.get(`/rate/${p}`)));
  const alpha = pages.find((r) => r.text.includes('Alpha talk'));
  assert.ok(alpha);
  assert.match(alpha.text, /Ann Speaker/);
  assert.match(alpha.text, /About alpha\./);
  assert.match(alpha.text, /<li>One<\/li>/);
  assert.match(alpha.text, /Talk · 25 min/);
  assert.match(alpha.text, /Talk \d of 3/);
  assert.doesNotMatch(alpha.text, /x@example\.com/);
});

test('full flow: rate, skip, go back, finish, then see the dashboard', async () => {
  const { app } = smallApp();
  const agent = await start(app);

  // Dashboard is locked before finishing
  let res = await agent.get('/dashboard');
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/rate');

  assert.equal(await currentPos(agent), '/rate/1');

  // Save without a score is rejected
  res = await agent.post('/rate/1').type('form').send({ action: 'save' });
  assert.equal(res.headers.location, '/rate/1');

  // Skip talk 1, rate 2 and 3
  res = await agent.post('/rate/1').type('form').send({ action: 'skip' });
  assert.equal(res.headers.location, '/rate/2');
  res = await agent.post('/rate/2').type('form').send({ action: 'save', score: '4' });
  assert.equal(res.headers.location, '/rate/3');
  res = await agent.post('/rate/3').type('form').send({ action: 'save', score: '2' });
  assert.equal(res.headers.location, '/rate/1', 'wraps around to the skipped talk');

  // Still locked: the skipped talk must be rated
  res = await agent.get('/dashboard');
  assert.equal(res.headers.location, '/rate');

  // Skipping the only remaining talk keeps you there
  res = await agent.post('/rate/1').type('form').send({ action: 'skip' });
  assert.equal(res.headers.location, '/rate/1');

  // Previous saves a chosen score and goes back
  res = await agent.post('/rate/3').type('form').send({ action: 'prev', score: '3' });
  assert.equal(res.headers.location, '/rate/2');
  res = await agent.get('/rate/3');
  assert.match(res.text, /Your rating: 3/);

  // Finish
  res = await agent.post('/rate/1').type('form').send({ action: 'save', score: '5' });
  assert.equal(res.headers.location, '/dashboard');

  res = await agent.get('/dashboard');
  assert.equal(res.status, 200);
  assert.match(res.text, /Current ranking/);
  assert.doesNotMatch(res.text, /Top 10|Selected for the conference/, 'no selection until a number is set');
  assert.match(res.text, /Lightning talks/);
  assert.match(res.text, /Alpha talk|Beta talk/);

  // Editing after finishing goes back to My ratings
  res = await agent.post('/rate/2').type('form').send({ action: 'save', score: '1' });
  assert.equal(res.headers.location, '/my-ratings');
  res = await agent.get('/my-ratings');
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, /Not rated/);
});

test('resume by email continues at the first unrated talk; unknown email is rejected', async () => {
  const { app } = smallApp();
  const agent = await start(app);
  await agent.post('/rate/1').type('form').send({ action: 'save', score: '3' });
  await agent.post('/logout');

  let res = await request(app).post('/resume').type('form').send({ email: 'nobody@example.com' });
  assert.equal(res.status, 404);
  assert.match(res.text, /No rating session found/);

  const again = request.agent(app);
  res = await again.post('/resume').type('form').send({ email: 'JANE@example.com' });
  assert.equal(res.headers.location, '/rate');
  assert.equal(await currentPos(again), '/rate/2');
});

test('start with an existing email resumes and keeps the original name', async () => {
  const { app, db } = smallApp();
  await start(app, 'Jane Reviewer', 'jane@example.com');
  const agent = await start(app, 'Someone Else', 'jane@example.com');
  const res = await agent.get('/');
  assert.match(res.text, /Welcome back, Jane Reviewer/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reviewers').get().n, 1);
});

test('dashboard ignores ratings from unfinished reviewers', async () => {
  const { app } = smallApp();
  const done = await start(app, 'Done', 'done@example.com');
  for (const p of [1, 2, 3]) await done.post(`/rate/${p}`).type('form').send({ action: 'save', score: '4' });
  const partial = await start(app, 'Partial', 'partial@example.com');
  await partial.post('/rate/1').type('form').send({ action: 'save', score: '1' });

  const res = await done.get('/dashboard');
  assert.equal(res.status, 200);
  assert.match(res.text, /from <strong>1<\/strong>\s*reviewer who rated every talk/);
  assert.doesNotMatch(res.text, /score-big">(?!4\.0)/);
});

test('admin page requires the password', async () => {
  const { app } = smallApp();
  await start(app, 'Jane Reviewer', 'jane@example.com');

  let res = await request(app).get('/admin');
  assert.equal(res.headers.location, '/admin/login');

  res = await request(app).post('/admin/login').type('form').send({ password: 'wrong' });
  assert.equal(res.status, 401);

  const admin = request.agent(app);
  res = await admin.post('/admin/login').type('form').send({ password: 'admin-pw' });
  assert.equal(res.headers.location, '/admin');
  res = await admin.get('/admin');
  assert.equal(res.status, 200);
  assert.match(res.text, /jane@example\.com/);
  assert.match(res.text, /0\/3/);
});

test('tampered reviewer cookie is rejected', async () => {
  const { app } = smallApp();
  const res = await request(app).get('/rate').set('Cookie', 'rid=s%3A1.forged');
  assert.equal(res.headers.location, '/');
});

test('sign-up requires the invite code', async () => {
  const { app, db } = smallApp();
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM reviewers').get().n;

  let res = await request(app).post('/start').type('form').send({ name: 'Eve', email: 'eve@example.com' });
  assert.equal(res.status, 422);
  assert.match(res.text, /Please enter your invite code/);

  res = await request(app).post('/start').type('form').send({ name: 'Eve', email: 'eve@example.com', inviteCode: 'guess' });
  assert.equal(res.status, 422);
  assert.match(res.text, /That invite code is not valid/);
  assert.doesNotMatch(res.headers['set-cookie']?.join(';') ?? '', /rid=/);
  assert.equal(count(), 0, 'no reviewer created without a valid code');

  // Not case-sensitive, surrounding whitespace ignored
  res = await request(app).post('/start').type('form')
    .send({ name: 'Eve', email: 'eve@example.com', inviteCode: `  ${INVITE_CODE.toUpperCase()} ` });
  assert.equal(res.status, 303);
  assert.equal(count(), 1);
});

test('start with an existing email still requires the invite code', async () => {
  const { app } = smallApp();
  await start(app, 'Jane Reviewer', 'jane@example.com');
  const res = await request(app).post('/start').type('form').send({ name: 'Jane', email: 'jane@example.com', inviteCode: 'wrong' });
  assert.equal(res.status, 422);
});

test('continue by email works without the invite code', async () => {
  const { app } = smallApp();
  await start(app, 'Jane Reviewer', 'jane@example.com');
  const res = await request(app).post('/resume').type('form').send({ email: 'jane@example.com' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/rate');
});

test('without INVITE_CODE configured, sign-up is open and the field is hidden', async () => {
  const { app } = smallApp({ inviteCode: '' });
  let res = await request(app).get('/');
  assert.doesNotMatch(res.text, /name="inviteCode"/);
  res = await request(app).post('/start').type('form').send({ name: 'Open', email: 'open@example.com' });
  assert.equal(res.status, 303);
});

// ---------- Selection & voting ----------

async function adminAgent(app) {
  const admin = request.agent(app);
  await admin.post('/admin/login').type('form').send({ password: 'admin-pw' });
  return admin;
}

/** Admin form rows in the order the admin page renders them (Talk, Lightning talk). */
function selectionForm(rows) {
  const body = {};
  rows.forEach(([type, slots, open], i) => {
    body[`type__${i}`] = type;
    body[`slots__${i}`] = String(slots);
    body[`open__${i}`] = open ? 'open' : 'closed';
  });
  return body;
}

async function finishedReviewer(app, name, email, scores) {
  const agent = await start(app, name, email);
  for (const p of [1, 2, 3]) await agent.post(`/rate/${p}`).type('form').send({ action: 'save', score: String(scores) });
  return agent;
}

test('admin sets a number, reviewers vote, selection is shown, closing makes it final', async () => {
  const { app, db } = smallApp();
  const talkId = (title) => db.prepare('SELECT id FROM talks WHERE title = ?').get(title).id;
  const alpha = talkId('Alpha talk');
  const beta = talkId('Beta talk');
  const admin = await adminAgent(app);

  let res = await admin.get('/admin');
  assert.match(res.text, /Selection &amp; voting/);

  res = await admin.post('/admin/selection').type('form').send(selectionForm([['Talk', 1, true], ['Lightning talk', '', true]]));
  assert.equal(res.status, 303);

  const jane = await finishedReviewer(app, 'Jane', 'jane@example.com', 4);
  res = await jane.get('/dashboard');
  assert.match(res.text, /Selected for the conference \(1\)/);
  assert.match(res.text, /Voting open/);
  assert.match(res.text, /Your votes: <strong>0<\/strong> \/ 1/);
  assert.match(res.text, new RegExp(`action="/votes/${alpha}"`));

  res = await jane.post(`/votes/${beta}`).type('form').send({ action: 'vote' });
  assert.equal(res.headers.location, `/dashboard#talk-${beta}`);

  // Second vote for Talks is over the limit
  res = await jane.post(`/votes/${alpha}`).type('form').send({ action: 'vote' });
  assert.equal(res.headers.location, '/dashboard#type-talk');
  res = await jane.get('/dashboard');
  assert.match(res.text, /used all 1 votes for Talks/);
  // Beta has the vote, so it is selected even though ratings are tied
  const selectedBlock = res.text.split('Selected for the conference')[1].split('Not selected')[0];
  assert.match(selectedBlock, /Beta talk/);
  assert.doesNotMatch(selectedBlock, /Alpha talk/);

  // Unvote and vote for Alpha instead
  await jane.post(`/votes/${beta}`).type('form').send({ action: 'unvote' });
  await jane.post(`/votes/${alpha}`).type('form').send({ action: 'vote' });
  res = await jane.get('/dashboard');
  assert.match(res.text.split('Selected for the conference')[1].split('Not selected')[0], /Alpha talk/);

  // Lightning talks have no number: no voting there
  const lightning = talkId('Gamma lightning');
  res = await jane.post(`/votes/${lightning}`).type('form').send({ action: 'vote' });
  assert.equal(res.headers.location, '/dashboard#type-lightning-talk');

  // Close voting → final, no vote buttons, votes rejected
  await admin.post('/admin/selection').type('form').send(selectionForm([['Talk', 1, false], ['Lightning talk', '', true]]));
  res = await jane.get('/dashboard');
  assert.match(res.text, /Final selection/);
  assert.doesNotMatch(res.text, /action="\/votes\//);
  assert.match(res.text, /Your vote/);
  res = await jane.post(`/votes/${alpha}`).type('form').send({ action: 'unvote' });
  assert.equal(res.headers.location, '/dashboard#type-talk');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM votes').get().n, 1, 'vote frozen');

  // Admin sees the selection
  res = await admin.get('/admin');
  assert.match(res.text, /Alpha talk <span class="muted small">· Ann Speaker · 1 vote</);
});

test('admin selection input is validated and requires admin', async () => {
  const { app } = smallApp();
  let res = await request(app).post('/admin/selection').type('form').send(selectionForm([['Talk', 1, true]]));
  assert.equal(res.headers.location, '/admin/login');

  const admin = await adminAgent(app);
  for (const bad of [-1, 3, 1.5, 'abc']) {
    res = await admin.post('/admin/selection').type('form').send(selectionForm([['Talk', bad, true]]));
    assert.equal(res.status, 422, `slots=${bad}`);
    assert.match(res.text, /Enter a whole number from 0 to 2/);
  }
});
