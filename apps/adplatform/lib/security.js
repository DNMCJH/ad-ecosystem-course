const crypto = require('node:crypto');
const db = require('../db');

function hmac(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function verifySignedRequest(req, memberType) {
  const key = req.get('x-site-key') || req.get('x-partner-key');
  const ts = req.get('x-timestamp');
  const sig = req.get('x-signature');
  if (!key || !ts || !sig) {
    return { error: 'missing auth headers', status: 401 };
  }
  const stamp = Number(ts);
  if (!Number.isFinite(stamp) || Math.abs(Date.now() - stamp) > 5 * 60 * 1000) {
    return { error: 'timestamp expired', status: 401 };
  }
  const member = db.prepare('SELECT * FROM members WHERE site_key = ? AND type = ?').get(key, memberType);
  if (!member) return { error: 'unknown member key', status: 401 };
  if (member.status !== 'active') return { error: 'member suspended', status: 403 };
  const rawBody = req.rawBody || '';
  const canonical = req.method === 'GET'
    ? `GET\n${req.originalUrl}\n${ts}`
    : `${req.method}\n${req.path}\n${ts}\n${rawBody}`;
  if (!safeEqual(sig, hmac(member.site_secret, canonical))) {
    return { error: 'bad signature', status: 401 };
  }
  return { member };
}

function sign(secret, canonical) {
  return hmac(secret, canonical);
}

module.exports = { hmac, safeEqual, verifySignedRequest, sign };