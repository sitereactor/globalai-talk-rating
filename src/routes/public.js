'use strict';

const express = require('express');
const reviewers = require('../reviewers');
const { isValidInviteCode } = require('../security');

const router = express.Router();

function renderHome(res, { status = 200, start = {}, resume = {} } = {}) {
  const { db } = res.app.locals;
  const { n: totalTalks } = db.prepare('SELECT COUNT(*) AS n FROM talks WHERE active = 1').get();
  const progress = res.locals.reviewer ? reviewers.progress(db, res.locals.reviewer.id) : null;
  const inviteRequired = Boolean(res.app.locals.config.inviteCode);
  res.status(status).render('home', { title: 'Talk review', totalTalks, progress, start, resume, inviteRequired });
}

function signIn(req, res, reviewer) {
  res.cookie('rid', String(reviewer.id), { ...req.app.locals.cookieOptions, maxAge: 1000 * 60 * 60 * 24 * 60 });
  reviewers.touch(req.app.locals.db, reviewer.id);
}

router.get('/', (req, res) => renderHome(res));

router.post('/start', (req, res) => {
  const { db } = req.app.locals;
  const name = String(req.body.name ?? '').trim();
  const email = reviewers.normalizeEmail(req.body.email);
  const errors = {};
  if (!name) errors.name = 'Please enter your name.';
  else if (name.length > 120) errors.name = 'Name is too long.';
  if (!reviewers.isValidEmail(email)) errors.email = 'Please enter a valid email address.';
  const { inviteCode } = req.app.locals.config;
  if (inviteCode && !isValidInviteCode(req.body.inviteCode, inviteCode)) {
    errors.inviteCode = String(req.body.inviteCode ?? '').trim()
      ? 'That invite code is not valid.'
      : 'Please enter your invite code.';
  }
  if (Object.keys(errors).length) {
    return renderHome(res, { status: 422, start: { name, email, errors } });
  }

  const { reviewer, created } = reviewers.findOrCreate(db, { name, email });
  signIn(req, res, reviewer);
  if (!created) res.flash('info', `Welcome back, ${reviewer.name}! We've picked up where you left off.`);
  res.redirect(303, '/rate');
});

router.post('/resume', (req, res) => {
  const { db } = req.app.locals;
  const email = reviewers.normalizeEmail(req.body.email);
  if (!reviewers.isValidEmail(email)) {
    return renderHome(res, { status: 422, resume: { email, errors: { email: 'Please enter a valid email address.' } } });
  }
  const reviewer = reviewers.getByEmail(db, email);
  if (!reviewer) {
    return renderHome(res, {
      status: 404,
      resume: { email, errors: { email: 'No rating session found for this email. Start a new one instead.' } },
      start: { email },
    });
  }
  signIn(req, res, reviewer);
  res.flash('info', `Welcome back, ${reviewer.name}!`);
  res.redirect(303, '/rate');
});

router.post('/logout', (req, res) => {
  res.clearCookie('rid');
  res.redirect(303, '/');
});

module.exports = router;
