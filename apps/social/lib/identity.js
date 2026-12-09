const crypto = require('node:crypto');
const config = require('../config');
const COOKIE = 'social_viewer';

function hmac(data) { return crypto.createHmac('sha256', config.identitySecret).update(data).digest('hex'); }
function createToken(uid, name, aud = 'social') {
  const payload = Buffer.from(JSON.stringify({ uid, name, aud, exp: Date.now() + 7 * 24 * 3600 * 1000 })).toString('base64url');
  return payload + '.' + hmac(payload);
}
function verifyToken(token, expectedAud = 'social') {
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
  const existing = verifyToken(parseCookies(req)[COOKIE], 'social');
  if (existing) return existing;
  const data = { uid: 'guest_social_' + crypto.randomBytes(6).toString('hex'), name: '微光访客' };
  res.appendHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(createToken(data.uid, data.name)) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000');
  return data;
}
function setViewer(res, data) {
  res.setHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(createToken(data.uid, data.name, data.aud || 'social')) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000');
}
function clearViewer(res) { res.setHeader('Set-Cookie', COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'); }
module.exports = { parseCookies, verifyToken, ensureViewer, setViewer, clearViewer };