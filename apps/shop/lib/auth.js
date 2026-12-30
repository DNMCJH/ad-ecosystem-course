const crypto = require('node:crypto');
const config = require('../config');

const SESSION_COOKIE = 'shop_session';
const VIEWER_COOKIE = 'shop_viewer';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [alg, salt, hash] = String(stored).split('$');
    if (alg !== 'scrypt' || !salt || !hash) return false;
    const expected = Buffer.from(hash, 'hex');
    const actual = crypto.scryptSync(password, salt, 64);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch { return false; }
}

function hmac(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

function signSession(payload) {
  return payload + '.' + hmac(config.sessionSecret, payload);
}

function createSessionToken(user) {
  const payload = Buffer.from(JSON.stringify({ uid: user.id, role: user.role, exp: Date.now() + 7 * 24 * 3600 * 1000 })).toString('base64url');
  return signSession(payload);
}

function createIdentityToken(uid, name, audience = 'shop') {
  const payload = Buffer.from(JSON.stringify({ uid, name, aud: audience, exp: Date.now() + 7 * 24 * 3600 * 1000 })).toString('base64url');
  return payload + '.' + hmac(config.identitySecret, payload);
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function readSession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || hmac(config.sessionSecret, payload) !== sig) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}

function verifyIdentityToken(token) {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || hmac(config.identitySecret, payload) !== sig) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now() || !data.uid) return null;
    return data;
  } catch { return null; }
}

function setSession(res, user) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(createSessionToken(user))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
}

function clearSession(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function loadUser(req, db) {
  const session = readSession(req);
  if (!session) return null;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(session.uid) || null;
}

function ensureViewer(req, res, db) {
  if (req.user) {
    return { uid: req.user.platform_uid, name: req.user.display_name, user: req.user };
  }
  const token = parseCookies(req)[VIEWER_COOKIE];
  const data = verifyIdentityToken(token);
  if (data) return { uid: data.uid, name: data.name, user: null };
  return newGuest(res);
}

function newGuest(res, name = '访客', test = false) {
  const uid = (test ? 'anon_qa_' : 'anon_') + crypto.randomBytes(8).toString('hex');
  const token = createIdentityToken(uid, name, 'shop');
  res.appendHeader('Set-Cookie', `${VIEWER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
  return { uid, name, user: null };
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || (role && req.user.role !== role)) {
      return res.redirect('/login?err=' + encodeURIComponent('请使用商家账号登录'));
    }
    next();
  };
}

module.exports = { hashPassword, verifyPassword, createIdentityToken, verifyIdentityToken, parseCookies, setSession, clearSession, loadUser, ensureViewer, newGuest, requireRole };