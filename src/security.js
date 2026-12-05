'use strict';

const crypto = require('node:crypto');

/** Constant-time string comparison (hashing first so lengths don't leak). */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Invite codes are compared trimmed and case-insensitively. */
function isValidInviteCode(given, expected) {
  return safeEqual(String(given ?? '').trim().toLowerCase(), String(expected).trim().toLowerCase());
}

module.exports = { safeEqual, isValidInviteCode };
