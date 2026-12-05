'use strict';

const express = require('express');
const reviewers = require('../reviewers');
const { finishedReviewerCount } = require('../rankings');
const { safeEqual } = require('../security');
const selection = require('../selection');
const { transaction } = require('../db');

const router = express.Router();

router.use((req, res, next) => {
  if (!req.app.locals.config.adminPassword) {
    return res.status(404).render('error', {
      title: 'Admin disabled',
      message: 'Set ADMIN_PASSWORD to enable the admin page.',
    });
  }
  next();
});

router.get('/login', (req, res) => {
  if (res.locals.isAdmin) return res.redirect(303, '/admin');
  res.render('admin-login', { title: 'Admin login', error: null });
});

router.post('/login', (req, res) => {
  if (!safeEqual(req.body.password ?? '', req.app.locals.config.adminPassword)) {
    return res.status(401).render('admin-login', { title: 'Admin login', error: 'Wrong password.' });
  }
  res.cookie('admin', 'yes', { ...req.app.locals.cookieOptions, maxAge: 1000 * 60 * 60 * 8 });
  res.redirect(303, '/admin');
});

router.post('/logout', (req, res) => {
  res.clearCookie('admin');
  res.redirect(303, '/');
});

function requireAdmin(req, res, next) {
  if (!res.locals.isAdmin) return res.redirect(303, '/admin/login');
  next();
}

function renderAdmin(req, res, { status = 200, form = null, errors = {} } = {}) {
  const { db } = req.app.locals;
  const { n: totalTalks } = db.prepare('SELECT COUNT(*) AS n FROM talks WHERE active = 1').get();
  res.status(status).render('admin', {
    title: 'Admin',
    reviewers: reviewers.allWithProgress(db),
    totalTalks,
    finishedCount: finishedReviewerCount(db),
    types: selection.dashboardData(db),
    form,
    errors,
  });
}

router.get('/', requireAdmin, (req, res) => renderAdmin(req, res));

/**
 * Save the number of sessions to select and the voting state per type.
 * Fields: type__<i>, slots__<i>, open__<i> for each type row i.
 */
router.post('/selection', requireAdmin, (req, res) => {
  const { db } = req.app.locals;
  const talkCounts = new Map(
    db.prepare('SELECT session_type, COUNT(*) AS n FROM talks WHERE active = 1 GROUP BY session_type').all()
      .map((r) => [r.session_type, r.n])
  );

  const updates = [];
  const errors = {};
  const form = {};
  for (let i = 0; req.body[`type__${i}`] !== undefined; i++) {
    const type = String(req.body[`type__${i}`]);
    const raw = String(req.body[`slots__${i}`] ?? '').trim();
    const open = req.body[`open__${i}`] === 'open';
    form[type] = { slots: raw, open };
    if (!talkCounts.has(type)) continue; // type no longer has active talks
    const slots = raw === '' ? 0 : Number(raw);
    const max = talkCounts.get(type);
    if (!Number.isInteger(slots) || slots < 0 || slots > max) {
      errors[type] = `Enter a whole number from 0 to ${max}.`;
      continue;
    }
    updates.push({ type, slots, open });
  }

  if (Object.keys(errors).length) {
    return renderAdmin(req, res, { status: 422, form, errors });
  }
  transaction(db, () => {
    for (const u of updates) selection.saveSettings(db, u.type, { slots: u.slots, open: u.open });
  });
  res.flash('success', 'Selection settings saved.');
  res.redirect(303, '/admin');
});

module.exports = router;
