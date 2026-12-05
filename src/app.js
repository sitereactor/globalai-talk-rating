'use strict';

const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');

const reviewers = require('./reviewers');
const publicRoutes = require('./routes/public');
const rateRoutes = require('./routes/rate');
const adminRoutes = require('./routes/admin');

const EVENT = {
  name: 'Global AI Conference - Copenhagen',
  date: 'Tuesday, 26 January 2027',
  venue: 'CodeNode Copenhagen',
  url: 'https://globalai.community/e/6zkdqgv0',
};

/**
 * Build the Express app.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ sessionSecret: string, adminPassword?: string, secureCookies?: boolean }} config
 */
function createApp(db, config) {
  if (!config?.sessionSecret) throw new Error('sessionSecret is required');

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.disable('x-powered-by');

  app.locals.event = EVENT;
  app.locals.db = db;
  app.locals.config = config;
  app.locals.cookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    signed: true,
    secure: Boolean(config.secureCookies),
  };

  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(cookieParser(config.sessionSecret));

  // Flash messages (one-time notices carried across a redirect)
  app.use((req, res, next) => {
    res.locals.flash = req.signedCookies.flash || null;
    if (res.locals.flash) res.clearCookie('flash');
    // `scope` lets a page show the message next to the related content instead of at the top
    res.flash = (type, message, scope = null) =>
      res.cookie('flash', { type, message, scope }, { ...app.locals.cookieOptions, maxAge: 60_000 });
    next();
  });

  // Load the current reviewer (if any) from the signed cookie
  app.use((req, res, next) => {
    const id = Number(req.signedCookies.rid);
    req.reviewer = Number.isInteger(id) && id > 0 ? reviewers.getById(db, id) || null : null;
    if (req.signedCookies.rid && !req.reviewer) res.clearCookie('rid');
    res.locals.reviewer = req.reviewer;
    res.locals.isAdmin = req.signedCookies.admin === 'yes';
    next();
  });

  app.use(publicRoutes);
  app.use(rateRoutes);
  app.use('/admin', adminRoutes);

  app.use((req, res) => {
    res.status(404).render('error', { title: 'Page not found', message: "We couldn't find that page." });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).render('error', { title: 'Something went wrong', message: 'Please try again.' });
  });

  return app;
}

module.exports = { createApp };
