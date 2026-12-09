const crypto = require('node:crypto');
const config = require('../config');

const SESSION_COOKIE = 'platform_session';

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
  } catch {
    return false;
  }
}

function sign(value) {
  return crypto.createHmac('sha256', config.sessionSecret).update(value).digest('hex');
}

function createSessionToken(user) {
  const payload = Buffer.from(JSON.stringify({
    uid: user.id,
    role: user.role,
    exp: Date.now() + 7 * 24 * 3600 * 1000,
  })).toString('base64url');
  return payload + '.' + sign(payload);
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
  if (!payload || !sig || sign(payload) !== sig) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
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
  const user = db.prepare(`
    SELECT u.*, m.status AS member_status
    FROM users u LEFT JOIN members m ON m.id = u.member_id
    WHERE u.id = ? AND u.status = 'active'
  `).get(session.uid);
  if (!user) return null;
  if (user.member_id && user.member_status !== 'active') return null;
  return user;
}

function requireRole(role) {
  return (req, res, next) => {
    const user = req.user;
    if (!user || (role && user.role !== role)) {
      return res.redirect('/login?err=' + encodeURIComponent('请使用对应角色登录'));
    }
    next();
  };
}

module.exports = { hashPassword, verifyPassword, parseCookies, readSession, setSession, clearSession, loadUser, requireRole };