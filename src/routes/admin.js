'use strict';

const express = require('express');
const reviewers = require('../reviewers');
const { finishedReviewerCount } = require('../rankings');
const { safeEqual } = require('../security');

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

router.get('/', (req, res) => {
  if (!res.locals.isAdmin) return res.redirect(303, '/admin/login');
  const { db } = req.app.locals;
  const list = reviewers.allWithProgress(db);
  const { n: totalTalks } = db.prepare('SELECT COUNT(*) AS n FROM talks WHERE active = 1').get();
  res.render('admin', {
    title: 'Reviewer progress',
    reviewers: list,
    totalTalks,
    finishedCount: finishedReviewerCount(db),
  });
});

module.exports = router;
