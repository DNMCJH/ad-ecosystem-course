const crypto = require('node:crypto');
const config = require('../config');

function hmac(data) {
  return crypto.createHmac('sha256', config.siteSecret).update(data).digest('hex');
}

async function getAd(slot, uid, exclude = []) {
  const query = new URLSearchParams({ site: 'news', slot, uid });
  if (exclude.length) query.set('exclude', exclude.join(','));
  const path = '/api/ads/request?' + query.toString();
  const ts = String(Date.now());
  try {
    const res = await fetch(config.platformApiUrl + path, {
      headers: { 'x-site-key': config.siteKey, 'x-timestamp': ts, 'x-signature': hmac('GET\n' + path + '\n' + ts) },
      signal: AbortSignal.timeout(2500),
    });
    const data = await res.json();
    if (!res.ok || !data.ok || !data.ad) return { ok: false, error: data.error || '暂无可用广告', data };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.name === 'TimeoutError' ? '广告平台响应超时' : err.message };
  }
}

async function postEvent(path, requestId) {
  const raw = JSON.stringify({ request_id: requestId });
  const ts = String(Date.now());
  try {
    const res = await fetch(config.platformApiUrl + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-site-key': config.siteKey,
        'x-timestamp': ts,
        'x-signature': hmac('POST\n' + path + '\n' + ts + '\n' + raw),
      },
      body: raw,
      signal: AbortSignal.timeout(2500),
    });
    const data = await res.json();
    return { ok: res.ok && data.ok !== false, data };
  } catch (err) {
    return { ok: false, error: err.message, data: null };
  }
}

function reportImpression(requestId) { return postEvent('/api/events/impression', requestId); }
function reportClick(requestId) { return postEvent('/api/events/click', requestId); }

module.exports = { getAd, reportImpression, reportClick };
