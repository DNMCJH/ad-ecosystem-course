const crypto = require('node:crypto');
const config = require('../config');

const COOKIE = 'news_viewer';

function hmac(data) {
  return crypto.createHmac('sha256', config.identitySecret).update(data).digest('hex');
}

function createToken(uid, name, aud = 'news') {
  const payload = Buffer.from(JSON.stringify({ uid, name, aud, exp: Date.now() + 7 * 24 * 3600 * 1000 })).toString('base64url');
  return payload + '.' + hmac(payload);
}

function verifyToken(token, expectedAud = 'news') {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || hmac(payload) !== sig) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now() || !data.uid) return null;
    if (expectedAud && data.aud !== expectedAud) return null;
    return data;
  } catch { return null; }
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function ensureViewer(req, res) {
  const existing = verifyToken(parseCookies(req)[COOKIE], 'news');
  if (existing) return existing;
  const data = { uid: 'guest_news_' + crypto.randomBytes(6).toString('hex'), name: '晨报读者' };
  const token = createToken(data.uid, data.name, 'news');
  res.appendHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000');
  return data;
}

function setViewer(res, data) {
  res.setHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(createToken(data.uid, data.name, data.aud || 'news')) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000');
}

function clearViewer(res) {
  res.setHeader('Set-Cookie', COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

module.exports = { parseCookies, verifyToken, ensureViewer, setViewer, clearViewer };