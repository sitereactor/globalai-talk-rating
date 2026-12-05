'use strict';

const express = require('express');
const reviewers = require('../reviewers');
const { upsertRating, nextUnrated, firstUnrated, isValidScore } = require('../ratings');
const { finishedReviewerCount, typeSlug } = require('../rankings');
const selection = require('../selection');
const { formatAbstract } = require('../format');

const router = express.Router();

function requireReviewer(req, res, next) {
  if (!req.reviewer) {
    res.flash('info', 'Enter your name and email to start or continue rating.');
    return res.redirect(303, '/');
  }
  reviewers.touch(req.app.locals.db, req.reviewer.id);
  next();
}

router.get('/rate', requireReviewer, (req, res) => {
  const talks = reviewers.orderedTalks(req.app.locals.db, req.reviewer.id);
  if (talks.length === 0) {
    return res.render('error', { title: 'No talks yet', message: 'There are no talks to rate right now.' });
  }
  const pos = firstUnrated(talks);
  res.redirect(303, pos ? `/rate/${pos}` : '/dashboard');
});

function loadTalk(req, res) {
  const talks = reviewers.orderedTalks(req.app.locals.db, req.reviewer.id);
  const pos = Number(req.params.pos);
  if (!Number.isInteger(pos) || pos < 1 || pos > talks.length) {
    res.redirect(303, '/rate');
    return null;
  }
  return { talks, pos, talk: talks[pos - 1] };
}

router.get('/rate/:pos', requireReviewer, (req, res) => {
  const loaded = loadTalk(req, res);
  if (!loaded) return;
  const { talks, pos, talk } = loaded;
  res.render('rate', {
    title: talk.title,
    talk,
    pos,
    abstract: formatAbstract(talk.abstract),
    progress: reviewers.progressOf(talks),
  });
});

router.post('/rate/:pos', requireReviewer, (req, res) => {
  const { db } = req.app.locals;
  const loaded = loadTalk(req, res);
  if (!loaded) return;
  const { talks, pos, talk } = loaded;
  const action = String(req.body.action ?? 'save');
  const score = Number(req.body.score);
  const wasFinished = reviewers.progressOf(talks).finished;

  if (action === 'skip') {
    const next = nextUnrated(talks, pos);
    if (!next) {
      res.flash('info', talk.score == null
        ? 'This is the last talk left to rate. Rate it to finish.'
        : 'All other talks are rated.');
      return res.redirect(303, wasFinished ? '/my-ratings' : `/rate/${pos}`);
    }
    return res.redirect(303, `/rate/${next}`);
  }

  // Save the score when one was chosen (also when going back)
  if (isValidScore(score)) {
    upsertRating(db, req.reviewer.id, talk.id, score);
    talk.score = score;
  } else if (action === 'save') {
    res.flash('error', 'Choose a rating from 1 to 5, or skip this talk for now.');
    return res.redirect(303, `/rate/${pos}`);
  }

  if (action === 'prev') {
    return res.redirect(303, `/rate/${Math.max(1, pos - 1)}`);
  }

  if (wasFinished) {
    res.flash('success', `Rating for “${talk.title}” updated.`);
    return res.redirect(303, '/my-ratings');
  }
  const next = nextUnrated(talks, pos);
  if (!next) {
    res.flash('success', `Thank you! You've rated all ${talks.length} talks.`);
    return res.redirect(303, '/dashboard');
  }
  res.redirect(303, `/rate/${next}`);
});

router.get('/my-ratings', requireReviewer, (req, res) => {
  const talks = reviewers.orderedTalks(req.app.locals.db, req.reviewer.id);
  res.render('my-ratings', { title: 'My ratings', talks, progress: reviewers.progressOf(talks) });
});

router.get('/dashboard', requireReviewer, (req, res) => {
  const { db } = req.app.locals;
  const progress = reviewers.progress(db, req.reviewer.id);
  if (!progress.finished) {
    const left = progress.total - progress.rated;
    res.flash('info', `The dashboard unlocks once you've rated all ${progress.total} talks. ${left} to go!`);
    return res.redirect(303, '/rate');
  }
  res.render('dashboard', {
    title: 'Dashboard',
    rankings: selection.dashboardData(db, req.reviewer.id),
    reviewerCount: finishedReviewerCount(db),
    progress,
  });
});

router.post('/votes/:talkId', requireReviewer, (req, res) => {
  const { db } = req.app.locals;
  const talkId = Number(req.params.talkId);
  if (!Number.isInteger(talkId) || talkId < 1) return res.redirect(303, '/dashboard');
  const action = req.body.action === 'unvote' ? 'unvote' : 'vote';
  const result = action === 'vote'
    ? selection.castVote(db, req.reviewer.id, talkId)
    : selection.removeVote(db, req.reviewer.id, talkId);
  if (!result.ok) {
    const talk = db.prepare('SELECT session_type FROM talks WHERE id = ?').get(talkId);
    if (!talk) {
      res.flash('error', result.error);
      return res.redirect(303, '/dashboard');
    }
    const slug = typeSlug(talk.session_type);
    res.flash('error', result.error, `type-${slug}`);
    return res.redirect(303, `/dashboard#type-${slug}`);
  }
  res.redirect(303, `/dashboard#talk-${talkId}`);
});

module.exports = router;
